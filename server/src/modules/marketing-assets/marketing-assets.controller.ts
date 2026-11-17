import { Controller, Get } from '@nestjs/common';
import { MarketingAssetsService } from './marketing-assets.service';

@Controller('marketing')
export class MarketingAssetsController {
  constructor(private readonly service: MarketingAssetsService) {}

  /** GET /api/marketing/assets —— 营销图片素材统一出口，前端运行时拉取 */
  @Get('assets')
  getAssets() {
    return { code: 200, msg: 'ok', data: this.service.getAssets() };
  }
}
