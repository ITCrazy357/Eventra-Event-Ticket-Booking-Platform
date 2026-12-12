import { Injectable } from '@nestjs/common';
import { pageResult, type PageQuery } from '../../common/http/page.query';
import { PrismaService } from '../../database/prisma.service';
import { PaymentStatus, RefundRequestStatus } from '../../generated/prisma/client';

const RECONCILIATION_FIELDS = {
  bookingId: true, provider: true, merchantReference: true, providerPaymentId: true,
  responseCode: true, transactionStatus: true, paidAt: true, status: true,
} as const;

@Injectable()
export class PaymentReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  async refunds(query: PageQuery) {
    const where = { status: RefundRequestStatus.PENDING };
    const [requests, total] = await this.prisma.$transaction([
      this.prisma.refundRequest.findMany({
        where, orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }], skip: query.skip, take: query.limit,
        include: { payment: { select: RECONCILIATION_FIELDS } },
      }),
      this.prisma.refundRequest.count({ where }),
    ]);
    return pageResult(requests.map((request) => ({ ...request, amount: request.amount.toString() })), total, query);
  }

  async paymentsForReview(query: PageQuery) {
    const where = { status: PaymentStatus.REVIEW_REQUIRED };
    const [payments, total] = await this.prisma.$transaction([
      this.prisma.payment.findMany({
        where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: query.skip, take: query.limit,
        select: { ...RECONCILIATION_FIELDS, id: true, amount: true, createdAt: true },
      }),
      this.prisma.payment.count({ where }),
    ]);
    return pageResult(payments.map((payment) => ({ ...payment, amount: payment.amount.toString() })), total, query);
  }
}
