import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { getSupabaseClient } from '@/storage/database/supabase-client';

export type ReplenishCycle = 'weekly' | 'monthly';

export interface ReplenishResult {
  prizes_scanned: number;
  prizes_replenished: number;
  leader_scanned: number;
  leader_replenished: number;
}

/**
 * 库存自动补充：
 * - 普通抽奖奖品（prizes.stock）
 * - 组队团长必得奖品（merchant_team_lottery_configs.leader_prize_stock）
 *
 * 周期为「每周」（周一 00:00 起算）或「每月」（1 号 00:00 起算），
 * 每个周期内只执行一次，把库存**重置为** N 份（不是叠加，后台设 300 就是每周期回到 300）。
 */
@Injectable()
export class StockReplenishService {
  private readonly logger = new Logger(StockReplenishService.name);
  private client = getSupabaseClient();

  /** 每小时第 5 分钟检查一次，进入新周期后第一次执行即补库存 */
  @Cron('0 5 * * * *')
  async handleCron() {
    const result = await this.replenishAll();
    if (result.prizes_replenished > 0 || result.leader_replenished > 0) {
      this.logger.log(
        `库存自动补充完成：奖品 ${result.prizes_replenished}/${result.prizes_scanned}，团长奖 ${result.leader_replenished}/${result.leader_scanned}`,
      );
    }
  }

  /** 计算当前周期起点（本地时区的周一 0 点 / 每月 1 号 0 点） */
  private periodStart(cycle: ReplenishCycle, now: Date): Date {
    const start = new Date(now.getTime());
    start.setHours(0, 0, 0, 0);
    if (cycle === 'weekly') {
      const dayOfWeek = start.getDay(); // 0=周日
      const offset = (dayOfWeek + 6) % 7; // 周一为 0
      start.setDate(start.getDate() - offset);
      return start;
    }
    start.setDate(1);
    return start;
  }

  private isDue(cycle: unknown, lastAt: unknown, now: Date): boolean {
    if (cycle !== 'weekly' && cycle !== 'monthly') return false;
    if (!lastAt) return true;
    const last = new Date(String(lastAt));
    if (Number.isNaN(last.getTime())) return true;
    return last < this.periodStart(cycle as ReplenishCycle, now);
  }

  /** 立即执行一次补充（定时任务与手动触发共用） */
  async replenishAll(): Promise<ReplenishResult> {
    const now = new Date();
    const result: ReplenishResult = {
      prizes_scanned: 0,
      prizes_replenished: 0,
      leader_scanned: 0,
      leader_replenished: 0,
    };

    // 1) 普通抽奖奖品库存
    const { data: prizeRows, error: prizeError } = await this.client
      .from('prizes')
      .select(
        'id, merchant_id, name, stock, stock_auto_replenish, stock_replenish_cycle, stock_replenish_qty, stock_replenished_at',
      )
      .eq('stock_auto_replenish', true);
    if (prizeError) {
      this.logger.warn(`查询自动补库存奖品失败（可能尚未升级库表）：${prizeError.message}`);
    } else {
      for (const row of (prizeRows || []) as any[]) {
        result.prizes_scanned += 1;
        // 目标库存：每周期把 stock 重置为该值
        const target = Math.floor(Number(row.stock_replenish_qty) || 0);
        if (target <= 0) continue;
        if (!this.isDue(row.stock_replenish_cycle, row.stock_replenished_at, now)) continue;
        const currentStock = Number(row.stock) || 0;
        const { data: updated, error } = await this.client
          .from('prizes')
          .update({
            stock: target,
            stock_replenished_at: now.toISOString(),
            updated_at: now.toISOString(),
          })
          .eq('id', row.id)
          .eq('stock', row.stock)
          .select('id');
        if (error) {
          this.logger.error(`奖品 ${row.id} 自动补库存失败：${error.message}`);
        } else if (updated && updated.length > 0) {
          result.prizes_replenished += 1;
          this.logger.log(
            `奖品「${row.name}」(${row.id}) 库存已重置：${currentStock} → ${target}（周期 ${row.stock_replenish_cycle}）`,
          );
        }
      }
    }

    // 2) 组队团长必得奖品库存（独立库存）
    const { data: configRows, error: configError } = await this.client
      .from('merchant_team_lottery_configs')
      .select(
        'id, merchant_id, leader_prize_stock, leader_prize_sold_out, enabled, leader_stock_auto_replenish, leader_stock_replenish_cycle, leader_stock_replenish_qty, leader_stock_replenished_at',
      )
      .eq('leader_stock_auto_replenish', true);
    if (configError) {
      this.logger.warn(`查询自动补库存团长奖失败（可能尚未升级库表）：${configError.message}`);
    } else {
      for (const row of (configRows || []) as any[]) {
        result.leader_scanned += 1;
        // 目标库存：每周期把团长奖库存重置为该值
        const target = Math.floor(Number(row.leader_stock_replenish_qty) || 0);
        if (target <= 0) continue;
        // 不限量（null）无需补充
        if (row.leader_prize_stock === null || row.leader_prize_stock === undefined) continue;
        if (!this.isDue(row.leader_stock_replenish_cycle, row.leader_stock_replenished_at, now)) continue;
        const currentStock = Number(row.leader_prize_stock) || 0;
        const { data: updated, error } = await this.client
          .from('merchant_team_lottery_configs')
          .update({
            leader_prize_stock: target,
            // 补库存后自动恢复组队抽奖入口
            enabled: true,
            leader_prize_sold_out: false,
            leader_stock_replenished_at: now.toISOString(),
            updated_at: now.toISOString(),
          })
          .eq('id', row.id)
          .eq('leader_prize_stock', row.leader_prize_stock)
          .select('id');
        if (error) {
          this.logger.error(`团长奖 ${row.id} 自动补库存失败：${error.message}`);
        } else if (updated && updated.length > 0) {
          result.leader_replenished += 1;
          this.logger.log(
            `团长奖（商户 ${row.merchant_id}）库存已重置：${currentStock} → ${target}，入口已恢复（周期 ${row.leader_stock_replenish_cycle}）`,
          );
        }
      }
    }

    return result;
  }
}
