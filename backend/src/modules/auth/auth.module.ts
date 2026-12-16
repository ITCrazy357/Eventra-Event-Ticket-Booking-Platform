import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { ThrottlerModule } from "@nestjs/throttler";
import type { Environment } from "../../config/environment";
import { DatabaseModule } from "../../database/database.module";
import { MailModule } from "../../mail/mail.module";
import {
  ACCESS_TOKEN_AUDIENCE,
  ACCESS_TOKEN_ISSUER,
  ACCESS_TOKEN_TTL_SECONDS,
  AccessTokenGuard,
} from "./access/access-token";
import { AccessTokenStrategy } from "./access/access-token.strategy";
import { RolesGuard } from "./access/roles.guard";
import { AccountsController } from "./accounts/accounts.controller";
import { AccountsService } from "./accounts/accounts.service";
import { AuthMailService } from "./accounts/auth-mail.service";
import { SessionsController } from "./sessions/sessions.controller";
import { SessionsService } from "./sessions/sessions.service";

@Module({
  imports: [
    DatabaseModule,
    MailModule,
    PassportModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 20 }]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => ({
        secret: config.get("AUTH_JWT_SECRET", { infer: true }),
        signOptions: {
          algorithm: "HS256",
          issuer: ACCESS_TOKEN_ISSUER,
          audience: ACCESS_TOKEN_AUDIENCE,
          expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        },
      }),
    }),
  ],
  controllers: [AccountsController, SessionsController],
  providers: [
    AccountsService,
    AuthMailService,
    SessionsService,
    AccessTokenGuard,
    AccessTokenStrategy,
    RolesGuard,
  ],
  exports: [AccessTokenGuard, RolesGuard, AccessTokenStrategy, JwtModule],
})
export class AuthModule {}
