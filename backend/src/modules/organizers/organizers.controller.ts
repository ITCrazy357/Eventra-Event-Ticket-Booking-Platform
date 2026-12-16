import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { RoleName } from "../../generated/prisma/client";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/access/access-token";
import { Roles, RolesGuard } from "../auth/access/roles.guard";
import { OrganizersService } from "./organizers.service";

@ApiTags("Organizers")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "A valid access token is required" })
@ApiForbiddenResponse({
  description: "The account lacks access to the organizer",
})
@Controller("organizers")
@UseGuards(AccessTokenGuard, RolesGuard)
export class OrganizersController {
  constructor(private readonly organizers: OrganizersService) {}

  @Get(":organizerId")
  @Roles([RoleName.ORGANIZER, RoleName.STAFF, RoleName.ADMIN])
  @Header("Cache-Control", "no-store")
  findOne(
    @Param("organizerId", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.organizers.findAccessible(id, user);
  }
}
