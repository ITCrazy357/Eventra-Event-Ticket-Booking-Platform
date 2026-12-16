import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { PageQuery } from "../../common/http/page.query";
import { RoleName } from "../../generated/prisma/client";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/access/access-token";
import { Roles, RolesGuard } from "../auth/access/roles.guard";
import { CreateVenueDto, UpdateVenueDto } from "./venues.dto";
import { VenuesService } from "./venues.service";

@ApiTags("Venues")
@ApiBearerAuth()
@Controller("organizers/:organizerId/venues")
@UseGuards(AccessTokenGuard, RolesGuard)
@Roles([RoleName.ORGANIZER, RoleName.ADMIN])
export class VenuesController {
  constructor(private readonly venues: VenuesService) {}

  @Get()
  list(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() page: PageQuery,
  ) {
    return this.venues.list(organizerId, user, page);
  }

  @Get(":id")
  find(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.venues.find(organizerId, id, user);
  }

  @Post()
  create(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateVenueDto,
  ) {
    return this.venues.create(organizerId, user, body);
  }

  @Patch(":id")
  update(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateVenueDto,
  ) {
    return this.venues.update(organizerId, id, user, body);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.venues.remove(organizerId, id, user);
  }
}
