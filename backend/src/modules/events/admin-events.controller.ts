import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { RoleName } from "../../generated/prisma/client";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/access/access-token";
import { Roles, RolesGuard } from "../auth/access/roles.guard";
import { EventLifecycleService } from "./event-lifecycle.service";
import { EventsQueryService } from "./events-query.service";
import { EventReviewDto, ManagedEventQuery } from "./events.dto";

@ApiTags("Event review")
@ApiBearerAuth()
@Controller("admin/events")
@UseGuards(AccessTokenGuard, RolesGuard)
@Roles([RoleName.ADMIN])
export class AdminEventsController {
  constructor(
    private readonly queries: EventsQueryService,
    private readonly lifecycle: EventLifecycleService,
  ) {}

  @Get()
  list(@Query() query: ManagedEventQuery) {
    return this.queries.listForReview(query);
  }

  @Post(":eventId/review")
  @HttpCode(HttpStatus.OK)
  review(
    @Param("eventId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: EventReviewDto,
  ) {
    return this.lifecycle.review(id, user, body);
  }
}
