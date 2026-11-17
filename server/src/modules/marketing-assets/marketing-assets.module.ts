import { Module } from '@nestjs/common';
import { MarketingAssetsController } from './marketing-assets.controller';
import { MarketingAssetsService } from './marketing-assets.service';

@Module({
  controllers: [MarketingAssetsController],
  providers: [MarketingAssetsService],
})
export class MarketingAssetsModule {}
