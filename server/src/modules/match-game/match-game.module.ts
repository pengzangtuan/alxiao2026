import { Module } from '@nestjs/common';
import { MatchGameController } from './match-game.controller';
import { MatchGameService } from './match-game.service';
import { PrizeGrantService } from './prize-grant.service';
import { NotificationModule } from '../notification/notification.module';
import { PaymentModule } from '../payment/payment.module';

@Module({
  imports: [NotificationModule, PaymentModule],
  controllers: [MatchGameController],
  providers: [MatchGameService, PrizeGrantService],
  exports: [MatchGameService, PrizeGrantService],
})
export class MatchGameModule {}
