import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { PageQuery } from "../../../common/http/page.query";
import { RoleName } from "../../../generated/prisma/client";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../../auth/access/access-token";
import { Roles, RolesGuard } from "../../auth/access/roles.guard";
import { EventStaffService } from "./event-staff.service";

@ApiTags("Event staff")
@ApiBearerAuth()
@Controller("organizers/:organizerId/events/:eventId/staff")
@UseGuards(AccessTokenGuard, RolesGuard)
@Roles([RoleName.ORGANIZER, RoleName.ADMIN])
export class EventStaffController {
  constructor(private readonly staff: EventStaffService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  list(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Query() page: PageQuery,
  ) {
    return this.staff.list(organizerId, eventId, actor, page);
  }

  @Put(":staffId")
  @HttpCode(HttpStatus.NO_CONTENT)
  assign(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Param("staffId", ParseUUIDPipe) staffId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.staff.assign(organizerId, eventId, staffId, actor);
  }

  @Delete(":staffId")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Param("staffId", ParseUUIDPipe) staffId: string,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.staff.remove(organizerId, eventId, staffId, actor);
  }
}
