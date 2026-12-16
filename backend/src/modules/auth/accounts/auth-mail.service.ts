import { Injectable, Logger } from "@nestjs/common";
import { VerificationPurpose } from "../../../generated/prisma/client";
import { MailService } from "../../../mail/mail.service";

@Injectable()
export class AuthMailService {
  private readonly logger = new Logger(AuthMailService.name);

  constructor(private readonly mail: MailService) {}

  sendAction(email: string, purpose: VerificationPurpose, token: string): void {
    const verify = purpose === VerificationPurpose.VERIFY_EMAIL;
    const subject = verify
      ? "Eventra email verification"
      : "Eventra password reset";
    const endpoint = verify ? "verify-email" : "reset-password";

    void this.mail
      .send({
        to: email,
        subject,
        text: `Use this one-time code with POST /api/v1/auth/${endpoint}.\n\nCode: ${token}\n`,
      })
      .catch(() => {
        this.logger.warn(`Unable to deliver ${purpose} email`);
      });
  }
}
