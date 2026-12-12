import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PageQuery } from '../../common/http/page.query';
import { RoleName } from '../../generated/prisma/client';
import { AccessTokenGuard } from '../auth/access/access-token';
import { Roles, RolesGuard } from '../auth/access/roles.guard';
import { PaymentReconciliationService } from './payment-reconciliation.service';

@ApiTags('Payment reconciliation')
@ApiBearerAuth()
@Controller('admin/payments')
@UseGuards(AccessTokenGuard, RolesGuard)
@Roles([RoleName.ADMIN])
export class PaymentReconciliationController {
  constructor(private readonly reconciliation: PaymentReconciliationService) {}

  @Get('refund-requests')
  @Header('Cache-Control', 'no-store')
  refunds(@Query() query: PageQuery) {
    return this.reconciliation.refunds(query);
  }

  @Get('review')
  @Header('Cache-Control', 'no-store')
  review(@Query() query: PageQuery) {
    return this.reconciliation.paymentsForReview(query);
  }
}
