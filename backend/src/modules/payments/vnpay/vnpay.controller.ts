import { Controller, Get, Header, HttpStatus, Req, Res } from "@nestjs/common";
import { ApiOkResponse, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { VnpayIpnService } from "./vnpay-ipn.service";

@ApiTags("VNPay Sandbox")
@Controller("payments/vnpay")
export class VnpayController {
  constructor(private readonly ipn: VnpayIpnService) {}

  @Get("ipn")
  @Header("Cache-Control", "no-store")
  @ApiOkResponse({
    description: "VNPay IPN acknowledgement with RspCode and Message",
  })
  async receive(
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.ipn.receive(request.originalUrl);
    response.status(HttpStatus.OK).json(result);
  }

  @Get("return")
  @Header("Cache-Control", "no-store")
  @ApiOkResponse({
    description: "Read-only payment status recorded by Eventra",
  })
  readReturn(@Req() request: Request) {
    return this.ipn.readReturn(request.originalUrl);
  }
}
