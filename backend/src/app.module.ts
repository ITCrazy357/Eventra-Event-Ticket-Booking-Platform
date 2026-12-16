import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { validateEnvironment } from "./config/environment";
import { AuthModule } from "./modules/auth/auth.module";
import { BookingsModule } from "./modules/bookings/bookings.module";
import { CategoriesModule } from "./modules/categories/categories.module";
import { EventsModule } from "./modules/events/events.module";
import { HealthModule } from "./modules/health/health.module";
import { OrganizersModule } from "./modules/organizers/organizers.module";
import { PaymentsModule } from "./modules/payments/payments.module";
import { RealtimeModule } from "./modules/realtime/realtime.module";
import { TicketsModule } from "./modules/tickets/tickets.module";
import { VenuesModule } from "./modules/venues/venues.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnvironment,
    }),
    HealthModule,
    AuthModule,
    OrganizersModule,
    CategoriesModule,
    VenuesModule,
    EventsModule,
    BookingsModule,
    PaymentsModule,
    RealtimeModule,
    TicketsModule,
  ],
})
export class AppModule {}
