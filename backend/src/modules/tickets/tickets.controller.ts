import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from "@nestjs/swagger";
import { PageQuery } from "../../common/http/page.query";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/access/access-token";
import { TicketsService } from "./tickets.service";

@ApiTags("Tickets")
@ApiBearerAuth()
@Controller("tickets")
@UseGuards(AccessTokenGuard)
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  list(@CurrentUser() user: AuthenticatedUser, @Query() page: PageQuery) {
    return this.tickets.list(user.id, page);
  }

  @Get(":id/qr")
  @Header("Cache-Control", "no-store")
  @Header("X-Content-Type-Options", "nosniff")
  @ApiProduces("image/png")
  @ApiOkResponse({ schema: { type: "string", format: "binary" } })
  png(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.tickets.readQr(user.id, id);
  }
}
