import { Module } from '@nestjs/common';
import { DistributionController } from './distribution.controller';
import { DistributionService } from './distribution.service';
import { StorePartnerController } from './store-partner.controller';
import { StorePartnerService } from './store-partner.service';
import { StorePartnerPayoutService } from './store-partner-payout.service';
import { ShareModule } from '../share/share.module';

@Module({
  imports: [ShareModule],
  controllers: [DistributionController, StorePartnerController],
  providers: [DistributionService, StorePartnerService, StorePartnerPayoutService],
  exports: [DistributionService, StorePartnerService, StorePartnerPayoutService],
})
export class DistributionModule {}
