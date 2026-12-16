import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/access/access-token";
import { PaymentsService } from "./payments.service";

@ApiTags("Booking payments")
@ApiBearerAuth()
@Controller("bookings/:bookingId/payments")
@UseGuards(AccessTokenGuard)
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post("vnpay")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  start(
    @Param("bookingId", ParseUUIDPipe) bookingId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.payments.startVnpay(user.id, bookingId, request.ip);
  }

  @Get()
  @Header("Cache-Control", "no-store")
  list(
    @Param("bookingId", ParseUUIDPipe) bookingId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.payments.listForBooking(user.id, bookingId);
  }
}
