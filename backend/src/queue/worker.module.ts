import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { validateEnvironment } from "../config/environment";
import { DatabaseModule } from "../database/database.module";
import { BookingsModule } from "../modules/bookings/bookings.module";
import { TicketsModule } from "../modules/tickets/tickets.module";
import { QueueWorkerService } from "./queue-worker.service";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnvironment,
    }),
    DatabaseModule,
    BookingsModule,
    TicketsModule,
  ],
  providers: [QueueWorkerService],
})
export class WorkerModule {}
