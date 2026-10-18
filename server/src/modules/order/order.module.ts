import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { SettlementModule } from '../settlement/settlement.module';
import { DistributionModule } from '../distribution/distribution.module';
import { CouponsModule } from '../coupons/coupons.module';
import { OrderController } from './order.controller';
import { OrderExpireRefundService } from './order-expire-refund.service';
import { OrderPaySweepService } from './order-pay-sweep.service';
import { OrderService } from './order.service';

@Module({
  imports: [NotificationModule, SettlementModule, DistributionModule, CouponsModule],
  controllers: [OrderController],
  providers: [OrderService, OrderExpireRefundService, OrderPaySweepService],
})
export class OrderModule {}
