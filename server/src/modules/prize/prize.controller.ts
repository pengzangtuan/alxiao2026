import { Controller, Get, Post, Put, Delete, Param, Body, Query } from '@nestjs/common';
import { PrizeService } from './prize.service';
import { StockReplenishService } from './stock-replenish.service';

@Controller('prizes')
export class PrizeController {
  constructor(
    private readonly prizeService: PrizeService,
    private readonly stockReplenishService: StockReplenishService,
  ) {}

  /** 手动触发一次库存自动补充（定时任务每小时也会跑一次） */
  @Post('jobs/replenish-stock')
  async replenishStock() {
    const data = await this.stockReplenishService.replenishAll();
    return { code: 200, msg: 'success', data };
  }

  @Get()
  findAll(@Query('merchant_id') merchantId?: string) {
    return this.prizeService.findAll(merchantId);
  }

  @Get('active')
  async findActive(@Query('merchant_id') merchantId?: string, @Query('order_id') orderId?: string) {
    // 传订单号时按订单所属商家隔离奖池
    if (orderId) {
      const mid = await this.prizeService.resolveMerchantIdByOrderId(orderId);
      return this.prizeService.findActive(mid);
    }
    return this.prizeService.findActive(merchantId);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.prizeService.findOne(id);
  }

  @Post()
  create(@Body() body: { name: string; description?: string; probability?: string; image_url?: string; stock?: number; prize_type?: 'coupon' | 'product' | 'free_meal'; coupon_amount?: number; coupon_min_spend?: number; product_name?: string; product_value?: number; merchant_id?: number | null; validity_hours?: number | null; daily_quota?: number | null; is_fallback?: boolean; stock_auto_replenish?: boolean; stock_replenish_cycle?: 'weekly' | 'monthly' | null; stock_replenish_qty?: number }) {
    return this.prizeService.create(body);
  }

  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() body: Partial<{ name: string; description: string; probability: string; image_url: string; stock: number; is_active: boolean; prize_type: 'coupon' | 'product' | 'free_meal'; coupon_amount: number; coupon_min_spend: number; product_name: string; product_value: number; merchant_id: number | null; validity_hours: number | null; daily_quota: number | null; is_fallback: boolean; stock_auto_replenish: boolean; stock_replenish_cycle: 'weekly' | 'monthly' | null; stock_replenish_qty: number }>
  ) {
    return this.prizeService.update(id, body);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.prizeService.remove(id);
  }
}