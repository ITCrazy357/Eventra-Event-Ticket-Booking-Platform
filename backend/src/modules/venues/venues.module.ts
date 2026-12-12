import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { AuthModule } from '../auth/auth.module';
import { OrganizersModule } from '../organizers/organizers.module';
import { VenuesController } from './venues.controller';
import { VenuesService } from './venues.service';

@Module({
  imports: [AuthModule, DatabaseModule, OrganizersModule],
  controllers: [VenuesController],
  providers: [VenuesService],
})
export class VenuesModule {}
