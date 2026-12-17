import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { ThrottlerStorageService } from "@nestjs/throttler";
import { createAdapter } from "@socket.io/redis-adapter";
import { isUUID } from "class-validator";
import Redis from "ioredis";
import { createHash } from "node:crypto";
import type { Server as HttpServer } from "node:http";
import { isIP } from "node:net";
import { Client, type Notification } from "pg";
import { Server } from "socket.io";
import type { Environment } from "../../config/environment";
import { BookingStatus } from "../../generated/prisma/client";
import {
  ACCESS_TOKEN_AUDIENCE,
  ACCESS_TOKEN_ISSUER,
  ACCESS_TOKEN_TTL_SECONDS,
} from "../auth/access/access-token";
import { AccessTokenStrategy } from "../auth/access/access-token.strategy";

type BookingChange = {
  changeId: string;
  userId: string;
  bookingId: string;
  status: BookingStatus;
};
const WINDOW_MS = 60_000;

@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly throttle = new ThrottlerStorageService();
  private io?: Server;
  private pub?: Redis;
  private sub?: Redis;
  private pg?: Client;
  private reconnect?: NodeJS.Timeout;
  private listening = false;
  private closing = false;

  constructor(
    private readonly config: ConfigService<Environment, true>,
    private readonly jwt: JwtService,
    private readonly auth: AccessTokenStrategy,
  ) {}

  attach(server: HttpServer, origins: Set<string>): void {
    const trustProxy = this.config.get("TRUST_REVERSE_PROXY", { infer: true });
    const database = this.config.getOrThrow("DATABASE_URL", { infer: true });
    const db = new URL(database);
    const identity = `${db.hostname}:${db.port || "5432"}${db.pathname}/${db.searchParams.get("schema") ?? "public"}`;
    const namespace = createHash("sha256")
      .update(identity)
      .digest("hex")
      .slice(0, 16);
    const pub = (this.pub = new Redis(
      this.config.getOrThrow("REDIS_URL", { infer: true }),
      {
        connectTimeout: 1_000,
        commandTimeout: 500,
        maxRetriesPerRequest: 0,
      },
    ));
    const sub = (this.sub = pub.duplicate({
      commandTimeout: undefined,
      maxRetriesPerRequest: null,
    }));
    pub.on("error", () => undefined);
    sub.on("error", () => undefined);
    const publisher = {
      on: pub.on.bind(pub),
      off: pub.off.bind(pub),
      // The adapter broadcasts without awaiting publish. Absorb a disconnect during the send.
      publish: (channel: string, data: string | Buffer) =>
        pub.publish(channel, data).catch(() => 0),
    };
    // Keep initial subscriptions queued during an outage and handle pending commands on shutdown.
    const subscriber = {
      on: sub.on.bind(sub),
      off: sub.off.bind(sub),
      psubscribe: (pattern: string) => sub.psubscribe(pattern).catch(() => 0),
      subscribe: (channels: string[]) => sub.subscribe(...channels).catch(() => 0),
      punsubscribe: (pattern: string) => sub.punsubscribe(pattern).catch(() => 0),
      unsubscribe: (channels: string[]) =>
        sub.unsubscribe(...channels).catch(() => 0),
    };
    const io = (this.io = new Server(server, {
      transports: ["websocket"],
      maxHttpBufferSize: 4_096,
      adapter: createAdapter(publisher, subscriber, {
        key: `eventra:realtime:${namespace}`,
      }),
      allowRequest: (request, done) => {
        const origin = request.headers.origin;
        if (!this.listening || (origin && !origins.has(origin)))
          return done(null, false);
        const forwarded = request.headers["x-forwarded-for"];
        const clientIp = trustProxy && typeof forwarded === "string" && isIP(forwarded)
          ? forwarded
          : request.socket.remoteAddress;
        void this.allowed(`ip:${clientIp}`, 30).then(
          (allowed) => done(null, allowed),
          () => done(null, false),
        );
      },
    }));
    io.use(async (socket, next) => {
      try {
        const token: unknown = socket.handshake.auth.token;
        if (typeof token !== "string" || token.length > 2_048)
          throw new Error();
        const payload = await this.jwt.verifyAsync<{
          sub: string;
          sid: string;
          exp: number;
        }>(token, {
          algorithms: ["HS256"],
          audience: ACCESS_TOKEN_AUDIENCE,
          issuer: ACCESS_TOKEN_ISSUER,
        });
        const remaining = payload.exp * 1_000 - Date.now();
        if (
          !Number.isInteger(payload.exp) ||
          remaining <= 0 ||
          remaining > ACCESS_TOKEN_TTL_SECONDS * 1_000
        )
          throw new Error();
        if (!(await this.allowed(`user:${payload.sub}`, 8)))
          return next(new Error("RATE_LIMITED"));
        const user = await this.auth.validate(payload);
        if (!this.listening) throw new Error();
        socket.data.userId = user.id;
        socket.data.sessionId = user.sessionId;
        socket.data.expiresAt = payload.exp * 1_000;
        next();
      } catch {
        next(new Error("UNAUTHORIZED"));
      }
    });
    io.on("connection", (socket) => {
      void socket.join([
        `user:${socket.data.userId}`,
        `session:${socket.data.sessionId}`,
      ]);
      const expires = setTimeout(
        () => socket.disconnect(true),
        Math.max(0, socket.data.expiresAt - Date.now()),
      );
      socket.once("disconnect", () => clearTimeout(expires));
    });
    void this.listen(database, namespace);
  }

  private async allowed(key: string, limit: number): Promise<boolean> {
    return !(
      await this.throttle.increment(key, WINDOW_MS, limit, WINDOW_MS, "socket")
    ).isBlocked;
  }

  private async listen(database: string, namespace: string): Promise<void> {
    const pg = (this.pg = new Client({
      connectionString: database,
      connectionTimeoutMillis: 1_000,
      keepAlive: true,
    }));
    const disconnect = () => {
      if (this.closing || this.pg !== pg) return;
      this.listening = false;
      this.pg = undefined;
      this.io?.local.disconnectSockets(true);
      void pg.end().catch(() => undefined);
      this.reconnect = setTimeout(() => {
        void this.listen(database, namespace);
      }, 2_000);
    };
    pg.on("error", disconnect);
    pg.on("end", disconnect);
    pg.on("notification", (notification) => {
      void this.receive(notification, namespace).catch(() =>
        this.logger.warn("Realtime notification could not be delivered"),
      );
    });
    try {
      await pg.connect();
      await pg.query(
        "LISTEN eventra_booking_changed; LISTEN eventra_realtime_session_changed; LISTEN eventra_realtime_user_changed",
      );
      if (this.pg === pg && !this.closing) this.listening = true;
    } catch {
      disconnect();
    }
  }

  private async receive(
    { channel, payload }: Notification,
    namespace: string,
  ): Promise<void> {
    const io = this.io;
    if (!io || !payload || !this.listening) return;
    if (
      channel === "eventra_realtime_session_changed" ||
      channel === "eventra_realtime_user_changed"
    ) {
      const room =
        channel === "eventra_realtime_session_changed" ? "session" : "user";
      if (isUUID(payload))
        io.local.in(`${room}:${payload}`).disconnectSockets(true);
      return;
    }
    const change = JSON.parse(payload) as BookingChange;
    if (
      !isUUID(change.changeId) ||
      !isUUID(change.userId) ||
      !isUUID(change.bookingId) ||
      !Object.values(BookingStatus).includes(change.status)
    )
      return;
    const room = `user:${change.userId}`;
    const message = { bookingId: change.bookingId, status: change.status };

    // All API instances receive NOTIFY. One instance broadcasts through the adapter.
    if (this.pub?.status === "ready" && this.sub?.status === "ready") {
      const claim = await this.pub
        .set(
          `eventra:notice:${namespace}:${change.changeId}`,
          "1",
          "EX",
          15,
          "NX",
        )
        .catch(() => undefined);
      if (claim === "OK") io.to(room).emit("booking.updated", message);
      if (claim !== undefined) return;
    }
    io.local.to(room).emit("booking.updated", message);
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    this.listening = false;
    clearTimeout(this.reconnect);
    this.throttle.onApplicationShutdown();
    try {
      await this.io?.close();
    } finally {
      this.pub?.disconnect();
      this.sub?.disconnect();
      await this.pg?.end().catch(() => undefined);
    }
  }
}
