import { Module } from "@nestjs/common";
import { TerminusModule } from "@nestjs/terminus";
import { DatabaseModule } from "../../database/database.module";
import { DependencyHealthService } from "./dependency-health.service";
import { HealthController } from "./health.controller";

@Module({
  imports: [DatabaseModule, TerminusModule.forRoot({ logger: false })],
  controllers: [HealthController],
  providers: [DependencyHealthService],
})
export class HealthModule {}
