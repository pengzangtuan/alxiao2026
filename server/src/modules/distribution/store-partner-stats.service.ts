import { Injectable, Logger } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';

export interface PartnerStatRow {
  user_id: string;
  nick_name: string;
  avatar_url: string;
  joined_at: string | null;
  is_active: boolean;
  order_count: number;
  order_amount: number;
  commission_amount: number;
  /** 二级人数（该合伙人直接带来的下级） */
  level2_count: number;
  /** 二级带来的订单数与金额 */
  level2_order_count: number;
  level2_order_amount: number;
  /** 二级带来的佣金（他作为 L2 收益人拿到的那部分） */
  level2_commission_amount: number;
  /** 二级人头明细（他直接带来的成员各自的带货情况） */
  children: PartnerChildRow[];
}

export interface PartnerChildRow {
  user_id: string;
  nick_name: string;
  joined_at: string | null;
  order_count: number;
  order_amount: number;
  commission_amount: number;
}

export interface PartnerOverview {
  merchant_id: number;
  /** 统计日期（每日一次口径） */
  stat_date: string;
  /** 数据更新时间 */
  refreshed_at: string;
  /** 是否为当天缓存结果 */
  cached: boolean;
  totals: {
    partner_count: number;
    active_partner_count: number;
    level2_count: number;
    order_count: number;
    order_amount: number;
    commission_amount: number;
    today_order_count: number;
    today_order_amount: number;
    today_commission_amount: number;
    today_new_partner_count: number;
  };
  partners: PartnerStatRow[];
}

/**
 * 门店带货推广数据统计
 *
 * 口径（与佣金发放逻辑保持一致）：
 * - L1：订单购买者的门店直属邀请人（distribution_store_rewards.level = 1）
 * - L2：L1 的邀请人（level = 2），最多两层
 * - 推广销售额 = 产生佣金记录的订单实付金额合计（按 order_no 去重）
 * - 每人「二级」数据 = 该合伙人名下二级成员带来的订单与佣金
 *
 * 数据每日刷新一次：按「门店 + 统计日期」在内存缓存，跨天自动重算；
 * 需要看最新数据时可带 refresh=1 强制重算。
 */
@Injectable()
export class StorePartnerStatsService {
  private readonly logger = new Logger(StorePartnerStatsService.name);

  private readonly cache = new Map<string, PartnerOverview>();

  private toCents(amount: number): number {
    if (!Number.isFinite(amount)) return 0;
    return Math.round(Number(amount) * 100);
  }

  /**
   * 展示用账号名称：昵称 → 脱敏手机号 → 「用户 xxx」兜底，避免直接暴露 user_id / admin_ 内部标识
   */
  private buildDisplayName(nickName?: string | null, phone?: string | null, userId?: string | null): string {
    const nick = (nickName || '').trim();
    if (nick) return nick;
    const mask = (raw: string): string => {
      if (raw.length === 11) return `${raw.slice(0, 3)}****${raw.slice(-4)}`;
      if (raw.length >= 7) return `${raw.slice(0, 3)}****${raw.slice(-3)}`;
      return raw ? `${raw.slice(0, 2)}****` : '';
    };
    const phoneDigits = (phone || '').replace(/\D/g, '');
    if (phoneDigits.length >= 7) return mask(phoneDigits);
    const idPhone = (userId || '').match(/(1\d{10})/);
    if (idPhone) return mask(idPhone[1]);
    const tail = (userId || '').split('_').filter(Boolean).pop() || '';
    return tail ? `用户 ${tail.slice(-6)}` : '未命名账号';
  }

  private toYuan(cents: number): number {
    return Math.round(cents) / 100;
  }

  private statDateKey(): string {
    // 使用北京时间，避免 UTC 跨天错位
    const now = new Date();
    const beijing = new Date(now.getTime() + 8 * 3600 * 1000);
    return beijing.toISOString().slice(0, 10);
  }

  private todayStartIso(): string {
    const now = new Date();
    const beijing = new Date(now.getTime() + 8 * 3600 * 1000);
    const start = new Date(`${beijing.toISOString().slice(0, 10)}T00:00:00+08:00`);
    return start.toISOString();
  }

  /** 批量取订单实付金额：order_no → 元 */
  private async loadOrderAmounts(orderNos: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (orderNos.length === 0) return result;
    const supabase = getSupabaseClient();
    const chunkSize = 100;
    for (let i = 0; i < orderNos.length; i += chunkSize) {
      const chunk = orderNos.slice(i, i + chunkSize);
      const { data, error } = await supabase.from('orders').select('order_no, pay_amount').in('order_no', chunk);
      if (error) {
        this.logger.warn(`[partner-stats] 订单金额查询失败: ${error.message}`);
        continue;
      }
      for (const row of (data || []) as Array<{ order_no: string; pay_amount: unknown }>) {
        if (!row.order_no) continue;
        result.set(row.order_no, Number(row.pay_amount) || 0);
      }
    }
    return result;
  }

  async getMerchantOverview(merchantId: number, forceRefresh = false): Promise<PartnerOverview> {
    const statDate = this.statDateKey();
    const cacheKey = `${merchantId}:${statDate}`;
    const cached = this.cache.get(cacheKey);
    if (cached && !forceRefresh) {
      return { ...cached, cached: true };
    }

    const supabase = getSupabaseClient();
    const todayStart = this.todayStartIso();

    const [membersRes, rewardsRes] = await Promise.all([
      supabase
        .from('distribution_store_members')
        .select('user_id, inviter_id, status, joined_at')
        .eq('merchant_id', merchantId),
      supabase
        .from('distribution_store_rewards')
        .select('user_id, order_no, level, amount, status, created_at')
        .eq('merchant_id', merchantId),
    ]);

    const members = (membersRes.data || []) as Array<{
      user_id: string;
      inviter_id: string | null;
      status: string | null;
      joined_at: string | null;
    }>;
    const rewards = (rewardsRes.data || []) as Array<{
      user_id: string;
      order_no: string | null;
      level: number | null;
      amount: unknown;
      status: string | null;
      created_at: string | null;
    }>;

    const orderNos = Array.from(new Set(rewards.map((r) => r.order_no).filter((v): v is string => !!v)));
    const orderAmountMap = await this.loadOrderAmounts(orderNos);

    type Agg = {
      l1Orders: Set<string>;
      l1Cents: number;
      l2Orders: Set<string>;
      l2Cents: number;
      commissionCents: number;
      todayOrders: Set<string>;
      todayCents: number;
      todayCommissionCents: number;
    };
    const emptyAgg = (): Agg => ({
      l1Orders: new Set<string>(),
      l1Cents: 0,
      l2Orders: new Set<string>(),
      l2Cents: 0,
      commissionCents: 0,
      todayOrders: new Set<string>(),
      todayCents: 0,
      todayCommissionCents: 0,
    });

    const aggMap = new Map<string, Agg>();
    const getAgg = (userId: string): Agg => {
      let agg = aggMap.get(userId);
      if (!agg) {
        agg = emptyAgg();
        aggMap.set(userId, agg);
      }
      return agg;
    };

    // 全局汇总
    const allOrders = new Set<string>();
    const todayOrders = new Set<string>();
    let commissionCents = 0;
    let todayCommissionCents = 0;

    for (const reward of rewards) {
      const orderNo = reward.order_no || '';
      const userCents = this.toCents(Number(reward.amount) || 0);
      const orderYuan = orderNo ? orderAmountMap.get(orderNo) || 0 : 0;
      const orderCents = this.toCents(orderYuan);
      const isToday = !!reward.created_at && reward.created_at >= todayStart;

      commissionCents += userCents;
      if (isToday) todayCommissionCents += userCents;

      if (!reward.user_id) continue;
      const agg = getAgg(reward.user_id);
      agg.commissionCents += userCents;
      if (isToday) agg.todayCommissionCents += userCents;

      if (!orderNo) continue;
      allOrders.add(orderNo);
      if (isToday) todayOrders.add(orderNo);

      if (Number(reward.level) === 2) {
        if (!agg.l2Orders.has(orderNo)) {
          agg.l2Orders.add(orderNo);
          agg.l2Cents += orderCents;
        }
      } else {
        if (!agg.l1Orders.has(orderNo)) {
          agg.l1Orders.add(orderNo);
          agg.l1Cents += orderCents;
        }
      }
      if (!agg.todayOrders.has(orderNo)) {
        agg.todayOrders.add(orderNo);
        agg.todayCents += orderCents;
      }
    }

    // 二级人头：谁邀请了谁
    const childrenMap = new Map<string, string[]>();
    for (const member of members) {
      if (!member.inviter_id || !member.user_id) continue;
      const list = childrenMap.get(member.inviter_id) || [];
      list.push(member.user_id);
      childrenMap.set(member.inviter_id, list);
    }

    // 二级人数：谁邀请了多少人
    const childCount = new Map<string, number>();
    let todayNewPartners = 0;
    for (const member of members) {
      if (member.inviter_id) {
        childCount.set(member.inviter_id, (childCount.get(member.inviter_id) || 0) + 1);
      }
      if (member.joined_at && member.joined_at >= todayStart) todayNewPartners += 1;
    }

    const userIds = Array.from(new Set([...members.map((m) => m.user_id), ...Array.from(aggMap.keys())])).filter(Boolean);
    const profileMap = new Map<string, { nick_name: string; avatar_url: string; phone: string }>();
    if (userIds.length > 0) {
      const chunkSize = 100;
      for (let i = 0; i < userIds.length; i += chunkSize) {
        const chunk = userIds.slice(i, i + chunkSize);
        const { data } = await supabase.from('users').select('id, nick_name, avatar_url, phone').in('id', chunk);
        for (const row of (data || []) as Array<{
          id: string;
          nick_name: string | null;
          avatar_url: string | null;
          phone: string | null;
        }>) {
          profileMap.set(row.id, {
            nick_name: row.nick_name || '',
            avatar_url: row.avatar_url || '',
            phone: row.phone || '',
          });
        }
      }
    }

    const joinedMap = new Map<string, string | null>();
    const statusMap = new Map<string, boolean>();
    for (const member of members) {
      joinedMap.set(member.user_id, member.joined_at);
      const status = (member.status || '').toLowerCase();
      statusMap.set(member.user_id, status === '' || status === 'active' || status === 'bound' || status === 'normal');
    }

    const partners: PartnerStatRow[] = userIds
      .map((userId) => {
        const agg = aggMap.get(userId) || emptyAgg();
        const profile = profileMap.get(userId);
        const l1Count = agg.l1Orders.size;
        const l2Count = agg.l2Orders.size;
        return {
          user_id: userId,
          nick_name: this.buildDisplayName(profile?.nick_name, profile?.phone, userId),
          avatar_url: profile?.avatar_url || '',
          joined_at: joinedMap.get(userId) || null,
          is_active: statusMap.get(userId) ?? true,
          order_count: l1Count,
          order_amount: this.toYuan(agg.l1Cents),
          commission_amount: this.toYuan(agg.commissionCents),
          level2_count: childCount.get(userId) || 0,
          level2_order_count: l2Count,
          level2_order_amount: this.toYuan(agg.l2Cents),
          level2_commission_amount: 0,
          children: (childrenMap.get(userId) || []).map((childId) => {
            const childAgg = aggMap.get(childId) || emptyAgg();
            const childProfile = profileMap.get(childId);
            return {
              user_id: childId,
              nick_name: this.buildDisplayName(childProfile?.nick_name, childProfile?.phone, childId),
              joined_at: joinedMap.get(childId) || null,
              order_count: childAgg.l1Orders.size,
              order_amount: this.toYuan(childAgg.l1Cents),
              commission_amount: this.toYuan(childAgg.commissionCents),
            };
          }),
        } satisfies PartnerStatRow;
      })
      .sort((a, b) => b.order_amount - a.order_amount || b.level2_count - a.level2_count);

    // 二级带来的佣金：level=2 那部分金额合计（按收益人）
    const l2CommissionMap = new Map<string, number>();
    for (const reward of rewards) {
      if (Number(reward.level) !== 2 || !reward.user_id) continue;
      l2CommissionMap.set(reward.user_id, (l2CommissionMap.get(reward.user_id) || 0) + this.toCents(Number(reward.amount) || 0));
    }
    for (const partner of partners) {
      partner.level2_commission_amount = this.toYuan(l2CommissionMap.get(partner.user_id) || 0);
    }

    let orderAmountCents = 0;
    for (const orderNo of allOrders) orderAmountCents += this.toCents(orderAmountMap.get(orderNo) || 0);
    let todayAmountCents = 0;
    for (const orderNo of todayOrders) todayAmountCents += this.toCents(orderAmountMap.get(orderNo) || 0);

    const overview: PartnerOverview = {
      merchant_id: merchantId,
      stat_date: statDate,
      refreshed_at: new Date().toISOString(),
      cached: false,
      totals: {
        partner_count: members.length,
        active_partner_count: Array.from(statusMap.values()).filter(Boolean).length,
        level2_count: members.filter((m) => !!m.inviter_id).length,
        order_count: allOrders.size,
        order_amount: this.toYuan(orderAmountCents),
        commission_amount: this.toYuan(commissionCents),
        today_order_count: todayOrders.size,
        today_order_amount: this.toYuan(todayAmountCents),
        today_commission_amount: this.toYuan(todayCommissionCents),
        today_new_partner_count: todayNewPartners,
      },
      partners,
    };

    this.cache.set(cacheKey, overview);
    // 只保留当天的缓存，避免内存膨胀
    for (const key of Array.from(this.cache.keys())) {
      if (!key.endsWith(statDate)) this.cache.delete(key);
    }

    this.logger.log(
      `[partner-stats] 门店 ${merchantId} ${statDate} 汇总完成：合伙人 ${members.length}、订单 ${allOrders.size}、销售额 ${overview.totals.order_amount}`,
    );

    return overview;
  }
}
