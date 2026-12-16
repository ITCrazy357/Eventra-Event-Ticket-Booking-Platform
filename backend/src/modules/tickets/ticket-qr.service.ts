import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, createHmac } from "node:crypto";
import QRCode from "qrcode";
import type { Environment } from "../../config/environment";

export const QR_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashQrToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

@Injectable()
export class TicketQrService {
  private readonly secret: Buffer;

  constructor(config: ConfigService<Environment, true>) {
    const secret = config.get("TICKET_QR_SECRET", { infer: true });
    this.secret = Buffer.from(secret, "hex");
  }

  hashForTicket(id: string): string {
    return hashQrToken(this.tokenForTicket(id));
  }

  png(ticket: { id: string; qrTokenHash: string }): Promise<Buffer> {
    const token = this.tokenForTicket(ticket.id);
    if (hashQrToken(token) !== ticket.qrTokenHash) {
      throw new ServiceUnavailableException("Ticket QR is unavailable");
    }
    return QRCode.toBuffer(token, { width: 320 });
  }

  private tokenForTicket(id: string): string {
    return createHmac("sha256", this.secret)
      .update(`eventra:ticket:${id}`)
      .digest("base64url");
  }
}
