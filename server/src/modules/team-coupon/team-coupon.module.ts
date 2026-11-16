import { Module } from '@nestjs/common';
import { TeamCouponController } from './team-coupon.controller';
import { TeamCouponService } from './team-coupon.service';

@Module({
  controllers: [TeamCouponController],
  providers: [TeamCouponService],
  exports: [TeamCouponService],
})
export class TeamCouponModule {}
