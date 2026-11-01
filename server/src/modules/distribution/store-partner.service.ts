import { Injectable, Logger, BadRequestException, ForbiddenException } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';

/**
 * 门店带货合伙人（用户端）
 *
 * 设计约束（对齐目标说明文档）：
 * - 关系按门店独立：唯一约束为 (user_id, merchant_id)，同一用户可绑定多家门店且互不影响
 * - 关系链最多两层：门店 → L1（直接分享人）→ L2，L2 再向下不进入本店奖励关系
 * - 金额一律以「分」为最小单位的整数参与计算，落库前转元，禁止浮点数做账
 * - 绑定后同一门店不重复改绑（归因保护）
 * - 与旧二级种草官分销（distribution_members / distribution_commissions）是两套独立业务：
 *   关系链、账本、提现表均不同，同一订单在支付回调里分别结算各自的奖励，互不重复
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

  /**
   * 门店合伙人码：门店维度的一级码，消费者扫码/输码即可与该门店建立关系。
   * 与用户个人邀请码（distribution_store_members.invite_code）区分：
   * - 门店合伙人码 = 门店对外投放（台卡、海报），绑定后 L1 为空（直接归属门店）
   * - 用户邀请码 = 合伙人分享给好友，绑定后 L1 为分享人
   */
  private async generatePartnerCode(): Promise<string> {
    const supabase = getSupabaseClient();
    for (let i = 0; i < 8; i += 1) {
      const code = `PP${Math.random().toString(36).slice(2, 7).toUpperCase()}${Date.now().toString(36).slice(-3).toUpperCase()}`;
      const { data } = await supabase.from('distribution_store_configs').select('id').eq('invite_code', code).maybeSingle();
      if (!data) return code;
    }
    throw new BadRequestException('门店合伙人码生成失败，请重试');
  }

  /** 确保门店拥有合伙人码（首次读取时生成并落库） */
  async ensurePartnerCode(merchantId: number | string): Promise<string> {
    const normalized = Number(merchantId);
    if (!Number.isInteger(normalized) || normalized <= 0) return '';
    const supabase = getSupabaseClient();
    const { data } = await supabase.from('distribution_store_configs').select('invite_code').eq('merchant_id', normalized).maybeSingle();
    if (data?.invite_code) return data.invite_code;
    const code = await this.generatePartnerCode();
    const { data: saved, error } = await supabase
      .from('distribution_store_configs')
      .upsert({ merchant_id: normalized, invite_code: code, updated_at: new Date().toISOString() }, { onConflict: 'merchant_id' })
      .select('invite_code')
      .single();
    if (error) {
      // 并发冲突时回查已有码
      const { data: again } = await supabase.from('distribution_store_configs').select('invite_code').eq('merchant_id', normalized).maybeSingle();
      return again?.invite_code || code;
    }
    return saved?.invite_code || code;
  }

  /** 读取门店带货配置（不存在返回默认关闭） */
  async getStoreConfig(merchantId: number | string) {
    const normalized = Number(merchantId);
    if (!Number.isInteger(normalized) || normalized <= 0) {
      return { merchant_id: null, enabled: false, level1_rate: 8, level2_rate: 2, min_withdraw_amount: 20, settlement_days: 7, invite_code: '' };
    }
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('distribution_store_configs')
      .select('merchant_id, enabled, level1_rate, level2_rate, min_withdraw_amount, settlement_days, invite_code')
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
      invite_code: data?.invite_code || '',
    };
  }

  /**
   * 校验操作人是否有权修改该门店的带货配置
   * - 平台管理员（role=admin）：可修改任意门店
   * - 商家（role=merchant）：只能修改自己绑定的门店
   */
  async assertCanEditStore(merchantId: number, operatorUserId?: string) {
    const operator = String(operatorUserId || '').trim();
    if (!operator) throw new ForbiddenException('请先登录后再保存门店配置');
    const supabase = getSupabaseClient();
    const { data: user, error } = await supabase
      .from('users')
      .select('user_id, role, merchant_id')
      .eq('user_id', operator)
      .maybeSingle();
    if (error) throw error;
    if (!user) throw new ForbiddenException('登录信息已失效，请重新登录后再试');
    const role = String(user.role || '');
    if (role === 'admin') return;
    if (role === 'merchant' && Number(user.merchant_id) === merchantId) return;
    this.logger.warn(`[StorePartner] 越权修改门店配置被拒绝: operator=${operator} role=${role} merchant=${user.merchant_id} target=${merchantId}`);
    throw new ForbiddenException('只能配置自己门店的带货规则');
  }

  /** 商家保存门店带货配置 */
  async updateStoreConfig(merchantId: number | string, body: Record<string, unknown>) {    const normalized = Number(merchantId);
    if (!Number.isInteger(normalized) || normalized <= 0) throw new BadRequestException('门店 ID 无效');
    await this.assertCanEditStore(normalized, String(body.operator_user_id || body.user_id || ''));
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
      supabase.from('merchants').select('id, name, address, logo').in('id', merchantIds),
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
        merchant_logo: merchant?.logo || '',
        invite_code: row.invite_code,
        status: row.status,
        joined_at: row.joined_at,
        enabled: config?.enabled === true,
        level1_rate: Number(config?.level1_rate ?? 0),
        level2_rate: Number(config?.level2_rate ?? 0),
      };
    });
  }

  /**
   * 统一解析绑定码：先按「门店合伙人码」解析门店，再回退按「用户邀请码」解析。
   * 两者在消费者侧表现一致（扫码 / 输码都指向同一家门店），仅决定 L1 归属。
   */
  async resolveBindCode(code: string, depth = 0) {
    const trimmed = (code || '').trim().replace(/\s+/g, '');
    if (!trimmed) throw new BadRequestException('绑定码不能为空');
    const supabase = getSupabaseClient();

    // 码本身是全大写生成的，用户手输/OCR 常带小写，这里做大小写兜底
    const candidates = Array.from(new Set([trimmed, trimmed.toUpperCase(), trimmed.toLowerCase()]));

    for (const candidate of candidates) {
      // 1) 门店合伙人码（门店对外投放的一级码）
      const { data: configRow } = await supabase
        .from('distribution_store_configs')
        .select('merchant_id, invite_code')
        .eq('invite_code', candidate)
        .maybeSingle();
      if (configRow?.merchant_id) {
        return { merchantId: Number(configRow.merchant_id), inviterUserId: null as string | null, codeType: 'store' as const };
      }

      // 2) 用户邀请码（合伙人分享给好友）
      const { data: memberRow } = await supabase
        .from('distribution_store_members')
        .select('user_id, merchant_id, status')
        .eq('invite_code', candidate)
        .maybeSingle();
      if (memberRow && memberRow.status === 'active') {
        return { merchantId: Number(memberRow.merchant_id), inviterUserId: memberRow.user_id as string, codeType: 'partner' as const };
      }
    }

    // 3) 兜底：用户可能拿到的是海报太阳码的 scene 短码，还原出真实码后再解析一次
    if (depth < 2) {
      const { data: qrRow } = await supabase
        .from('share_qr_codes')
        .select('params')
        .eq('code', trimmed)
        .maybeSingle();
      const params = (qrRow?.params || {}) as Record<string, any>;
      const inner = params.partner_code || params.invite_code;
      if (inner && String(inner).toUpperCase() !== trimmed.toUpperCase()) {
        return this.resolveBindCode(String(inner), depth + 1);
      }
    }

    throw new BadRequestException('绑定码无效或已失效');
  }

  /** 通过绑定码预览门店信息（加入前确认回显） */
  async previewByCode(inviteCode: string) {
    const resolved = await this.resolveBindCode(inviteCode);
    const mid = resolved.merchantId;
    const supabase = getSupabaseClient();
    const { data: merchant } = await supabase.from('merchants').select('id, name, address, logo').eq('id', mid).maybeSingle();
    const config = await this.getStoreConfig(mid);
    let inviterName = '';
    if (resolved.inviterUserId) {
      const { data: inviter } = await supabase.from('users').select('nick_name').eq('id', resolved.inviterUserId).maybeSingle();
      inviterName = inviter?.nick_name || '';
    }
    return {
      merchant_id: mid,
      merchant_name: merchant?.name || `门店 #${mid}`,
      merchant_address: merchant?.address || '',
      merchant_logo: merchant?.logo || '',
      enabled: config.enabled,
      level1_rate: config.level1_rate,
      level2_rate: config.level2_rate,
      code_type: resolved.codeType,
      inviter_name: inviterName,
    };
  }

  /** 通过绑定码直接建立门店关系（扫码 / 输码同一入口） */
  async bindByCode(userId: string, code: string) {
    if (!userId) throw new BadRequestException('请先登录');
    const resolved = await this.resolveBindCode(code);
    return this.bindStore(userId, resolved.merchantId, resolved.codeType === 'partner' ? code.trim() : null, resolved.inviterUserId);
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
    const { data: merchant } = await supabase.from('merchants').select('id, name, address, logo').eq('id', mid).maybeSingle();
    const name = merchant?.name || `门店 #${mid}`;
    return {
      merchant_id: mid,
      merchant_name: name,
      merchant_address: merchant?.address || '',
      merchant_logo: merchant?.logo || '',
      invite_code: mine?.invite_code || '',
      bound: mine?.status === 'active',
      share_title: `${name} 有活动，点开看看`,
      share_desc: '分享给朋友，一起发现附近好店',
      share_text: `我最近发现一家不错的面包店，今天有现烤活动，离你不远。点开看看～`,
    };
  }
}
