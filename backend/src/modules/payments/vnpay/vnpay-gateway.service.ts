import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { Environment } from "../../../config/environment";

export const VNPAY_PROVIDER = "VNPAY";
export const VNPAY_MINIMUM_VND = 5_000n;
export const VNPAY_MAX_SCALED_AMOUNT = 999_999_999_999n;
export const VNPAY_AMOUNT_FACTOR = 100n;
const SANDBOX_PAY_URL = "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html";
const VNPAY_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function formatVnpayDate(date: Date): string {
  const parts = Object.fromEntries(
    VNPAY_TIME.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}${parts.month}${parts.day}${parts.hour}${parts.minute}${parts.second}`;
}

export function parseVnpayDate(value: string | undefined): Date | undefined {
  if (!value || !/^\d{14}$/.test(value)) return;
  const date = new Date(
    `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12)}+07:00`,
  );
  if (Number.isNaN(date.getTime()) || formatVnpayDate(date) !== value) return;
  return date;
}

export function vnpayClientIp(address: string | undefined): string {
  const ip =
    address === "::1" ? "127.0.0.1" : address?.replace(/^::ffff:/i, "");
  if (!ip || !isIP(ip))
    throw new BadRequestException("Client IP address is unavailable");
  return ip;
}

function encodeForm(value: string): string {
  return encodeURIComponent(value).replace(/%20/g, "+");
}

function canonicalQuery(fields: ReadonlyMap<string, string>): string {
  return [...fields.keys()]
    .sort()
    .map((key) => `${encodeForm(key)}=${encodeForm(fields.get(key)!)}`)
    .join("&");
}

@Injectable()
export class VnpayGateway {
  constructor(private readonly config: ConfigService<Environment, true>) {}

  assertConfigured(): void {
    this.settings();
  }

  createPaymentUrl(
    payment: {
      merchantReference: string;
      amount: bigint;
      requestIp: string;
      createdAt: Date;
    },
    expiresAt: Date,
  ): string {
    const { merchant, secret, returnUrl } = this.settings();
    const fields = new Map(
      Object.entries({
        vnp_Version: "2.1.0",
        vnp_Command: "pay",
        vnp_TmnCode: merchant,
        vnp_Amount: (payment.amount * VNPAY_AMOUNT_FACTOR).toString(),
        vnp_CurrCode: "VND",
        vnp_TxnRef: payment.merchantReference,
        vnp_OrderInfo: `Thanh toan Eventra ${payment.merchantReference}`,
        vnp_OrderType: "other",
        vnp_Locale: "vn",
        vnp_ReturnUrl: returnUrl,
        vnp_IpAddr: payment.requestIp,
        vnp_CreateDate: formatVnpayDate(payment.createdAt),
        vnp_ExpireDate: formatVnpayDate(expiresAt),
      }),
    );
    const query = canonicalQuery(fields);
    return `${SANDBOX_PAY_URL}?${query}&vnp_SecureHash=${createHmac("sha512", secret).update(query).digest("hex")}`;
  }

  verifyQuery(originalUrl: string): ReadonlyMap<string, string> | undefined {
    const { merchant, secret } = this.settings();
    const question = originalUrl.indexOf("?");
    if (question === -1) return;

    const fields = new Map<string, string>();
    for (const [key, value] of new URLSearchParams(
      originalUrl.slice(question + 1),
    )) {
      if (!key.startsWith("vnp_")) continue;
      if (fields.has(key)) return;
      fields.set(key, value);
    }

    const provided = fields.get("vnp_SecureHash");
    if (
      !provided ||
      !/^[0-9a-f]{128}$/i.test(provided) ||
      fields.get("vnp_TmnCode") !== merchant
    )
      return;
    fields.delete("vnp_SecureHash");
    fields.delete("vnp_SecureHashType");
    const expected = createHmac("sha512", secret)
      .update(canonicalQuery(fields))
      .digest();
    if (!timingSafeEqual(Buffer.from(provided, "hex"), expected)) return;
    return fields;
  }

  private settings() {
    const merchant = this.config.get("VNPAY_TMN_CODE", { infer: true });
    const secret = this.config.get("VNPAY_HASH_SECRET", { infer: true });
    const returnUrl = this.config.get("VNPAY_RETURN_URL", { infer: true });
    if (!merchant || !secret || !returnUrl)
      throw new ServiceUnavailableException("VNPay Sandbox is not configured");
    return { merchant, secret, returnUrl };
  }
}
