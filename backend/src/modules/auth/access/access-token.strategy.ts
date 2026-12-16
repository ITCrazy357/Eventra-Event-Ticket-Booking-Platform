import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PassportStrategy } from "@nestjs/passport";
import { isUUID } from "class-validator";
import { ExtractJwt, Strategy } from "passport-jwt";
import type { Environment } from "../../../config/environment";
import { PrismaService } from "../../../database/prisma.service";
import { UserStatus } from "../../../generated/prisma/client";
import {
  ACCESS_TOKEN_AUDIENCE,
  ACCESS_TOKEN_ISSUER,
  type AuthenticatedUser,
} from "./access-token";

@Injectable()
export class AccessTokenStrategy extends PassportStrategy(Strategy, "jwt") {
  constructor(
    config: ConfigService<Environment, true>,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.get("AUTH_JWT_SECRET", { infer: true }),
      algorithms: ["HS256"],
      issuer: ACCESS_TOKEN_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE,
    });
  }

  async validate(payload?: {
    sub?: unknown;
    sid?: unknown;
  }): Promise<AuthenticatedUser> {
    const { sub, sid } = payload ?? {};
    if (
      typeof sub !== "string" ||
      !isUUID(sub) ||
      typeof sid !== "string" ||
      !isUUID(sid)
    ) {
      throw new UnauthorizedException();
    }

    const user = await this.prisma.user.findFirst({
      where: {
        id: sub,
        status: UserStatus.ACTIVE,
        emailVerifiedAt: { not: null },
        refreshTokens: {
          some: {
            familyId: sid,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
        },
      },
      select: {
        id: true,
        email: true,
        roles: { select: { roleName: true }, orderBy: { roleName: "asc" } },
      },
    });
    if (!user) throw new UnauthorizedException();

    return {
      id: user.id,
      email: user.email,
      roles: user.roles.map(({ roleName }) => roleName),
      sessionId: sid,
    };
  }
}
