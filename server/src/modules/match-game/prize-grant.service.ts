import { Injectable, Logger } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import * as crypto from 'crypto';
import { NotificationService } from '../notification/notification.service';

export type MatchGameMode = 'guaranteed' | 'blindbox';

export interface GrantContext {
  merchantId: number;
  sessionId: string;
  mode: MatchGameMode;
}

export interface GrantResult {
  is_winner: boolean;
  prize_id: string | null;
  prize_name: string;
  prize_type: string | null;
  redemption_code: string;
  refund_amount: number;
  refund_status: string | null;
  discount_rate: number;
  discount_cap: number;
  coupon_amount: number;
  coupon_min_spend: number;
  product_name: string;
  image_url: string | null;
  coupon_id?: string | null;
  is_fallback?: boolean;
}

/**
 * 消消乐奖品发放
 *
 * 与组队抽奖（team-lottery.service.ts 的 grantPrize / pickPrizeByProbability /
 * atomicDecrementStock / grantDiscountCoupon）保持同一套业务口径：
 * - product：生成 PRD-{ts}-{HEX6} 核销码，到店核销
 * - free_meal：消消乐无团长/团员之分，统一按团员处理 → BWC-{ts}-{HEX6} 核销码
 * - coupon：写入 discount_coupons 券包，source 固定 'match_game'
 * 差异：消消乐没有订单上下文，因此不做原路退款（refund_amount 恒为 0）。
 *
 * 注意：这里是规格书 13.1 的「方案 B」（独立实现 + 注释标注同步）；若后续要做彻底统一，
 * 可把三个 pick/grant 函数抽到共享 PrizeGrantService，再把组队抽奖改为 thin wrapper。
 */
@Injectable()
export class MatchGamePrizeService {
  private readonly logger = new Logger(MatchGamePrizeService.name);
  private supabase = getSupabaseClient();

  constructor(private readonly notification: NotificationService) {}

  /** 乐观锁扣库存，-1 表示并发失败/无库存 */
  private async atomicDecrementStock(prizeId: string): Promise<number> {
    const { data: prize } = await this.supabase.from('prizes').select('stock').eq('id', prizeId).maybeSingle();
    const current = Number((prize as any)?.stock ?? 0);
    if (current <= 0) return -1;
    const { data: updated } = await this.supabase
      .from('prizes')
      .update({ stock: current - 1, updated_at: new Date().toISOString() })
      .eq('id', prizeId)
      .eq('stock', current)
      .select('stock')
      .maybeSingle();
    return updated ? Number((updated as any).stock) : -1;
  }

  private async loadPrizes(prizeIds: string[]) {
    const ids = (prizeIds || []).filter(Boolean);
    if (!ids.length) return [] as any[];
    const { data, error } = await this.supabase.from('prizes').select('*').in('id', ids).eq('is_active', true);
    if (error) throw new Error(`查询奖品池失败: ${error.message}`);
    const map = new Map<string, any>((data || []).map((p: any) => [String(p.id), p]));
    // 保持配置顺序（商家在后台勾选的顺序即优先级）
    // 券类校验：消消乐券包（discount_coupons）按折扣核销，定额券（仅有 coupon_amount）发出去会是 0 折废券，
    // 因此这里直接跳过，避免玩家抽到无法使用的券。
    return (ids.map(id => map.get(String(id))).filter(Boolean) as any[]).filter((p: any) => {
      if (p.prize_type !== 'coupon') return true;
      const rate = Number(p.discount_rate) || 0;
      if (rate > 0 && rate < 10) return true;
      this.logger.warn(
        `奖品「${p.name}」是定额/未配置折扣的消费券，消消乐券包暂不支持，已从奖池跳过 prize=${p.id}`,
      );
      return false;
    });
  }

  /** 必得池：顺序取第一个有库存的奖品 */
  async pickGuaranteed(poolIds: string[]): Promise<any | null> {
    const prizes = await this.loadPrizes(poolIds);
    const tried = new Set<string>();
    for (const prize of prizes) {
      if ((Number(prize.stock) || 0) <= 0) continue;
      const newStock = await this.atomicDecrementStock(prize.id);
      if (newStock < 0) {
        tried.add(prize.id);
        continue;
      }
      return prize;
    }
    return null;
  }

  /** 盲盒池：按 probability（百分比数值）加权随机，最多重选 5 次 */
  async pickBlindbox(poolIds: string[], fallbackIds: string[]): Promise<{ prize: any | null; isFallback: boolean }> {
    const prizes = (await this.loadPrizes(poolIds)).filter(p => (Number(p.stock) || 0) > 0);
    const excluded = new Set<string>();
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidates = prizes.filter(p => !excluded.has(String(p.id)));
      if (!candidates.length) break;
      const total = candidates.reduce((s, p) => s + Math.max(0, Number(p.probability) || 0), 0);
      let picked: any = null;
      if (total <= 0) {
        picked = candidates[crypto.randomInt(0, candidates.length)];
      } else {
        let point = crypto.randomInt(0, Math.ceil(total * 10000)) / 10000;
        for (const p of candidates) {
          point -= Math.max(0, Number(p.probability) || 0);
          if (point <= 0) {
            picked = p;
            break;
          }
        }
        picked = picked || candidates[candidates.length - 1];
      }
      const newStock = await this.atomicDecrementStock(picked.id);
      if (newStock >= 0) return { prize: picked, isFallback: false };
      excluded.add(String(picked.id));
    }
    // 盲盒全空 → 强制回落必得池（保底不可关闭）
    const fallback = await this.pickGuaranteed(fallbackIds);
    return { prize: fallback, isFallback: true };
  }

  private async grantCoupon(userId: string, prize: any, ctx: GrantContext) {
    const rate = parseFloat(prize.discount_rate || '0');
    const title = rate > 0 ? `${rate}折优惠券` : prize.name || '优惠券';
    const code = `DSC${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const validityHours = Number(prize.validity_hours) > 0 ? Number(prize.validity_hours) : 720;
    const expireAt = new Date(Date.now() + validityHours * 3600 * 1000).toISOString();
    const { data, error } = await this.supabase
      .from('discount_coupons')
      .insert({
        code,
        user_id: userId,
        merchant_id: ctx.merchantId,
        package_id: null,
        title,
        discount_rate: prize.discount_rate || '0',
        discount_cap: String(parseFloat(prize.discount_cap || '0')),
        min_spend: String(parseFloat(prize.coupon_min_spend || '0')),
        status: 'unused',
        source: 'match_game',
        expire_at: expireAt,
      })
      .select('id, code')
      .maybeSingle();
    if (error) {
      this.logger.warn(`消消乐发券失败 user=${userId}: ${error.message}`);
      return null;
    }
    this.logger.log(`消消乐发券成功 user=${userId} rate=${rate} code=${code}`);
    return data as any;
  }

  /** 发奖：返回与组队抽奖一致的字段结构，前端可复用同一套结果展示 */
  async grant(
    userId: string,
    prize: any,
    ctx: GrantContext,
    options: { isFallback?: boolean } = {},
  ): Promise<GrantResult> {
    const merchant = await this.loadMerchantName(ctx.merchantId);
    const result: GrantResult = {
      is_winner: true,
      prize_id: prize?.id ?? null,
      prize_name: prize?.name || '奖品',
      prize_type: prize?.prize_type ?? null,
      redemption_code: '',
      refund_amount: 0,
      refund_status: null,
      discount_rate: 0,
      discount_cap: 0,
      coupon_amount: 0,
      coupon_min_spend: 0,
      product_name: prize?.product_name || prize?.name || '',
      image_url: prize?.image_url || null,
      coupon_id: null,
      is_fallback: !!options.isFallback,
    };
    if (!prize) return { ...result, is_winner: false };

    if (prize.prize_type === 'product') {
      result.redemption_code = `PRD-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      result.refund_status = 'pending';
    } else if (prize.prize_type === 'free_meal') {
      result.redemption_code = `BWC-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      result.refund_status = 'pending';
      result.prize_name = '霸王餐免单券';
    } else if (prize.prize_type === 'coupon') {
      const coupon = await this.grantCoupon(userId, prize, ctx);
      result.coupon_id = coupon?.id ?? null;
      result.discount_rate = parseFloat(prize.discount_rate || '0');
      result.discount_cap = parseFloat(prize.discount_cap || '0');
      result.coupon_min_spend = parseFloat(prize.coupon_min_spend || '0');
      result.prize_name = result.discount_rate > 0 ? `${result.discount_rate}折优惠券` : prize.name;
      if (!coupon) {
        // 券写入失败不算发奖成功，交给上层回滚（库存不退还，避免超发）
        result.is_winner = false;
      }
    }

    try {
      await this.notification.notify(userId, 'prize_won', {
        prize_name: result.prize_name,
        merchant_name: merchant,
        source: '消消乐',
      });
    } catch (e: any) {
      this.logger.warn(`消消乐中奖通知发送失败 user=${userId}: ${e?.message}`);
    }

    return result;
  }

  private async loadMerchantName(merchantId: number): Promise<string> {
    const { data } = await this.supabase.from('merchants').select('name').eq('id', merchantId).maybeSingle();
    return (data as any)?.name || '';
  }
}
