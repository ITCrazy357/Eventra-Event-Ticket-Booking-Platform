import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { RoleName } from "../../../generated/prisma/client";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../../auth/access/access-token";
import { Roles, RolesGuard } from "../../auth/access/roles.guard";
import { CreateTicketTypeDto, UpdateTicketTypeDto } from "./ticket-types.dto";
import { TicketTypesService } from "./ticket-types.service";

@ApiTags("Ticket types")
@ApiBearerAuth()
@Controller("organizers/:organizerId/events/:eventId/ticket-types")
@UseGuards(AccessTokenGuard, RolesGuard)
@Roles([RoleName.ORGANIZER, RoleName.ADMIN])
export class TicketTypesController {
  constructor(private readonly ticketTypes: TicketTypesService) {}

  @Post()
  create(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateTicketTypeDto,
  ) {
    return this.ticketTypes.create(organizerId, eventId, user, body);
  }

  @Patch(":id")
  update(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateTicketTypeDto,
  ) {
    return this.ticketTypes.update(organizerId, eventId, id, user, body);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.ticketTypes.remove(organizerId, eventId, id, user);
  }
}
