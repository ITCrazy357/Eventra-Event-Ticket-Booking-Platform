import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuthModule } from '../auth/auth.module';
import { EventsModule } from '../events/events.module';
import { BookingReleaseService } from './booking-release.service';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [AuthModule, DatabaseModule, EventsModule],
  controllers: [BookingsController],
  providers: [BookingsService, BookingReleaseService],
  exports: [BookingReleaseService],
})
export class BookingsModule {}
