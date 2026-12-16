import {
  Injectable,
  OnModuleInit,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { verify } from "@node-rs/argon2";
import { randomBytes } from "node:crypto";
import { PrismaService } from "../../../database/prisma.service";
import { UserStatus, type Prisma } from "../../../generated/prisma/client";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  type AuthenticatedUser,
} from "../access/access-token";
import {
  hashPassword,
  hashToken,
  issueOpaqueToken,
  lockUser,
} from "../auth-credentials";

const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60_000;

@Injectable()
export class SessionsService implements OnModuleInit {
  private dummyPasswordHash!: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyPasswordHash = await hashPassword(
      randomBytes(32).toString("base64url"),
    );
  }

  async login(email: string, password: string) {
    const candidate = await this.prisma.user.findUnique({ where: { email } });
    const matches = await verify(
      candidate?.passwordHash ?? this.dummyPasswordHash,
      password,
    );
    if (
      !candidate ||
      !matches ||
      candidate.status !== UserStatus.ACTIVE ||
      !candidate.emailVerifiedAt
    ) {
      throw new UnauthorizedException(
        "Invalid credentials or account unavailable",
      );
    }

    const token = issueOpaqueToken();
    const session = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, candidate.id);
      const current = await tx.user.findUnique({ where: { id: candidate.id } });
      if (
        current?.status !== UserStatus.ACTIVE ||
        !current.emailVerifiedAt ||
        current.passwordHash !== candidate.passwordHash
      ) {
        throw new UnauthorizedException(
          "Invalid credentials or account unavailable",
        );
      }
      return tx.refreshToken.create({
        data: {
          userId: current.id,
          tokenHash: token.hash,
          expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
        },
        select: { userId: true, familyId: true },
      });
    });
    return this.signPair(session.userId, session.familyId, token.value);
  }

  async refresh(value: string) {
    const tokenHash = hashToken(value);
    const candidate = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      select: { userId: true },
    });
    if (!candidate)
      throw new UnauthorizedException("Invalid or expired refresh token");

    const replacement = issueOpaqueToken();
    const session = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, candidate.userId);
      const token = await tx.refreshToken.findUnique({
        where: { tokenHash },
        include: { user: { select: { status: true, emailVerifiedAt: true } } },
      });
      const now = new Date();
      if (
        !token ||
        token.expiresAt <= now ||
        token.user.status !== UserStatus.ACTIVE ||
        !token.user.emailVerifiedAt
      )
        return;

      if (token.revokedAt) {
        // Commit family revocation before the caller receives the 401.
        await this.revokeFamily(tx, token.userId, token.familyId, now);
        return;
      }

      await tx.refreshToken.update({
        where: { id: token.id },
        data: { revokedAt: now },
      });
      return tx.refreshToken.create({
        data: {
          userId: token.userId,
          familyId: token.familyId,
          tokenHash: replacement.hash,
          expiresAt: token.expiresAt,
        },
        select: { userId: true, familyId: true },
      });
    });
    if (!session)
      throw new UnauthorizedException("Invalid or expired refresh token");
    return this.signPair(session.userId, session.familyId, replacement.value);
  }

  async logout(user: AuthenticatedUser): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, user.id);
      await this.revokeFamily(tx, user.id, user.sessionId, new Date());
    });
  }

  private revokeFamily(
    tx: Prisma.TransactionClient,
    userId: string,
    familyId: string,
    now: Date,
  ) {
    return tx.refreshToken.updateMany({
      where: { userId, familyId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  private async signPair(
    userId: string,
    familyId: string,
    refreshToken: string,
  ) {
    const accessToken = await this.jwt.signAsync({
      sub: userId,
      sid: familyId,
    });
    return {
      accessToken,
      refreshToken,
      tokenType: "Bearer",
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    };
  }
}
