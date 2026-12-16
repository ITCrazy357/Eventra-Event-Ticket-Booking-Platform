import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AuthModule } from "../auth/auth.module";
import { OrganizersModule } from "../organizers/organizers.module";
import { AdminEventsController } from "./admin-events.controller";
import { CatalogCacheService } from "./catalog-cache.service";
import { EventAccessService } from "./event-access.service";
import { EventCancellationService } from "./event-cancellation.service";
import { EventLifecycleService } from "./event-lifecycle.service";
import { EventMediaService } from "./event-media.service";
import { EventsQueryService } from "./events-query.service";
import { EventsService } from "./events.service";
import { OrganizerEventsController } from "./organizer-events.controller";
import { PublicEventsController } from "./public-events.controller";
import { TicketTypesController } from "./ticket-types/ticket-types.controller";
import { TicketTypesService } from "./ticket-types/ticket-types.service";

@Module({
  imports: [AuthModule, DatabaseModule, OrganizersModule],
  controllers: [
    AdminEventsController,
    OrganizerEventsController,
    PublicEventsController,
    TicketTypesController,
  ],
  providers: [
    CatalogCacheService,
    EventAccessService,
    EventCancellationService,
    EventLifecycleService,
    EventMediaService,
    EventsQueryService,
    EventsService,
    TicketTypesService,
  ],
  exports: [EventAccessService],
})
export class EventsModule {}
