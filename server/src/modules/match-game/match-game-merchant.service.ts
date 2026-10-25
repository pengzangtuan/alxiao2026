import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { MatchGameService, MatchGameConfig } from './match-game.service';
import { NotificationService } from '../notification/notification.service';

export interface EnrollDto {
  merchantId: number;
  contact?: string;
  phone?: string;
  note?: string;
  operatorId?: string;
  /** 报名时一并提交玩法配置：必得奖池、盲盒奖池、单店每日可玩次数 */
  guaranteed_prize_ids?: string[];
  blindbox_prize_ids?: string[];
  daily_play_limit?: number;
}

export interface MerchantGameConfigDto {
  guaranteed_prize_ids?: string[];
  blindbox_prize_ids?: string[];
  daily_play_limit?: number;
  logo_image_url?: string | null;
  share_title?: string;
  share_desc?: string;
  share_image_url?: string | null;
}

@Injectable()
export class MatchGameMerchantService {
  private readonly logger = new Logger(MatchGameMerchantService.name);
  private supabase = getSupabaseClient();

  constructor(
    private readonly game: MatchGameService,
    private readonly notification: NotificationService,
  ) {}

  private async assertAdmin(operatorId?: string) {
    if (!operatorId) throw new BadRequestException('缺少操作人标识');
    const { data } = await this.supabase.from('users').select('role').eq('user_id', operatorId).limit(1);
    const role = String((data as any[])?.[0]?.role || '');
    if (role !== 'admin' && role !== 'super_admin') throw new BadRequestException('仅平台管理员可操作');
  }

  private async assertMerchant(operatorId: string | undefined, merchantId: number) {
    if (!operatorId) throw new BadRequestException('缺少操作人标识');
    const { data } = await this.supabase
      .from('users')
      .select('role, merchant_id')
      .eq('user_id', operatorId)
      .limit(1);
    const user = (data as any[])?.[0];
    const role = String(user?.role || '');
    if (role === 'admin' || role === 'super_admin') return;
    if (role !== 'merchant' || Number(user?.merchant_id) !== Number(merchantId)) {
      throw new BadRequestException('无权操作该门店配置');
    }
  }

  /** 商家：报名状态 + 已选奖品 + 可选奖品池 */
  async getConfig(merchantId: number) {
    const { data: row } = await this.supabase
      .from('match_game_merchants')
      .select('*')
      .eq('merchant_id', merchantId)
      .maybeSingle();
    const { data: prizes } = await this.supabase
      .from('prizes')
      .select('id, name, product_name, prize_type, image_url, stock, probability, discount_rate, discount_cap, coupon_min_spend, validity_hours, is_active')
      .eq('merchant_id', merchantId)
      .eq('is_active', true)
      .order('created_at', { ascending: false });
    const globalConfig = await this.game.getConfig();
    const { data: merchantRow } = await this.supabase
      .from('merchants')
      .select('id, name, merchant_code, logo, address, phone')
      .eq('id', merchantId)
      .maybeSingle();
    return {
      merchantId,
      merchantName: (merchantRow as any)?.name || `门店#${merchantId}`,
      merchantCode: (merchantRow as any)?.merchant_code || '',
      merchantLogo: (merchantRow as any)?.logo || null,
      merchantPhone: (merchantRow as any)?.phone || null,
      gameConfig: globalConfig,
      enroll: row
        ? {
            enrollStatus: (row as any).enroll_status,
            enrollAt: (row as any).enroll_at,
            auditAt: (row as any).audit_at,
            rejectReason: (row as any).reject_reason,
            contact: (row as any).enroll_contact,
            phone: (row as any).enroll_phone,
            note: (row as any).enroll_note,
            enabled: (row as any).enabled,
          }
        : { enrollStatus: 'none' },
      config: row
        ? {
            guaranteedPrizeIds: (row as any).guaranteed_prize_ids || [],
            blindboxPrizeIds: (row as any).blindbox_prize_ids || [],
            dailyPlayLimit: (row as any).daily_play_limit ?? 1,
            logoImageUrl: (row as any).logo_image_url || null,
            shareTitle: (row as any).share_title || '',
            shareDesc: (row as any).share_desc || '',
            shareImageUrl: (row as any).share_image_url || null,
          }
        : null,
      prizePool: (prizes || []).map((p: any) => ({
        id: p.id,
        name: p.product_name || p.name,
        prizeType: p.prize_type,
        imageUrl: p.image_url,
        stock: Number(p.stock) || 0,
        probability: Number(p.probability) || 0,
        discountRate: Number(p.discount_rate) || 0,
      })),
    };
  }

  /** 商家：报名参加 */
  /** 报名前置校验：必得奖池、盲盒奖池、单店每日可玩次数都配置好才允许提交 */
  private assertReadyToEnroll(config: {
    guaranteed: string[];
    blindbox: string[];
    dailyPlayLimit: number;
  }) {
    if (!config.guaranteed.length) throw new BadRequestException('请先配置必得奖品池（至少 1 个奖品）');
    if (!config.blindbox.length) throw new BadRequestException('请先配置盲盒奖池（至少 1 个奖品）');
    if (!(Number(config.dailyPlayLimit) >= 1)) throw new BadRequestException('请先设置单店每日可玩次数（不少于 1 次）');
  }

  /** 统计奖池里真正能发给玩家的奖品数（启用 + 有库存） */
  private async countUsablePrizes(ids: string[]): Promise<number> {
    const list = (ids || []).filter(Boolean);
    if (!list.length) return 0;
    const { data } = await this.supabase
      .from('prizes')
      .select('id, stock, is_active')
      .in('id', list)
      .eq('is_active', true);
    return ((data as any[]) || []).filter(p => Number(p.stock) > 0).length;
  }

  async enroll(dto: EnrollDto) {
    if (!dto.merchantId) throw new BadRequestException('缺少门店标识');
    const merchantId = Number(dto.merchantId);
    await this.assertMerchant(dto.operatorId, merchantId);

    const { data: existing } = await this.supabase
      .from('match_game_merchants')
      .select('*')
      .eq('merchant_id', merchantId)
      .maybeSingle();

    const row = existing as any;
    const guaranteed = dto.guaranteed_prize_ids ?? (row?.guaranteed_prize_ids || []);
    const blindbox = dto.blindbox_prize_ids ?? (row?.blindbox_prize_ids || []);
    const dailyPlayLimit = dto.daily_play_limit ?? (row?.daily_play_limit || 0);
    this.assertReadyToEnroll({ guaranteed, blindbox, dailyPlayLimit });

    // 已通过审核的门店再次提交，只更新奖池与次数配置，不会掉回待审核状态
    const isApproved = row?.enroll_status === 'approved';
    const payload = {
      merchant_id: merchantId,
      enroll_status: isApproved ? 'approved' : 'pending',
      enroll_at: isApproved ? row?.enroll_at || new Date().toISOString() : new Date().toISOString(),
      enroll_contact: dto.contact || row?.enroll_contact || null,
      enroll_phone: dto.phone || row?.enroll_phone || null,
      enroll_note: dto.note || row?.enroll_note || null,
      reject_reason: null,
      guaranteed_prize_ids: guaranteed,
      blindbox_prize_ids: blindbox,
      daily_play_limit: Number(dailyPlayLimit),
      updated_at: new Date().toISOString(),
    };

    const { error } = await this.supabase
      .from('match_game_merchants')
      .upsert(payload, { onConflict: 'merchant_id' });
    if (error) throw new Error(`报名失败: ${error.message}`);
    this.logger.log(
      `商家报名消消乐 merchant=${merchantId} 原状态=${row?.enroll_status || 'none'} 必得=${guaranteed.length} 盲盒=${blindbox.length} 次数=${dailyPlayLimit}`,
    );

    const usable = await this.countUsablePrizes([...guaranteed, ...blindbox]);
    const prizeWarning =
      usable === 0
        ? '奖池里的奖品都已停用或无库存，玩家暂时看不到你的门店，请先启用奖品或补库存'
        : '';
    if (usable > 0) {
      this.logger.log(`消消乐奖池可用奖品 merchant=${merchantId} usable=${usable}`);
    } else {
      this.logger.warn(`消消乐奖池无可用奖品 merchant=${merchantId} 必得=${guaranteed.length} 盲盒=${blindbox.length}`);
    }

    if (isApproved) {
      this.logger.log(`商家已上线，更新配置 merchant=${merchantId} 必得=${guaranteed.length} 盲盒=${blindbox.length}`);
      return { enrollStatus: 'approved', updated: true, warning: prizeWarning };
    }

    // 有商家报名就提醒平台管理者：站内通知 + 微信订阅消息（模板未配置时自动只发站内）
    const { data: merchantRow } = await this.supabase
      .from('merchants')
      .select('name')
      .eq('id', merchantId)
      .maybeSingle();
    this.notification
      .notifyPlatformAdmins('merchant_enroll_apply', {
        merchant_id: merchantId,
        merchant_name: (merchantRow as any)?.name || `门店#${merchantId}`,
        activity_name: '消消乐营销游戏',
        guaranteed_count: guaranteed.length,
        blindbox_count: blindbox.length,
        daily_play_limit: Number(dailyPlayLimit),
        page: '/pages/platform-marketing/match-game/index',
      })
      .catch((error) => this.logger.error(`报名提醒发送失败: ${error?.message}`));
    return { enrollStatus: 'pending', updated: false, warning: prizeWarning };
  }

  /** 商家：撤销报名 */
  async withdraw(merchantId: number, operatorId?: string) {
    await this.assertMerchant(operatorId, Number(merchantId));
    const { error } = await this.supabase
      .from('match_game_merchants')
      .update({ enroll_status: 'none', updated_at: new Date().toISOString() })
      .eq('merchant_id', Number(merchantId));
    if (error) throw new Error(`撤销报名失败: ${error.message}`);
    return { enrollStatus: 'none' };
  }

  /** 商家：保存玩法配置（奖品池 + 参数） */
  async updateConfig(merchantId: number, dto: MerchantGameConfigDto, operatorId?: string) {
    await this.assertMerchant(operatorId, Number(merchantId));
    const { data: row } = await this.supabase
      .from('match_game_merchants')
      .select('*')
      .eq('merchant_id', Number(merchantId))
      .maybeSingle();
    if (!row) throw new BadRequestException('请先报名参加消消乐');
    if ((row as any).enroll_status !== 'approved') throw new BadRequestException('报名审核通过后才能配置奖品');

    const patch: Record<string, any> = { updated_at: new Date().toISOString() };
    if (dto.guaranteed_prize_ids) patch.guaranteed_prize_ids = dto.guaranteed_prize_ids.slice(0, 20);
    if (dto.blindbox_prize_ids) patch.blindbox_prize_ids = dto.blindbox_prize_ids.slice(0, 20);
    if (dto.daily_play_limit !== undefined) patch.daily_play_limit = Math.max(1, Math.min(10, Number(dto.daily_play_limit) || 1));
    if (dto.logo_image_url !== undefined) patch.logo_image_url = dto.logo_image_url;
    if (dto.share_title !== undefined) patch.share_title = dto.share_title;
    if (dto.share_desc !== undefined) patch.share_desc = dto.share_desc;
    if (dto.share_image_url !== undefined) patch.share_image_url = dto.share_image_url;

    if (!patch.guaranteed_prize_ids && !patch.blindbox_prize_ids) {
      const g = Array.isArray((row as any).guaranteed_prize_ids) ? (row as any).guaranteed_prize_ids : [];
      const b = Array.isArray((row as any).blindbox_prize_ids) ? (row as any).blindbox_prize_ids : [];
      if (!g.length && !b.length) throw new BadRequestException('至少配置一个必得奖品或盲盒奖品');
    }

    const { error } = await this.supabase.from('match_game_merchants').update(patch).eq('merchant_id', Number(merchantId));
    if (error) throw new Error(`保存配置失败: ${error.message}`);
    return { updated: true };
  }

  /** 商家：暂停活动 */
  async offline(merchantId: number, operatorId?: string) {
    await this.assertMerchant(operatorId, Number(merchantId));
    const { error } = await this.supabase
      .from('match_game_merchants')
      .update({ enroll_status: 'offline', enabled: false, updated_at: new Date().toISOString() })
      .eq('merchant_id', Number(merchantId));
    if (error) throw new Error(`暂停活动失败: ${error.message}`);
    return { enrollStatus: 'offline' };
  }

  /** 商家：数据面板 */
  async getStats(merchantId: number) {
    const id = Number(merchantId);
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const { data: sessions } = await this.supabase
      .from('match_game_sessions')
      .select('id, status, score, date_key, user_id')
      .eq('merchant_id', id)
      .limit(5000);
    const { data: draws } = await this.supabase
      .from('match_game_draws')
      .select('id, prize_name, prize_type, created_at, user_id, mode, is_fallback')
      .eq('merchant_id', id)
      .order('created_at', { ascending: false })
      .limit(5000);
    const list = (sessions || []) as any[];
    const todayList = list.filter(s => s.date_key === today);
    const wonToday = todayList.filter(s => s.status === 'won' || s.status === 'settled').length;
    const drawList = (draws || []) as any[];
    const todayDraws = drawList.filter(d => String(d.created_at).slice(0, 10) === today);
    return {
      merchantId: id,
      today: {
        plays: todayList.length,
        players: new Set(todayList.map(s => s.user_id)).size,
        wins: wonToday,
        winRate: todayList.length ? Math.round((wonToday / todayList.length) * 100) : 0,
        prizes: todayDraws.length,
      },
      total: {
        plays: list.length,
        players: new Set(list.map(s => s.user_id)).size,
        wins: list.filter(s => s.status === 'won' || s.status === 'settled').length,
        prizes: drawList.length,
      },
      recentDraws: drawList.slice(0, 20).map(d => ({
        prizeName: d.prize_name,
        prizeType: d.prize_type,
        mode: d.mode,
        isFallback: d.is_fallback,
        createdAt: d.created_at,
      })),
    };
  }

  /* ------------------------- 平台端 ------------------------- */

  async adminGetConfig(operatorId?: string) {
    await this.assertAdmin(operatorId);
    return this.game.getConfig();
  }

  async adminUpdateConfig(patch: Partial<MatchGameConfig>, operatorId?: string) {
    await this.assertAdmin(operatorId);
    return this.game.updateConfig(patch);
  }

  async adminListEnrollments(params: { status?: string; keyword?: string; page?: number; size?: number }, operatorId?: string) {
    await this.assertAdmin(operatorId);
    const page = Math.max(1, Number(params.page) || 1);
    const size = Math.max(1, Math.min(50, Number(params.size) || 20));
    let query = this.supabase.from('match_game_merchants').select('*', { count: 'exact' });
    if (params.status && params.status !== 'all') query = query.eq('enroll_status', params.status);
    const { data, count } = await query
      .order('enroll_at', { ascending: false, nullsFirst: false })
      .range((page - 1) * size, page * size - 1);
    const rows = (data || []) as any[];
    const ids = rows.map(r => Number(r.merchant_id));
    const map = new Map<number, any>();
    if (ids.length) {
      const { data: merchants } = await this.supabase.from('merchants').select('id, name, logo, address').in('id', ids);
      (merchants || []).forEach((m: any) => map.set(Number(m.id), m));
    }
    const keyword = (params.keyword || '').trim();
    const list = rows
      .map(r => ({
        id: r.id,
        merchantId: Number(r.merchant_id),
        merchantName: map.get(Number(r.merchant_id))?.name || `门店#${r.merchant_id}`,
        logo: r.logo_image_url || map.get(Number(r.merchant_id))?.logo || null,
        address: map.get(Number(r.merchant_id))?.address || '',
        enrollStatus: r.enroll_status,
        enrollAt: r.enroll_at,
        auditAt: r.audit_at,
        rejectReason: r.reject_reason,
        contact: r.enroll_contact,
        phone: r.enroll_phone,
        note: r.enroll_note,
        guaranteedCount: (r.guaranteed_prize_ids || []).length,
        blindboxCount: (r.blindbox_prize_ids || []).length,
        dailyPlayLimit: r.daily_play_limit,
      }))
      .filter(item => !keyword || item.merchantName.includes(keyword) || String(item.merchantId).includes(keyword));
    return { total: Number(count) || 0, list };
  }

  async adminAudit(id: string, action: 'approve' | 'reject', reason?: string, operatorId?: string) {
    await this.assertAdmin(operatorId);
    const patch: Record<string, any> = {
      enroll_status: action === 'approve' ? 'approved' : 'rejected',
      audit_at: new Date().toISOString(),
      audit_by: operatorId || 'admin',
      enabled: action === 'approve',
      reject_reason: action === 'approve' ? null : reason || '不符合活动要求',
      updated_at: new Date().toISOString(),
    };
    const { error } = await this.supabase.from('match_game_merchants').update(patch).eq('id', id);
    if (error) throw new Error(`审核失败: ${error.message}`);
    return { enrollStatus: patch.enroll_status };
  }

  async adminStats(operatorId?: string) {
    await this.assertAdmin(operatorId);
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const [{ count: merchantCount }, { count: todaySessions }, { count: todayDraws }, { count: pendingCount }] = await Promise.all([
      this.supabase.from('match_game_merchants').select('id', { count: 'exact', head: true }).eq('enroll_status', 'approved'),
      this.supabase.from('match_game_sessions').select('id', { count: 'exact', head: true }).eq('date_key', today),
      this.supabase.from('match_game_draws').select('id', { count: 'exact', head: true }).gte('created_at', `${today}T00:00:00+08:00`),
      this.supabase.from('match_game_merchants').select('id', { count: 'exact', head: true }).eq('enroll_status', 'pending'),
    ]);
    return {
      date: today,
      activeMerchants: Number(merchantCount) || 0,
      todaySessions: Number(todaySessions) || 0,
      todayPrizes: Number(todayDraws) || 0,
      pendingEnrollments: Number(pendingCount) || 0,
    };
  }
}
