import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { DatabaseModule } from '../../database/database.module';
import { AuthModule } from '../auth/auth.module';
import { EventsModule } from '../events/events.module';
import { BookingExpirationJob } from './booking-expiration.job';
import { BookingReleaseService } from './booking-release.service';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [AuthModule, DatabaseModule, EventsModule, ScheduleModule.forRoot()],
  controllers: [BookingsController],
  providers: [BookingsService, BookingReleaseService, BookingExpirationJob],
})
export class BookingsModule {}
