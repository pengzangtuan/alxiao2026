import { Module } from '@nestjs/common';
import { MatchGameController } from './match-game.controller';
import { MatchGameService } from './match-game.service';
import { MatchGameMerchantService } from './match-game-merchant.service';
import { MatchGamePrizeService } from './prize-grant.service';
import { MatchGameAdsService } from './match-game-ads.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [MatchGameController],
  providers: [MatchGameService, MatchGameMerchantService, MatchGamePrizeService, MatchGameAdsService],
  exports: [MatchGameService],
})
export class MatchGameModule {}
