import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PrismaService } from "../../../database/prisma.service";
import {
  Prisma,
  RoleName,
  UserStatus,
  VerificationPurpose,
} from "../../../generated/prisma/client";
import {
  hashPassword,
  hashToken,
  issueOpaqueToken,
  lockUser,
} from "../auth-credentials";
import { AuthMailService } from "./auth-mail.service";

const EMAIL_TOKEN_TTL_MS = 30 * 60_000;

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: AuthMailService,
  ) {}

  async register(email: string, password: string): Promise<void> {
    const passwordHash = await hashPassword(password);
    let token: string;
    try {
      token = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email,
            passwordHash,
            roles: { create: { roleName: RoleName.CUSTOMER } },
          },
          select: { id: true },
        });
        return this.createToken(
          tx,
          user.id,
          VerificationPurpose.VERIFY_EMAIL,
          new Date(),
        );
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        return;
      throw error;
    }
    this.mail.sendAction(email, VerificationPurpose.VERIFY_EMAIL, token);
  }

  async requestAction(
    email: string,
    purpose: VerificationPurpose,
  ): Promise<void> {
    const candidate = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (!candidate) return;

    const token = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, candidate.id);
      const user = await tx.user.findUnique({
        where: { id: candidate.id },
        select: { status: true, emailVerifiedAt: true },
      });
      if (!user || user.status !== UserStatus.ACTIVE) return;
      const needsVerification = purpose === VerificationPurpose.VERIFY_EMAIL;
      if (
        needsVerification
          ? user.emailVerifiedAt !== null
          : user.emailVerifiedAt === null
      )
        return;

      const now = new Date();
      await tx.verificationToken.updateMany({
        where: { userId: candidate.id, purpose, usedAt: null },
        data: { usedAt: now },
      });
      return this.createToken(tx, candidate.id, purpose, now);
    });
    if (token) this.mail.sendAction(email, purpose, token);
  }

  async verifyEmail(value: string): Promise<void> {
    const token = await this.findToken(value, VerificationPurpose.VERIFY_EMAIL);
    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, token.userId);
      const now = new Date();
      await this.consumeToken(tx, token.id, now);
      const result = await tx.user.updateMany({
        where: {
          id: token.userId,
          status: UserStatus.ACTIVE,
          emailVerifiedAt: null,
        },
        data: { emailVerifiedAt: now },
      });
      if (result.count !== 1)
        throw new UnauthorizedException("Invalid or expired email code");
    });
  }

  async resetPassword(value: string, password: string): Promise<void> {
    const token = await this.findToken(
      value,
      VerificationPurpose.RESET_PASSWORD,
    );
    const passwordHash = await hashPassword(password);
    await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, token.userId);
      const now = new Date();
      await this.consumeToken(tx, token.id, now);
      const result = await tx.user.updateMany({
        where: {
          id: token.userId,
          status: UserStatus.ACTIVE,
          emailVerifiedAt: { not: null },
        },
        data: { passwordHash },
      });
      if (result.count !== 1)
        throw new UnauthorizedException("Invalid or expired email code");

      await tx.refreshToken.updateMany({
        where: { userId: token.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });
  }

  private async createToken(
    tx: Prisma.TransactionClient,
    userId: string,
    purpose: VerificationPurpose,
    now: Date,
  ): Promise<string> {
    const token = issueOpaqueToken();
    await tx.verificationToken.create({
      data: {
        userId,
        purpose,
        tokenHash: token.hash,
        expiresAt: new Date(now.getTime() + EMAIL_TOKEN_TTL_MS),
      },
    });
    return token.value;
  }

  private async findToken(value: string, purpose: VerificationPurpose) {
    const token = await this.prisma.verificationToken.findFirst({
      where: {
        tokenHash: hashToken(value),
        purpose,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true, userId: true },
    });
    if (!token)
      throw new UnauthorizedException("Invalid or expired email code");
    return token;
  }

  private async consumeToken(
    tx: Prisma.TransactionClient,
    id: string,
    now: Date,
  ): Promise<void> {
    const result = await tx.verificationToken.updateMany({
      where: { id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (result.count !== 1)
      throw new UnauthorizedException("Invalid or expired email code");
  }
}
