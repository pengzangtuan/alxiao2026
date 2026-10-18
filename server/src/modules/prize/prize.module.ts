import { Module } from '@nestjs/common';
import { PrizeController } from './prize.controller';
import { PrizeService } from './prize.service';
import { StockReplenishService } from './stock-replenish.service';

@Module({
  controllers: [PrizeController],
  providers: [PrizeService, StockReplenishService],
  exports: [StockReplenishService]
})
export class PrizeModule {}
