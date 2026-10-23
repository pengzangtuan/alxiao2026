import { Injectable, Logger } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { WechatPayService } from '../payment/wechat-pay.service';
import * as crypto from 'crypto';

/**
 * 奖品发放公共服务（组队抽奖 / 消消乐共用一份实现）
 *
 * 该服务是 team-lottery 中 pickPrizeByProbability / atomicDecrementStock /
 * grantPrize / grantDiscountCoupon 的抽取目标：两个玩法必须永久保持一致，
 * 因此只允许维护这一份代码，其它模块一律转调。
 */
export interface GrantContext {
  merchantId: number;
  /** 业务单据 ID（组队：group_id；消消乐：session_id），用于券流水与幂等排查 */
  bizId?: string;
  channel: 'team_lottery' | 'match_game';
  /** 仅组队抽奖使用：团长奖是否走“霸王餐全额退款”分支 */
  isLeader?: boolean;
}

export interface GrantResult {
  is_winner: boolean;
  prize_id: string;
  prize_name: string;
  prize_type: string;
  redemption_code: string;
  refund_amount: number;
  refund_status: string | null;
  discount_rate: number;
  discount_cap: number;
  discount_capped: boolean;
  coupon_amount: number;
  coupon_min_spend: number;
  product_name: string;
  image_url: string | null;
  refunded_at: string;
  [key: string]: any;
}

@Injectable()
export class PrizeGrantService {
  private readonly logger = new Logger(PrizeGrantService.name);

  private readonly client: any;

  constructor(private readonly wechatPay: WechatPayService) {
    this.client = getSupabaseClient();
  }

  private now() {
    return new Date().toISOString();
  }

  private addHours(hours: number) {
    return new Date(Date.now() + hours * 3600 * 1000).toISOString();
  }

  /** 乐观锁扣库存；返回扣减后的 stock，-1 表示被并发抢先或库存不足 */
  async decrementStock(prizeId: string): Promise<number> {
    const { data: prize } = await this.client
      .from('prizes')
      .select('stock')
      .eq('id', prizeId)
      .single();
    const current = Number((prize as any)?.stock ?? 0);
    if (current <= 0) return -1;
    const { data: updated } = await this.client
      .from('prizes')
      .update({ stock: current - 1, updated_at: this.now() })
      .eq('id', prizeId)
      .eq('stock', current)
      .select('stock')
      .single();
    return updated ? Number((updated as any).stock) : -1;
  }

  /** 归一化权重 + CSPRNG 抽取（禁止 Math.random，防止概率被预测） */
  async pickByProbability(prizeIds: string[]): Promise<any | null> {
    if (!prizeIds?.length) return null;
    const { data: prizes, error } = await this.client
      .from('prizes')
      .select('*')
      .in('id', prizeIds)
      .eq('is_active', true);
    if (error) throw new Error(`查询奖品池失败: ${error.message}`);
    const pool = (prizes || []).filter((p: any) => Number(p.stock || 0) > 0);
    if (pool.length === 0) return null;
    const weights = pool.map((p: any) => Math.max(0, Number(p.probability || 0)));
    const total = weights.reduce((a: number, b: number) => a + b, 0);
    if (total <= 0) return pool[crypto.randomInt(0, pool.length)];
    const r0 = crypto.randomBytes(4).readUInt32BE(0) / 0x100000000;
    let r = r0 * total;
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) return pool[i] as any;
    }
    return pool[pool.length - 1];
  }

  /** 发门店券到个人中心（无订单场景：消消乐、组队免费入队成员） */
  async grantDiscountCoupon(
    userId: string,
    prize: any,
    ctx: GrantContext,
  ): Promise<{ couponId: string | null; code: string | null }> {
    if (!ctx?.merchantId) return { couponId: null, code: null };
    try {
      const rate = parseFloat(prize.discount_rate || '0');
      const title = rate > 0 ? `${rate}折优惠券` : prize.name || '优惠券';
      const code = `DSC${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const validityHours = Number(prize.validity_hours) > 0 ? Number(prize.validity_hours) : 720;
      const expireAt = this.addHours(validityHours);
      const { data, error } = await this.client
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
          source: ctx.channel === 'match_game' ? 'match_game' : 'team_lottery',
          group_id: ctx.bizId || null,
          expire_at: expireAt,
        })
        .select('id')
        .maybeSingle();
      if (error) {
        this.logger.warn(`优惠券发放失败 channel=${ctx.channel} user=${userId}: ${error.message}`);
        return { couponId: null, code: null };
      }
      this.logger.log(`优惠券已发放 channel=${ctx.channel} user=${userId} rate=${rate} code=${code}`);
      return { couponId: (data as any)?.id || null, code };
    } catch (e: any) {
      this.logger.warn(`优惠券发放异常 channel=${ctx.channel} user=${userId}: ${e?.message}`);
      return { couponId: null, code: null };
    }
  }

  /** 原路退款（组队抽奖中奖返现使用） */
  async autoRefund(orderId: string, refundAmountYuan: number, reason: string) {
    if (!(await this.wechatPay.isEnabled())) {
      throw new Error('微信支付未配置，无法原路退款');
    }
    const { data: payment, error: payQueryError } = await this.client
      .from('payments')
      .select('*')
      .eq('order_id', orderId)
      .in('status', ['paid', 'partial_refunded'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (payQueryError) throw new Error(`查询支付单失败: ${payQueryError.message}`);
    if (!payment) throw new Error('未找到已支付记录，无法原路退款');
    const paidFen = Math.round(Number(payment.pay_amount || payment.amount || 0) * 100);
    const alreadyRefundedFen = Math.round(Number(payment.refund_amount || 0) * 100);
    const availableFen = Math.max(0, paidFen - alreadyRefundedFen);
    const refundFen = Math.min(Math.round(refundAmountYuan * 100), availableFen);
    if (paidFen <= 0) throw new Error('支付金额异常，无法原路退款');
    if (refundFen <= 0) throw new Error('支付单已无可退金额，无法原路退款');
    if (payment.channel === 'mock' || String(payment.transaction_id || payment.prepay_id || '').startsWith('mock_')) {
      const { error: mockErr } = await this.client
        .from('payments')
        .update({
          refund_amount: (Math.round((alreadyRefundedFen + refundFen) / 100 * 100) / 100).toFixed(2),
          refunded_at: this.now(),
          updated_at: this.now(),
        })
        .eq('id', payment.id);
      if (mockErr) throw new Error(`Mock 中奖退款存档失败: ${mockErr.message}`);
      this.logger.log(`Mock 通道中奖退款 ¥${(refundFen / 100).toFixed(2)} order=${orderId}`);
      return;
    }
    const outRefundNo = `TML${payment.id.replace(/-/g, '')}${Date.now().toString(36)}`.slice(0, 64);
    if (!payment.transaction_id && !payment.out_trade_no) {
      throw new Error('支付单缺失微信交易号，无法原路退款');
    }
    const result = await this.wechatPay.createRefund({
      transactionId: payment.transaction_id || undefined,
      outTradeNo: payment.transaction_id ? undefined : payment.out_trade_no,
      outRefundNo,
      totalFen: paidFen,
      refundFen,
      reason,
    });
    const prevRefunded = parseFloat(payment.refund_amount || '0') || 0;
    await this.client
      .from('payments')
      .update({
        refund_amount: (Math.round((prevRefunded + refundFen / 100) * 100) / 100).toFixed(2),
        refunded_at: this.now(),
        updated_at: this.now(),
      })
      .eq('id', payment.id);
    this.logger.log(
      `中奖退款已受理：order=${orderId} refund=¥${(refundFen / 100).toFixed(2)} reason=${reason} channel=${result?.refund_id || ''}`,
    );
  }

  /**
   * 奖品发放（三种类型分支与组队抽奖完全一致）
   * - coupon：有订单走原路退款；无订单发门店券到个人中心
   * - free_meal：团长/有订单场景全额退款；无订单（消消乐）生成 BWC- 到店核销码
   * - product：生成 PRD- 核销码
   */
  async grant(params: {
    userId: string;
    prize: any;
    order?: any | null;
    ctx: GrantContext;
  }): Promise<GrantResult | null> {
    const { userId, prize, order: memberOrder, ctx } = params;
    if (!prize) return null;
    const orderTotal =
      Math.round(
        parseFloat(memberOrder?.price || '0') * (Number(memberOrder?.quantity) || 1) * 100,
      ) / 100;
    let redemptionCode = '';
    let refundAmount = 0;
    let refundStatus = 'pending';
    let discountCapped = false;
    let couponAmount = 0;
    let couponMinSpend = 0;
    const displayName =
      prize.prize_type === 'coupon'
        ? (() => {
            const rate = parseFloat(prize.discount_rate || '0');
            const cap = parseFloat(prize.discount_cap || '0');
            const raw = Math.round(((orderTotal * (10 - rate)) / 10) * 100) / 100;
            discountCapped = cap > 0 && raw > cap;
            refundAmount = discountCapped ? cap : raw;
            couponAmount = refundAmount;
            couponMinSpend = parseFloat(prize.coupon_min_spend || '0');
            refundStatus = 'pending';
            if (!memberOrder?.id) {
              refundAmount = 0;
              couponAmount = 0;
              return prize.discount_rate ? `${prize.discount_rate}折优惠券` : prize.name || '优惠券';
            }
            return `${refundAmount}元返现`;
          })()
        : prize.prize_type === 'free_meal'
          ? '霸王餐免单券'
          : prize.name;

    // 无订单的优惠券 → 发门店券到个人中心
    let couponId: string | null = null;
    if (prize.prize_type === 'coupon' && !memberOrder?.id) {
      const granted = await this.grantDiscountCoupon(userId, prize, ctx);
      couponId = granted.couponId;
    }

    if (prize.prize_type === 'free_meal') {
      if (ctx.isLeader) {
        refundAmount = orderTotal;
        refundStatus = 'pending';
      } else {
        refundAmount = 0;
        redemptionCode = `BWC-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        refundStatus = 'pending';
      }
    } else if (prize.prize_type === 'product') {
      redemptionCode = `PRD-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      refundStatus = 'pending';
    }

    const result: GrantResult = {
      is_winner: true,
      prize_id: prize.id,
      prize_name: displayName,
      prize_type: prize.prize_type,
      redemption_code: redemptionCode,
      refund_amount: refundAmount,
      refund_status: refundStatus,
      discount_rate: prize.prize_type === 'coupon' ? parseFloat(prize.discount_rate || '0') : 0,
      discount_cap: prize.prize_type === 'coupon' ? parseFloat(prize.discount_cap || '0') : 0,
      discount_capped: discountCapped,
      coupon_amount: couponAmount,
      coupon_min_spend: couponMinSpend,
      product_name: prize.product_name || prize.name,
      image_url: prize.image_url || null,
      refunded_at: '',
      coupon_id: couponId,
    };

    if (
      (prize.prize_type === 'coupon' || (prize.prize_type === 'free_meal' && ctx.isLeader)) &&
      refundAmount > 0 &&
      memberOrder?.id
    ) {
      const reason =
        prize.prize_type === 'coupon'
          ? `优惠券中奖返现（${prize.discount_rate}折）`
          : '霸王餐中奖全额退款';
      try {
        await this.autoRefund(memberOrder.id, refundAmount, reason);
        result.refund_status = 'pending';
      } catch (e: any) {
        result.refund_status = 'refund_failed';
        this.logger.error(
          `中奖自动返现失败（需人工介入补退） channel=${ctx.channel} order=${memberOrder.id} refund=¥${refundAmount}: ${e?.message}`,
        );
      }
    }

    return result;
  }
}
