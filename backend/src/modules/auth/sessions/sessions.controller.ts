import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import {
  AccessTokenGuard,
  type AuthenticatedUser,
  CurrentUser,
} from "../access/access-token";
import { LoginDto, RefreshDto } from "./sessions.dto";
import { SessionsService } from "./sessions.service";

@ApiTags("Auth")
@Controller("auth")
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Post("login")
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  login(@Body() body: LoginDto) {
    return this.sessions.login(body.email, body.password);
  }

  @Post("refresh")
  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  refresh(@Body() body: RefreshDto) {
    return this.sessions.refresh(body.refreshToken);
  }

  @Post("logout")
  @ApiBearerAuth()
  @UseGuards(AccessTokenGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.sessions.logout(user);
  }

  @Get("me")
  @ApiBearerAuth()
  @UseGuards(AccessTokenGuard)
  @Header("Cache-Control", "no-store")
  me(@CurrentUser() user: AuthenticatedUser) {
    return { id: user.id, email: user.email, roles: user.roles };
  }
}
