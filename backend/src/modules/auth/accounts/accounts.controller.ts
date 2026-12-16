import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { VerificationPurpose } from "../../../generated/prisma/client";
import { EmailDto } from "../email.dto";
import { ActionTokenDto, RegisterDto, ResetPasswordDto } from "./accounts.dto";
import { AccountsService } from "./accounts.service";

const EMAIL_RESPONSE = {
  message: "If the account is eligible, check your email for the next step.",
};

@ApiTags("Auth")
@Controller("auth")
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 5, ttl: 60_000 } })
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Post("register")
  @HttpCode(HttpStatus.ACCEPTED)
  async register(@Body() body: RegisterDto) {
    await this.accounts.register(body.email, body.password);
    return EMAIL_RESPONSE;
  }

  @Post("resend-verification")
  @HttpCode(HttpStatus.ACCEPTED)
  async resendVerification(@Body() body: EmailDto) {
    await this.accounts.requestAction(
      body.email,
      VerificationPurpose.VERIFY_EMAIL,
    );
    return EMAIL_RESPONSE;
  }

  @Post("verify-email")
  @HttpCode(HttpStatus.NO_CONTENT)
  verifyEmail(@Body() body: ActionTokenDto): Promise<void> {
    return this.accounts.verifyEmail(body.token);
  }

  @Post("forgot-password")
  @HttpCode(HttpStatus.ACCEPTED)
  async forgotPassword(@Body() body: EmailDto) {
    await this.accounts.requestAction(
      body.email,
      VerificationPurpose.RESET_PASSWORD,
    );
    return EMAIL_RESPONSE;
  }

  @Post("reset-password")
  @HttpCode(HttpStatus.NO_CONTENT)
  resetPassword(@Body() body: ResetPasswordDto): Promise<void> {
    return this.accounts.resetPassword(body.token, body.password);
  }
}
