import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AuthModule } from "../auth/auth.module";
import { EventsModule } from "../events/events.module";
import { PaymentReconciliationController } from "./payment-reconciliation.controller";
import { PaymentReconciliationService } from "./payment-reconciliation.service";
import { PaymentsController } from "./payments.controller";
import { PaymentsService } from "./payments.service";
import { VnpayGateway } from "./vnpay/vnpay-gateway.service";
import { VnpayIpnService } from "./vnpay/vnpay-ipn.service";
import { VnpayController } from "./vnpay/vnpay.controller";

@Module({
  imports: [AuthModule, DatabaseModule, EventsModule],
  controllers: [
    PaymentsController,
    VnpayController,
    PaymentReconciliationController,
  ],
  providers: [
    PaymentsService,
    VnpayGateway,
    VnpayIpnService,
    PaymentReconciliationService,
  ],
})
export class PaymentsModule {}
