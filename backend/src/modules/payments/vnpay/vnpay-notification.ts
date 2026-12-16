import { parseVnpayDate } from "./vnpay-gateway.service";

export function readVnpayReference(
  fields: ReadonlyMap<string, string>,
): string | undefined {
  const value = fields.get("vnp_TxnRef");
  return value && /^[A-Za-z0-9]{1,100}$/.test(value) ? value : undefined;
}

export function readVnpayAmount(
  fields: ReadonlyMap<string, string>,
): bigint | undefined {
  const value = fields.get("vnp_Amount");
  return value && /^\d{1,12}$/.test(value) ? BigInt(value) : undefined;
}

type GatewayCodes = { responseCode: string; transactionStatus: string };

export type PaymentReceipt = GatewayCodes & {
  providerPaymentId: string;
  paidAt: Date;
};

export type VnpayOutcome =
  | { kind: "success"; receipt: PaymentReceipt }
  | {
      kind: "review";
      receipt: GatewayCodes & { providerPaymentId?: string; paidAt?: Date };
    }
  | { kind: "failure"; receipt: GatewayCodes };

export function readVnpayOutcome(
  fields: ReadonlyMap<string, string>,
): VnpayOutcome | undefined {
  const responseCode = fields.get("vnp_ResponseCode");
  const transactionStatus = fields.get("vnp_TransactionStatus");
  if (
    !responseCode ||
    !transactionStatus ||
    !/^\d{2}$/.test(responseCode) ||
    !/^\d{2}$/.test(transactionStatus)
  )
    return;

  const codes = { responseCode, transactionStatus };
  const successful = responseCode === "00" && transactionStatus === "00";
  const needsReview =
    responseCode === "07" ||
    responseCode === "00" ||
    ["00", "04", "05", "06", "07", "09"].includes(transactionStatus);
  if (!successful && !needsReview) {
    if (transactionStatus === "02") return { kind: "failure", receipt: codes };
    return;
  }

  const number = fields.get("vnp_TransactionNo");
  const providerPaymentId =
    number && /^[1-9]\d{0,14}$/.test(number) ? number : undefined;
  const paidAt = parseVnpayDate(fields.get("vnp_PayDate"));
  if (successful) {
    if (!providerPaymentId || !paidAt) return;
    return {
      kind: "success",
      receipt: { ...codes, providerPaymentId, paidAt },
    };
  }
  return { kind: "review", receipt: { ...codes, providerPaymentId, paidAt } };
}
