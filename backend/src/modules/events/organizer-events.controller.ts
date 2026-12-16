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
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from "@nestjs/swagger";
import { RoleName } from "../../generated/prisma/client";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/access/access-token";
import { Roles, RolesGuard } from "../auth/access/roles.guard";
import { EventLifecycleService } from "./event-lifecycle.service";
import { BANNER_MAX_BYTES } from "./event-media.service";
import { EventsQueryService } from "./events-query.service";
import {
  CreateEventDto,
  ManagedEventQuery,
  UpdateEventDto,
} from "./events.dto";
import { EventsService } from "./events.service";

@ApiTags("Organizer events")
@ApiBearerAuth()
@Controller("organizers/:organizerId/events")
@UseGuards(AccessTokenGuard, RolesGuard)
@Roles([RoleName.ORGANIZER, RoleName.ADMIN])
export class OrganizerEventsController {
  constructor(
    private readonly events: EventsService,
    private readonly queries: EventsQueryService,
    private readonly lifecycle: EventLifecycleService,
  ) {}

  @Get()
  list(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ManagedEventQuery,
  ) {
    return this.queries.listManaged(organizerId, user, query);
  }

  @Get(":eventId")
  find(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.queries.findManaged(organizerId, id, user);
  }

  @Post()
  create(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateEventDto,
  ) {
    return this.events.create(organizerId, user, body);
  }

  @Patch(":eventId")
  update(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateEventDto,
  ) {
    return this.events.update(organizerId, id, user, body);
  }

  @Delete(":eventId")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.events.remove(organizerId, id, user);
  }

  @Put(":eventId/banner")
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["file"],
      properties: { file: { type: "string", format: "binary" } },
    },
  })
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: BANNER_MAX_BYTES, files: 1, fields: 0 },
    }),
  )
  banner(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.events.replaceBanner(organizerId, id, user, file);
  }

  @Post(":eventId/submit")
  @HttpCode(HttpStatus.OK)
  submit(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.lifecycle.submit(organizerId, id, user);
  }

  @Post(":eventId/open-sales")
  @HttpCode(HttpStatus.OK)
  openSales(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.lifecycle.openSales(organizerId, id, user);
  }

  @Post(":eventId/complete")
  @HttpCode(HttpStatus.OK)
  complete(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.lifecycle.complete(organizerId, id, user);
  }

  @Post(":eventId/cancel")
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param("organizerId", ParseUUIDPipe) organizerId: string,
    @Param("eventId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.lifecycle.cancel(organizerId, id, user);
  }
}
