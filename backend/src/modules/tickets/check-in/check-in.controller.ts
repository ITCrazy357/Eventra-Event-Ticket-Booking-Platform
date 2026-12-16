import {
  Body,
  Controller,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsString, Matches } from "class-validator";
import { RoleName } from "../../../generated/prisma/client";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../../auth/access/access-token";
import { Roles, RolesGuard } from "../../auth/access/roles.guard";
import { QR_TOKEN_PATTERN } from "../ticket-qr.service";
import { CheckInService } from "./check-in.service";

class CheckInDto {
  @ApiProperty({
    description: "Opaque text scanned from the ticket QR code",
    minLength: 43,
    maxLength: 43,
    writeOnly: true,
  })
  @IsString()
  @Matches(QR_TOKEN_PATTERN)
  token!: string;
}

@ApiTags("Check-in")
@ApiBearerAuth()
@Controller("events/:eventId/check-ins")
@UseGuards(AccessTokenGuard, RolesGuard)
@Roles([RoleName.STAFF])
export class CheckInController {
  constructor(private readonly checkIn: CheckInService) {}

  @Post()
  @Header("Cache-Control", "no-store")
  scan(
    @Param("eventId", ParseUUIDPipe) eventId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CheckInDto,
  ) {
    return this.checkIn.scan(eventId, user.id, body.token);
  }
}
