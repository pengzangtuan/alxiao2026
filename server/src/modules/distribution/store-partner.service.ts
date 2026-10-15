import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';

/**
 * 门店带货合伙人（用户端）
 *
 * 设计约束（对齐目标说明文档）：
 * - 关系按门店独立：唯一约束为 (user_id, merchant_id)，同一用户可绑定多家门店且互不影响
 * - 关系链最多两层：门店 → L1（直接分享人）→ L2，L2 再向下不进入本店奖励关系
 * - 金额一律以「分」为最小单位的整数参与计算，落库前转元，禁止浮点数做账
 * - 绑定后同一门店不重复改绑（归因保护）
 * - 历史佣金（旧 distribution_members / distribution_commissions）只读保留
 */
@Injectable()
export class StorePartnerService {
  private readonly logger = new Logger(StorePartnerService.name);

  /** 金额转换：元 → 分（四舍五入到整数分） */
  private toCents(amount: number): number {
    if (!Number.isFinite(amount)) return 0;
    return Math.round(Number(amount) * 100);
  }

  /** 金额转换：分 → 元（两位小数） */
  private toYuan(cents: number): number {
    return Math.round(cents) / 100;
  }

  /** 按比例从分计算并取整（向下取整，避免超额分配） */
  private rateCents(baseCents: number, ratePercent: number): number {
    return Math.floor((baseCents * Math.round(ratePercent * 100)) / 10000);
  }

  /** 生成门店邀请码 */
  private async generateInviteCode(): Promise<string> {
    const supabase = getSupabaseClient();
    for (let i = 0; i < 8; i += 1) {
      const code = `S${Math.random().toString(36).slice(2, 8).toUpperCase()}${Date.now().toString(36).slice(-3).toUpperCase()}`;
      const { data } = await supabase.from('distribution_store_members').select('id').eq('invite_code', code).maybeSingle();
      if (!data) return code;
    }
    throw new BadRequestException('邀请码生成失败，请重试');
  }

  /** 读取门店带货配置（不存在返回默认关闭） */
  async getStoreConfig(merchantId: number | string) {
    const normalized = Number(merchantId);
    if (!Number.isInteger(normalized) || normalized <= 0) {
      return { merchant_id: null, enabled: false, level1_rate: 8, level2_rate: 2, min_withdraw_amount: 20, settlement_days: 7 };
    }
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('distribution_store_configs')
      .select('merchant_id, enabled, level1_rate, level2_rate, min_withdraw_amount, settlement_days')
      .eq('merchant_id', normalized)
      .maybeSingle();
    if (error) throw error;
    return {
      merchant_id: normalized,
      enabled: data?.enabled === true,
      level1_rate: Number(data?.level1_rate ?? 8),
      level2_rate: Number(data?.level2_rate ?? 2),
      min_withdraw_amount: Number(data?.min_withdraw_amount ?? 20),
      settlement_days: Number(data?.settlement_days ?? 7),
    };
  }

  /** 商家保存门店带货配置 */
  async updateStoreConfig(merchantId: number | string, body: Record<string, unknown>) {
    const normalized = Number(merchantId);
    if (!Number.isInteger(normalized) || normalized <= 0) throw new BadRequestException('门店 ID 无效');
    const current = await this.getStoreConfig(normalized);
    const l1 = Number(body.level1_rate ?? current.level1_rate);
    const l2 = Number(body.level2_rate ?? current.level2_rate);
    if (!Number.isFinite(l1) || !Number.isFinite(l2) || l1 < 0 || l2 < 0) {
      throw new BadRequestException('奖励比例不能为负数');
    }
    if (l1 + l2 > 50) throw new BadRequestException('两层奖励比例合计不能超过 50%');
    const minWithdraw = Number(body.min_withdraw_amount ?? current.min_withdraw_amount);
    const settlementDays = Number(body.settlement_days ?? current.settlement_days);
    const supabase = getSupabaseClient();
    const payload = {
      merchant_id: normalized,
      enabled: body.enabled === undefined ? current.enabled : body.enabled === true,
      level1_rate: l1,
      level2_rate: l2,
      min_withdraw_amount: Number.isFinite(minWithdraw) && minWithdraw >= 0 ? minWithdraw : 20,
      settlement_days: Number.isFinite(settlementDays) && settlementDays >= 0 ? Math.floor(settlementDays) : 7,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await supabase
      .from('distribution_store_configs')
      .upsert(payload, { onConflict: 'merchant_id' })
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  /**
   * 绑定门店（扫码 / 推广码效果一致）
   * 归因保护：同一门店已绑定则直接返回现有关系，不改绑
   */
  async bindStore(userId: string, merchantId: number | string, inviteCode?: string | null, inviterUserId?: string | null) {
    if (!userId) throw new BadRequestException('请先登录');
    const normalized = Number(merchantId);
    if (!Number.isInteger(normalized) || normalized <= 0) throw new BadRequestException('门店 ID 无效');
    if (inviterUserId && inviterUserId === userId) throw new BadRequestException('不能绑定自己');

    const config = await this.getStoreConfig(normalized);
    if (!config.enabled) throw new BadRequestException('该门店暂未开启带货合伙人');

    const supabase = getSupabaseClient();
    const { data: existing, error: existError } = await supabase
      .from('distribution_store_members')
      .select('id, user_id, merchant_id, inviter_id, invite_code, status, joined_at')
      .eq('user_id', userId)
      .eq('merchant_id', normalized)
      .maybeSingle();
    if (existError) throw existError;
    if (existing) return { ...existing, already_bound: true };

    // 解析推广码：定位邀请人（L1）及其门店归属，确保同店关系
    let resolvedInviterId: string | null = null;
    if (inviteCode) {
      const { data: inviterRow } = await supabase
        .from('distribution_store_members')
        .select('user_id, merchant_id, status')
        .eq('invite_code', inviteCode)
        .maybeSingle();
      if (inviterRow && inviterRow.merchant_id === normalized && inviterRow.status === 'active') {
        resolvedInviterId = inviterRow.user_id;
      }
    } else if (inviterUserId) {
      const { data: inviterRow } = await supabase
        .from('distribution_store_members')
        .select('user_id, merchant_id, status')
        .eq('user_id', inviterUserId)
        .eq('merchant_id', normalized)
        .maybeSingle();
      if (inviterRow && inviterRow.status === 'active') resolvedInviterId = inviterRow.user_id;
    }
    if (resolvedInviterId === userId) resolvedInviterId = null;

    const code = await this.generateInviteCode();
    const payload = {
      user_id: userId,
      merchant_id: normalized,
      inviter_id: resolvedInviterId,
      invite_code: code,
      status: 'active',
      joined_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const { data: created, error } = await supabase
      .from('distribution_store_members')
      .insert(payload)
      .select('id, user_id, merchant_id, inviter_id, invite_code, status, joined_at')
      .single();
    if (error) {
      // 并发唯一冲突 → 重查
      const { data: again } = await supabase
        .from('distribution_store_members')
        .select('id, user_id, merchant_id, inviter_id, invite_code, status, joined_at')
        .eq('user_id', userId)
        .eq('merchant_id', normalized)
        .maybeSingle();
      if (again) return { ...again, already_bound: true };
      throw error;
    }
    return { ...created, already_bound: false };
  }

  /** 我的已绑定门店列表 */
  async myStores(userId: string) {
    if (!userId) throw new BadRequestException('请先登录');
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('distribution_store_members')
      .select('id, merchant_id, invite_code, status, joined_at')
      .eq('user_id', userId)
      .order('joined_at', { ascending: false });
    if (error) throw error;
    const list = data || [];
    if (list.length === 0) return [];
    const merchantIds = Array.from(new Set(list.map((r) => Number(r.merchant_id)).filter((v) => Number.isInteger(v) && v > 0)));

    const [{ data: merchants }, { data: configs }] = await Promise.all([
      supabase.from('merchants').select('id, name, address, logo_url').in('id', merchantIds),
      supabase.from('distribution_store_configs').select('merchant_id, enabled, level1_rate, level2_rate').in('merchant_id', merchantIds),
    ]);
    const merchantMap = new Map((merchants || []).map((m: any) => [Number(m.id), m]));
    const configMap = new Map((configs || []).map((c: any) => [Number(c.merchant_id), c]));

    return list.map((row: any) => {
      const mid = Number(row.merchant_id);
      const merchant = merchantMap.get(mid);
      const config = configMap.get(mid);
      return {
        id: row.id,
        merchant_id: mid,
        merchant_name: merchant?.name || `门店 #${mid}`,
        merchant_address: merchant?.address || '',
        merchant_logo: merchant?.logo_url || '',
        invite_code: row.invite_code,
        status: row.status,
        joined_at: row.joined_at,
        enabled: config?.enabled === true,
        level1_rate: Number(config?.level1_rate ?? 0),
        level2_rate: Number(config?.level2_rate ?? 0),
      };
    });
  }

  /** 通过门店邀请码预览门店信息（加入前确认） */
  async previewByCode(inviteCode: string) {
    if (!inviteCode) throw new BadRequestException('邀请码不能为空');
    const supabase = getSupabaseClient();
    const { data: inviterRow, error } = await supabase
      .from('distribution_store_members')
      .select('merchant_id, user_id, status')
      .eq('invite_code', inviteCode)
      .maybeSingle();
    if (error) throw error;
    if (!inviterRow || inviterRow.status !== 'active') throw new BadRequestException('邀请码无效');
    const mid = Number(inviterRow.merchant_id);
    const { data: merchant } = await supabase.from('merchants').select('id, name, address, logo_url').eq('id', mid).maybeSingle();
    const config = await this.getStoreConfig(mid);
    return {
      merchant_id: mid,
      merchant_name: merchant?.name || `门店 #${mid}`,
      merchant_address: merchant?.address || '',
      merchant_logo: merchant?.logo_url || '',
      enabled: config.enabled,
      level1_rate: config.level1_rate,
      level2_rate: config.level2_rate,
    };
  }

  /**
   * 我的圈子：直接与二层关系概览
   * 关系链最多两层，第二层用户继续分享带来的用户不进入本店奖励关系
   */
  async myCircle(userId: string, merchantId: number | string) {
    if (!userId) throw new BadRequestException('请先登录');
    const mid = Number(merchantId);
    if (!Number.isInteger(mid) || mid <= 0) throw new BadRequestException('门店 ID 无效');
    const supabase = getSupabaseClient();

    const { data: mine } = await supabase
      .from('distribution_store_members')
      .select('id, invite_code')
      .eq('user_id', userId)
      .eq('merchant_id', mid)
      .maybeSingle();

    const { data: l1Rows, error: l1Error } = await supabase
      .from('distribution_store_members')
      .select('user_id')
      .eq('merchant_id', mid)
      .eq('inviter_id', userId)
      .eq('status', 'active');
    if (l1Error) throw l1Error;

    const l1Ids = (l1Rows || []).map((r: any) => r.user_id);
    let l2Count = 0;
    if (l1Ids.length > 0) {
      const { count } = await supabase
        .from('distribution_store_members')
        .select('id', { count: 'exact', head: true })
        .eq('merchant_id', mid)
        .in('inviter_id', l1Ids)
        .eq('status', 'active');
      l2Count = count || 0;
    }

    const config = await this.getStoreConfig(mid);
    const { data: merchant } = await supabase.from('merchants').select('id, name').eq('id', mid).maybeSingle();

    return {
      merchant_id: mid,
      merchant_name: merchant?.name || `门店 #${mid}`,
      enabled: config.enabled,
      invite_code: mine?.invite_code || '',
      level1_count: l1Ids.length,
      level2_count: l2Count,
      max_depth: 2,
      level1_rate: config.level1_rate,
      level2_rate: config.level2_rate,
    };
  }

  /** 分享卡信息：门店名称、地址、活动标题、分享文案、邀请码 */
  async shareCard(userId: string, merchantId: number | string) {
    const mid = Number(merchantId);
    if (!Number.isInteger(mid) || mid <= 0) throw new BadRequestException('门店 ID 无效');
    const supabase = getSupabaseClient();
    const { data: mine } = await supabase
      .from('distribution_store_members')
      .select('invite_code, status')
      .eq('user_id', userId)
      .eq('merchant_id', mid)
      .maybeSingle();
    const { data: merchant } = await supabase.from('merchants').select('id, name, address, logo_url').eq('id', mid).maybeSingle();
    const name = merchant?.name || `门店 #${mid}`;
    return {
      merchant_id: mid,
      merchant_name: name,
      merchant_address: merchant?.address || '',
      merchant_logo: merchant?.logo_url || '',
      invite_code: mine?.invite_code || '',
      bound: mine?.status === 'active',
      share_title: `${name} 有活动，点开看看`,
      share_desc: '分享给朋友，一起发现附近好店',
      share_text: `我最近发现一家不错的面包店，今天有现烤活动，离你不远。点开看看～`,
    };
  }
}
