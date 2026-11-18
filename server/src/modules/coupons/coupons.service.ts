import { Injectable, BadRequestException } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';

export interface DiscountCoupon {
  id: string;
  code: string;
  user_id: string;
  merchant_id: number;
  package_id: string | null;
  title: string;
  /** 现金券立减面额（元），0 表示非现金券 */
  amount: string;
  discount_rate: string;
  discount_cap: string;
  min_spend: string;
  status: string;
  source: string;
  group_id: string | null;
  used_order_id: string | null;
  locked_at: string | null;
  used_at: string | null;
  expire_at: string | null;
  created_at: string;
  merchant_name?: string | null;
}

@Injectable()
export class CouponsService {
  private client = getSupabaseClient();

  /** 查询我的优惠券列表（含门店名，自动识别过期） */
  async getMyCoupons(userId: string): Promise<DiscountCoupon[]> {
    if (!userId) throw new BadRequestException('缺少 user_id');
    const { data, error } = await this.client
      .from('discount_coupons')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new Error(`查询优惠券失败: ${error.message}`);
    const coupons = (data || []) as any[];
    if (coupons.length === 0) return [];

    // 自愈：锁定中的券若所属订单已关闭/取消/已超时未支付 → 立刻退回券池，避免长期卡「使用中」
    await this.releaseOrphanLocks(coupons);

    // 补齐门店名
    const merchantIds = [...new Set(coupons.map((c) => Number(c.merchant_id)).filter(Boolean))];
    let nameMap: Record<number, string> = {};
    if (merchantIds.length > 0) {
      const { data: merchants } = await this.client
        .from('merchants')
        .select('id, name')
        .in('id', merchantIds);
      nameMap = Object.fromEntries((merchants || []).map((m: any) => [Number(m.id), m.name]));
    }

    return coupons.map((c: any) => {
      const expired =
        c.status === 'unused' && c.expire_at && new Date(c.expire_at) < new Date();
      return {
        ...c,
        merchant_name: nameMap[Number(c.merchant_id)] || null,
        status: expired ? 'expired' : c.status,
      };
    });
  }

  /**
   * 券是否被「仍在待支付有效期内的订单」占用
   * 只有 created/pending 且未过 pay_expire_at 的订单才算真实占用，其余（closed/cancelled/已超时）一律视为需释放
   */
  private async isOrderStillPayable(orderId?: string | null): Promise<boolean> {
    if (!orderId) return false;
    const { data } = await this.client
      .from('orders')
      .select('id, status, pay_expire_at')
      .eq('id', orderId)
      .maybeSingle();
    if (!data) return false;
    const status = String((data as any).status || '');
    if (status !== 'created' && status !== 'pending') return false;
    const expireAt = (data as any).pay_expire_at;
    if (expireAt && new Date(expireAt).getTime() < Date.now()) return false;
    return true;
  }

  /**
   * 自愈回收：把「锁在已失效订单上」的券退回 unused（原地修改传入数组，供调用方直接返回）
   * 触发场景：订单超时关闭/取消/被退款后，券应自动回到券池供下次下单使用
   */
  private async releaseOrphanLocks(coupons: any[]): Promise<number> {
    const locked = coupons.filter((c) => c.status === 'locked');
    if (locked.length === 0) return 0;
    const orderIds = [...new Set(locked.map((c) => c.used_order_id).filter(Boolean))] as string[];
    const validOrderIds = new Set<string>();
    if (orderIds.length > 0) {
      const { data: orders } = await this.client
        .from('orders')
        .select('id, status, pay_expire_at')
        .in('id', orderIds);
      const now = Date.now();
      (orders || []).forEach((o: any) => {
        const status = String(o.status || '');
        if (status !== 'created' && status !== 'pending') return;
        if (o.pay_expire_at && new Date(o.pay_expire_at).getTime() < now) return;
        validOrderIds.add(o.id);
      });
    }
    const releaseIds = locked
      .filter((c) => !c.used_order_id || !validOrderIds.has(c.used_order_id))
      .map((c) => c.id);
    if (releaseIds.length === 0) return 0;

    await this.client
      .from('discount_coupons')
      .update({ status: 'unused', used_order_id: null, locked_at: null })
      .in('id', releaseIds);

    const releaseSet = new Set(releaseIds);
    coupons.forEach((c) => {
      if (releaseSet.has(c.id)) {
        c.status = 'unused';
        c.used_order_id = null;
        c.locked_at = null;
      }
    });
    return releaseIds.length;
  }

  /**
   * 定时兜底：扫全量锁定券，回收锁在已失效订单上的券
   * 不依赖用户打开券列表，保证「未支付超时 → 券自动回流」
   */
  async releaseStaleLocks(limit = 200): Promise<{ scanned: number; released: number }> {
    const { data, error } = await this.client
      .from('discount_coupons')
      .select('*')
      .eq('status', 'locked')
      .order('locked_at', { ascending: true })
      .limit(limit);
    if (error) {
      throw new Error(`查询锁定优惠券失败: ${error.message}`);
    }
    const coupons = (data || []) as any[];
    if (coupons.length === 0) return { scanned: 0, released: 0 };
    const released = await this.releaseOrphanLocks(coupons);
    return { scanned: coupons.length, released };
  }

  /**
   * 预下单随附：本单可用的组队优惠券清单
   * 目的：前端不再需要单独请求 /api/coupons/:userId 才能拿到券，
   * 避免小程序端该请求挂住时「优惠券一直在加载中」。
   */
  async listCouponsForOrder(
    userId: string,
    merchantId: number,
    orderAmount: number,
    orderId?: string,
    packageId?: string,
  ): Promise<
    Array<{
      code: string;
      title: string;
      merchant_id: number;
      amount: number;
      discount_rate: number;
      discount_cap: number;
      min_spend: number;
      min_spend_gap: number;
      usable: boolean;
      expire_at: string | null;
    }>
  > {
    if (!userId || !Number(merchantId)) return [];
    const coupons = await this.getMyCoupons(userId);
    return coupons
      .filter((c) => {
        const availableStatus =
          c.status === 'unused' ||
          (c.status === 'locked' && (!c.used_order_id || c.used_order_id === orderId));
        if (!availableStatus || Number(c.merchant_id) !== Number(merchantId)) return false;
        // 指定商品券：只在该商品下单时可用
        if (c.package_id) return !!packageId && c.package_id === packageId;
        return true;
      })
      .map((c) => {
        const minSpend = Number(c.min_spend || 0);
        return {
          code: c.code,
          title: c.title,
          merchant_id: Number(c.merchant_id),
          amount: Number(c.amount || 0),
          discount_rate: Number(c.discount_rate || 0),
          discount_cap: Number(c.discount_cap || 0),
          min_spend: minSpend,
          min_spend_gap: Math.max(Number((minSpend - Number(orderAmount || 0)).toFixed(2)), 0),
          usable: minSpend <= Number(orderAmount || 0),
          expire_at: c.expire_at,
        };
      })
      .sort((a, b) => (a.usable === b.usable ? a.min_spend - b.min_spend : a.usable ? -1 : 1));
  }

  /** 预下单前置校验（不锁券）：校验券归属/门店/状态/有效期/门槛，返回券信息 */
  async getCouponForPrepay(
    code: string,
    userId: string,
    merchantId: number,
    orderAmount: number,
    orderId?: string,
    packageId?: string,
  ): Promise<DiscountCoupon> {
    const { data: c } = await this.client
      .from('discount_coupons')
      .select('*')
      .eq('code', code)
      .maybeSingle();
    if (!c) throw new BadRequestException('优惠券不存在');
    if (c.user_id !== userId) throw new BadRequestException('无权使用该优惠券');
    if (Number(c.merchant_id) !== Number(merchantId)) {
      throw new BadRequestException('该优惠券仅限指定门店使用');
    }
    // 指定商品折扣券：只允许在对应商品下单时使用
    if (c.package_id && (!packageId || c.package_id !== packageId)) {
      throw new BadRequestException('该优惠券仅限指定商品使用');
    }
    if (c.status === 'locked') {
      // 本单已锁定的券：幂等复用
      if (orderId && c.used_order_id === orderId) return c as DiscountCoupon;
      // 锁在别的订单上：若那笔订单已关闭/超时未支付 → 释放后继续使用；仍在待支付 → 拦截
      const occupied = await this.isOrderStillPayable(c.used_order_id);
      if (occupied) {
        throw new BadRequestException('该优惠券正在另一笔待支付订单中使用，请先取消那笔订单');
      }
      await this.client
        .from('discount_coupons')
        .update({ status: 'unused', used_order_id: null, locked_at: null })
        .eq('id', c.id)
        .eq('status', 'locked');
      c.status = 'unused';
      c.used_order_id = null;
      c.locked_at = null;
    }
    if (c.status !== 'unused') throw new BadRequestException('该优惠券已被使用');
    if (c.expire_at && new Date(c.expire_at) < new Date()) {
      await this.client
        .from('discount_coupons')
        .update({ status: 'expired' })
        .eq('id', c.id);
      throw new BadRequestException('该优惠券已过期');
    }
    if (Number(c.min_spend) > orderAmount) {
      throw new BadRequestException(`该券满 ${Number(c.min_spend)} 元可用，当前订单未达门槛`);
    }
    return c as DiscountCoupon;
  }

  /** 计算优惠券抵扣金额：现金券按面额立减；折扣券按 原价 × (10 - 折扣率) / 10，受封顶金额与实付下限约束 */
  calculateDiscount(coupon: DiscountCoupon, orderAmount: number): number {
    const amount = parseFloat(coupon.amount || '0');
    if (amount > 0) {
      // 现金券：直接立减，最多减到 0.01 元
      return Math.round(Math.min(amount, Math.max(orderAmount - 0.01, 0)) * 100) / 100;
    }
    const rate = parseFloat(coupon.discount_rate || '0');
    const cap = parseFloat(coupon.discount_cap || '0');
    let discount = Math.round((orderAmount * (10 - rate) / 10) * 100) / 100;
    if (cap > 0 && discount > cap) discount = Math.round(cap * 100) / 100;
    discount = Math.min(discount, Math.max(orderAmount - 0.01, 0));
    return Math.round(discount * 100) / 100;
  }

  /** 换券/取消选券时同步锁券：先解锁本订单旧券，再锁定当前选中券（幂等） */
  async syncCouponLock(code: string | null, orderId: string, userId: string) {
    await this.client
      .from('discount_coupons')
      .update({ status: 'unused', used_order_id: null, locked_at: null })
      .eq('used_order_id', orderId)
      .eq('status', 'locked')
      .neq('code', code || '');
    if (!code) return;
    const { data: c } = await this.client
      .from('discount_coupons')
      .select('*')
      .eq('code', code)
      .maybeSingle();
    if (!c || c.user_id !== userId) return;
    if (c.status === 'locked' && c.used_order_id === orderId) return;
    if (c.status !== 'unused') return;
    await this.client
      .from('discount_coupons')
      .update({ status: 'locked', used_order_id: orderId, locked_at: new Date().toISOString() })
      .eq('id', c.id)
      .eq('status', 'unused');
  }

  /** 支付成功核销：locked → used */
  async redeemCoupon(code: string, orderId: string) {
    const now = new Date().toISOString();
    const { data } = await this.client
      .from('discount_coupons')
      .update({ status: 'used', used_at: now, used_order_id: orderId })
      .eq('code', code)
      .eq('status', 'locked')
      .select('id');
    await this.syncTeamVoucherStatus(
      (data || []).map((c: { id: string }) => c.id),
      'used',
      now,
    );
  }

  /** 订单超时/取消时解锁其锁定的优惠券 */
  async unlockCouponsByOrder(orderId: string) {
    const { data } = await this.client
      .from('discount_coupons')
      .update({ status: 'unused', used_order_id: null, locked_at: null })
      .eq('used_order_id', orderId)
      .eq('status', 'locked')
      .select('id');
    await this.syncTeamVoucherStatus(
      (data || []).map((c: { id: string }) => c.id),
      'unused',
      null,
    );
  }

  /**
   * 组队摇券的奖品同时写入了 discount_coupons（用于下单抵扣）和 team_coupon_vouchers（中奖凭证）。
   * 券被使用/退回时必须同步回写凭证，否则「我的优惠券」里已用掉的券仍显示可使用。
   */
  private async syncTeamVoucherStatus(
    couponIds: string[],
    status: 'used' | 'unused',
    usedAt: string | null,
  ) {
    const voucherIds = couponIds
      .filter((id) => typeof id === 'string' && id.startsWith('tc_'))
      .map((id) => id.slice(3));
    if (voucherIds.length === 0) return;
    await this.client
      .from('team_coupon_vouchers')
      .update({ status, used_at: usedAt })
      .in('id', voucherIds);
  }
}