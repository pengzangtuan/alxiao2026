import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { OrderService } from './order.service';
import { CouponsService } from '../coupons/coupons.service';

/**
 * 待支付订单超时关单 + 优惠券回流定时任务
 *
 * 规则：
 * 1. 订单创建后 pay_expire_at（默认 30 分钟）到期仍未支付 → 自动关单（status: closed），
 *    回补套餐库存、作废抽奖折扣券与支付单；
 * 2. 关单同时释放该订单锁定的优惠券（组队抽奖券 discount_coupons / 果园满减券 orchard_coupons），
 *    券状态回到 unused，可再次下单使用；
 * 3. 额外兜底扫一遍「锁定但订单已失效」的券，修复历史脏数据。
 *
 * 说明：用户打开订单列表时仍会懒触发关单，本任务保证「无人访问也能自动回流」。
 */
@Injectable()
export class OrderPaySweepService {
  private readonly logger = new Logger('OrderPaySweep');

  constructor(
    private readonly orderService: OrderService,
    private readonly couponsService: CouponsService,
  ) {}

  /** 每 5 分钟扫描一次（错开整点：分钟 2/7/12/...） */
  @Cron('0 2/5 * * * *')
  async handleCron(): Promise<void> {
    await this.sweepOnce('cron');
  }

  /** 执行一轮扫描：幂等，重复执行无副作用 */
  async sweepOnce(trigger: string): Promise<{
    scanned: number;
    closed: number;
    coupons_released: number;
  }> {
    const start = Date.now();
    const closedResult = await this.orderService.sweepExpiredCreatedOrders();
    let released = 0;
    try {
      const couponResult = await this.couponsService.releaseStaleLocks();
      released = couponResult.released;
    } catch (e) {
      this.logger.warn(`[${trigger}] 回收锁定优惠券失败: ${(e as Error).message}`);
    }

    if (closedResult.closed > 0 || released > 0) {
      this.logger.log(
        `[${trigger}] 超时关单完成：扫描待支付 ${closedResult.scanned} 笔，关单 ${closedResult.closed} 笔，回收优惠券 ${released} 张，耗时 ${Date.now() - start}ms`,
      );
    }
    return {
      scanned: closedResult.scanned,
      closed: closedResult.closed,
      coupons_released: released,
    };
  }
}
