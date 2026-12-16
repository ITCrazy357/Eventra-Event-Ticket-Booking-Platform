import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { MailModule } from "../../mail/mail.module";
import { AuthModule } from "../auth/auth.module";
import { EventsModule } from "../events/events.module";
import { OrganizersModule } from "../organizers/organizers.module";
import { CheckInController } from "./check-in/check-in.controller";
import { CheckInService } from "./check-in/check-in.service";
import { EventStaffController } from "./check-in/event-staff.controller";
import { EventStaffService } from "./check-in/event-staff.service";
import { TicketEmailService } from "./ticket-email.service";
import { TicketIssuanceService } from "./ticket-issuance.service";
import { TicketQrService } from "./ticket-qr.service";
import { TicketsController } from "./tickets.controller";
import { TicketsService } from "./tickets.service";

@Module({
  imports: [
    AuthModule,
    DatabaseModule,
    EventsModule,
    MailModule,
    OrganizersModule,
  ],
  controllers: [TicketsController, EventStaffController, CheckInController],
  providers: [
    TicketsService,
    TicketQrService,
    TicketIssuanceService,
    TicketEmailService,
    EventStaffService,
    CheckInService,
  ],
  exports: [TicketIssuanceService, TicketEmailService],
})
export class TicketsModule {}
