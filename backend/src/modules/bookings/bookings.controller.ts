import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from "@nestjs/swagger";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Response } from "express";
import { ApiMetrics } from "../../observability/api-metrics";
import {
  AccessTokenGuard,
  CurrentUser,
  type AuthenticatedUser,
} from "../auth/access/access-token";
import { BookingReleaseService } from "./booking-release.service";
import { BookingQuery, CreateBookingDto } from "./bookings.dto";
import { BookingsService } from "./bookings.service";

@ApiTags("Bookings")
@ApiBearerAuth()
@Controller("bookings")
@UseGuards(AccessTokenGuard)
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly release: BookingReleaseService,
    private readonly metrics: ApiMetrics,
  ) {}

  @Post()
  @UseGuards(ThrottlerGuard)
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    description: "Reuse the same key when retrying the same order",
  })
  @ApiOkResponse({ description: "The booking already exists for this key" })
  @Header("Cache-Control", "no-store")
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Headers("idempotency-key") key: string | undefined,
    @Body() body: CreateBookingDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      const result = await this.bookings.create(user.id, key, body);
      this.metrics.recordBooking(result.replayed ? "replayed" : "held");
      if (result.replayed) response.status(HttpStatus.OK);
      return result.booking;
    } catch (error) {
      const payload = error instanceof HttpException ? error.getResponse() : null;
      const code = payload && typeof payload === "object" && "code" in payload ? payload.code : null;
      if (code === "SOLD_OUT") this.metrics.recordBooking("sold_out");
      else if (code === "HOLD_LIMIT") this.metrics.recordBooking("hold_limit");
      else this.metrics.recordBooking(error instanceof HttpException && error.getStatus() < 500 ? "rejected" : "error");
      throw error;
    }
  }

  @Get()
  @Header("Cache-Control", "no-store")
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: BookingQuery) {
    return this.bookings.list(user.id, query);
  }

  @Get(":id")
  @Header("Cache-Control", "no-store")
  find(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.bookings.findOwned(user.id, id);
  }

  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  @Header("Cache-Control", "no-store")
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    await this.release.cancelOwned(user.id, id);
    return this.bookings.findOwned(user.id, id);
  }
}
