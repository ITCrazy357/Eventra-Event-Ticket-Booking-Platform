import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module';
import { DependencyHealthService } from './dependency-health.service';
import { HealthController } from './health.controller';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController],
  providers: [DependencyHealthService],
})
export class HealthModule {}
