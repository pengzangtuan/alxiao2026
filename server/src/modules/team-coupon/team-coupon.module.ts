import { Module } from '@nestjs/common';
import { TeamCouponController } from './team-coupon.controller';
import { TeamCouponService } from './team-coupon.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [TeamCouponController],
  providers: [TeamCouponService],
  exports: [TeamCouponService],
})
export class TeamCouponModule {}
