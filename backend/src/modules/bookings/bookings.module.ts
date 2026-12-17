import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { DatabaseModule } from "../../database/database.module";
import { ObservabilityModule } from "../../observability/api-metrics";
import { AuthModule } from "../auth/auth.module";
import type { AuthenticatedRequest } from "../auth/access/access-token";
import { EventsModule } from "../events/events.module";
import { BookingReleaseService } from "./booking-release.service";
import { BookingsController } from "./bookings.controller";
import { BookingsService } from "./bookings.service";

@Module({
  imports: [
    AuthModule,
    DatabaseModule,
    EventsModule,
    ObservabilityModule,
    ThrottlerModule.forRoot([
      { name: "ip", ttl: 60_000, limit: 1_200 },
      {
        name: "user",
        ttl: 60_000,
        limit: 25,
        getTracker: (request) => (request as AuthenticatedRequest).user!.id,
      },
    ]),
  ],
  controllers: [BookingsController],
  providers: [BookingsService, BookingReleaseService],
  exports: [BookingReleaseService],
})
export class BookingsModule {}
