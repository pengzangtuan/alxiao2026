import { Module } from '@nestjs/common';
import { TeamLotteryController } from './team-lottery.controller';
import { TeamLotteryService } from './team-lottery.service';
import { NotificationModule } from '../notification/notification.module';
import { PaymentModule } from '../payment/payment.module';
import { CouponsModule } from '../coupons/coupons.module';
import { MatchGameModule } from '../match-game/match-game.module';

@Module({
  imports: [NotificationModule, PaymentModule, CouponsModule, MatchGameModule],
  controllers: [TeamLotteryController],
  providers: [TeamLotteryService],
  exports: [TeamLotteryService],
})
export class TeamLotteryModule {}
