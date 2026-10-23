import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { NotificationService } from '../notification/notification.service';
import { PrizeGrantService } from './prize-grant.service';

/** 难度 → 牌对数（牌数 = 对数 × 2） */
export const MATCH_GAME_DIFFICULTY: Record<string, { pairs: number; cards: number; label: string }> = {
  easy: { pairs: 4, cards: 8, label: '轻松' },
  standard: { pairs: 6, cards: 12, label: '标准' },
  hard: { pairs: 8, cards: 16, label: '挑战' },
  expert: { pairs: 10, cards: 20, label: '大师' },
};

export const MATCH_GAME_DEFAULT_CONFIG = {
  enabled: false,
  gameType: 'memory_match',
  difficulty: 'standard',
  timeLimitSec: 90,
  moveLimit: 0,
  peekMs: 800,
  dailyPlayLimit: 3,
  perMerchantDailyLimit: 1,
  winRequireAllPairs: true,
  blindboxEnabled: true,
  blindboxFallbackToGuaranteed: true,
  showRank: false,
  rulesText:
    '翻开两张卡片，图片与文字完全相同即为配对成功。在限定时间内配对完所有卡片即通关，可从门店奖池领取一份奖品。',
};

const SESSION_TTL_MINUTES = 10;

type MatchGameConfig = typeof MATCH_GAME_DEFAULT_CONFIG;

@Injectable()
export class MatchGameService {
  private readonly logger = new Logger(MatchGameService.name);
  private readonly client: any;

  constructor(
    private readonly prizeGrant: PrizeGrantService,
    private readonly notification: NotificationService,
  ) {
    this.client = getSupabaseClient();
  }

  // ==================== 基础工具 ====================

  private now() {
    return new Date().toISOString();
  }

  /** 北京时间日期键（按自然日计算次数） */
  private dateKey(d = new Date()) {
    const beijing = new Date(d.getTime() + 8 * 3600 * 1000);
    return beijing.toISOString().slice(0, 10);
  }

  private toNumber(v: any, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  private async getUser(userId?: string) {
    if (!userId) return null;
    const { data } = await this.client
      .from('users')
      .select('user_id, nick_name, avatar_url, phone, role, merchant_id')
      .eq('user_id', userId)
      .maybeSingle();
    return (data as any) || null;
  }

  private async assertAdmin(adminUserId?: string) {
    const user = await this.getUser(adminUserId);
    if (!user || user.role !== 'admin') {
      throw new ForbiddenException('仅平台管理员可操作');
    }
    return user;
  }

  /**
   * 商家身份校验：平台管理员可操作任意门店；
   * 商家只能操作自己账号绑定的门店（users.merchant_id）。
   */
  private async assertMerchantOwner(merchantId: number, userId?: string) {
    if (!merchantId) throw new BadRequestException('缺少门店 ID');
    const user = await this.getUser(userId);
    if (!user) throw new ForbiddenException('请先登录后再操作');
    if (user.role === 'admin') return user;
    if (!user.merchant_id || Number(user.merchant_id) !== Number(merchantId)) {
      throw new ForbiddenException('当前账号未绑定该门店，请联系平台开通商家权限');
    }
    return user;
  }

  private haversineKm(lat1: number, lng1: number, lat2: number, lng2: number) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
  }

  // ==================== 全局配置 ====================

  async getConfig(): Promise<MatchGameConfig> {
    const { data } = await this.client
      .from('match_game_config')
      .select('config')
      .eq('id', 1)
      .maybeSingle();
    const stored = ((data as any)?.config || {}) as Partial<MatchGameConfig>;
    return { ...MATCH_GAME_DEFAULT_CONFIG, ...stored };
  }

  async saveConfig(patch: Record<string, any>, adminUserId?: string) {
    await this.assertAdmin(adminUserId);
    const current = await this.getConfig();
    const next: MatchGameConfig = { ...current };

    const boolKeys: (keyof MatchGameConfig)[] = [
      'enabled',
      'winRequireAllPairs',
      'blindboxEnabled',
      'blindboxFallbackToGuaranteed',
      'showRank',
    ];
    boolKeys.forEach((k) => {
      if (patch[k] !== undefined) (next as any)[k] = !!patch[k];
    });

    const numKeys: (keyof MatchGameConfig)[] = [
      'timeLimitSec',
      'moveLimit',
      'peekMs',
      'dailyPlayLimit',
      'perMerchantDailyLimit',
    ];
    numKeys.forEach((k) => {
      if (patch[k] !== undefined) (next as any)[k] = Math.max(0, Math.round(this.toNumber(patch[k])));
    });

    if (patch.difficulty) {
      if (!MATCH_GAME_DIFFICULTY[String(patch.difficulty)]) {
        throw new BadRequestException('难度参数不合法');
      }
      next.difficulty = String(patch.difficulty);
    }
    if (typeof patch.rulesText === 'string' && patch.rulesText.trim()) {
      next.rulesText = patch.rulesText.trim().slice(0, 500);
    }
    next.timeLimitSec = Math.min(Math.max(next.timeLimitSec || 90, 20), 300);
    next.peekMs = Math.min(Math.max(next.peekMs, 0), 3000);
    next.dailyPlayLimit = Math.min(next.dailyPlayLimit, 50);
    next.perMerchantDailyLimit = Math.min(next.perMerchantDailyLimit, 50);

    const { error } = await this.client
      .from('match_game_config')
      .upsert({ id: 1, config: next, updated_at: this.now() }, { onConflict: 'id' });
    if (error) throw new BadRequestException(`保存配置失败: ${error.message}`);
    this.logger.log(`消消乐全局配置已更新 enabled=${next.enabled} difficulty=${next.difficulty}`);
    return next;
  }

  // ==================== 商家报名 / 配置 ====================

  private async getEnrollRow(merchantId: number) {
    const { data } = await this.client
      .from('match_game_merchants')
      .select('*')
      .eq('merchant_id', merchantId)
      .maybeSingle();
    return (data as any) || null;
  }

  private async ensureEnrollRow(merchantId: number) {
    const row = await this.getEnrollRow(merchantId);
    if (row) return row;
    const { data, error } = await this.client
      .from('match_game_merchants')
      .insert({ merchant_id: merchantId, enroll_status: 'none', enabled: true })
      .select('*')
      .maybeSingle();
    if (error) throw new BadRequestException(`初始化门店配置失败: ${error.message}`);
    return data as any;
  }

  async enroll(dto: { merchant_id: number; user_id: string; contact?: string; phone?: string; note?: string }) {
    const merchantId = Number(dto?.merchant_id);
    if (!merchantId) throw new BadRequestException('缺少门店 ID');
    await this.assertMerchantOwner(merchantId, dto?.user_id);
    const row = await this.ensureEnrollRow(merchantId);
    if (row.enroll_status === 'approved') throw new BadRequestException('门店已开通消消乐活动');
    if (row.enroll_status === 'pending') throw new BadRequestException('报名已提交，请等待平台审核');

    const { error } = await this.client
      .from('match_game_merchants')
      .update({
        enroll_status: 'pending',
        enroll_at: this.now(),
        enroll_contact: (dto.contact || '').slice(0, 64) || null,
        enroll_phone: (dto.phone || '').slice(0, 20) || null,
        enroll_note: (dto.note || '').slice(0, 255) || null,
        reject_reason: null,
        updated_at: this.now(),
      })
      .eq('merchant_id', merchantId);
    if (error) throw new BadRequestException(`提交报名失败: ${error.message}`);
    this.logger.log(`门店 ${merchantId} 提交消消乐报名`);
    return { enroll_status: 'pending' };
  }

  async withdrawEnroll(merchantId: number, userId?: string) {
    await this.assertMerchantOwner(merchantId, userId);
    const row = await this.getEnrollRow(merchantId);
    if (!row) return { enroll_status: 'none' };
    if (row.enroll_status !== 'pending') throw new BadRequestException('当前状态不可撤回');
    await this.client
      .from('match_game_merchants')
      .update({ enroll_status: 'none', updated_at: this.now() })
      .eq('merchant_id', merchantId);
    return { enroll_status: 'none' };
  }

  async getMerchantConfig(merchantId: number, userId?: string) {
    const { data: merchant } = await this.client
      .from('merchants')
      .select('id, name, logo, address')
      .eq('id', merchantId)
      .maybeSingle();
    if (!merchant) throw new NotFoundException('门店不存在');

    const row = await this.getEnrollRow(merchantId);
    const { data: prizes } = await this.client
      .from('prizes')
      .select('*')
      .eq('merchant_id', merchantId)
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    const viewer = await this.getUser(userId);
    const canEdit = !!viewer && (viewer.role === 'admin' || Number(viewer.merchant_id) === Number(merchantId));
    const config = await this.getConfig();

    return {
      merchant,
      enroll: row
        ? {
            status: row.enroll_status,
            enroll_at: row.enroll_at,
            audit_at: row.audit_at,
            reject_reason: row.reject_reason,
            enabled: row.enabled,
          }
        : { status: 'none', enabled: false },
      can_edit: canEdit,
      playable: row?.enroll_status === 'approved' && row?.enabled && config.enabled,
      brief: {
        guaranteed_prize_ids: row?.guaranteed_prize_ids || [],
        blindbox_prize_ids: row?.blindbox_prize_ids || [],
        daily_play_limit: row?.daily_play_limit ?? 1,
        daily_prize_limit: row?.daily_prize_limit ?? 0,
        share_title: row?.share_title || '',
        share_desc: row?.share_desc || '',
        share_image_url: row?.share_image_url || '',
        logo_image_url: row?.logo_image_url || '',
      },
      prizes: prizes || [],
      global: { difficulty: config.difficulty, timeLimitSec: config.timeLimitSec, enabled: config.enabled },
    };
  }

  async saveMerchantConfig(merchantId: number, dto: Record<string, any>, userId?: string) {
    await this.assertMerchantOwner(merchantId, userId);
    const row = await this.ensureEnrollRow(merchantId);

    const toIds = (v: any) => (Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean).slice(0, 50) : []);
    const patch: Record<string, any> = { updated_at: this.now() };

    if (dto.guaranteed_prize_ids !== undefined) {
      patch.guaranteed_prize_ids = toIds(dto.guaranteed_prize_ids);
    }
    if (dto.blindbox_prize_ids !== undefined) {
      patch.blindbox_prize_ids = toIds(dto.blindbox_prize_ids);
    }
    if (dto.daily_play_limit !== undefined) {
      patch.daily_play_limit = Math.min(Math.max(this.toNumber(dto.daily_play_limit, 1), 1), 20);
    }
    if (dto.daily_prize_limit !== undefined) {
      patch.daily_prize_limit = Math.min(Math.max(this.toNumber(dto.daily_prize_limit, 0), 0), 9999);
    }
    ['share_title', 'share_desc', 'share_image_url', 'logo_image_url'].forEach((k) => {
      if (dto[k] !== undefined) patch[k] = String(dto[k] || '').slice(0, 512) || null;
    });

    const guaranteed = patch.guaranteed_prize_ids ?? row.guaranteed_prize_ids ?? [];
    const blindbox = patch.blindbox_prize_ids ?? row.blindbox_prize_ids ?? [];
    if (!guaranteed.length && !blindbox.length) {
      throw new BadRequestException('请至少配置一份奖品（必得或盲盒）');
    }

    const { error } = await this.client
      .from('match_game_merchants')
      .update(patch)
      .eq('merchant_id', merchantId);
    if (error) throw new BadRequestException(`保存失败: ${error.message}`);
    this.logger.log(`门店 ${merchantId} 消消乐奖品配置已保存`);
    return { ...row, ...patch };
  }

  async offline(merchantId: number, userId?: string) {
    await this.assertMerchantOwner(merchantId, userId);
    await this.ensureEnrollRow(merchantId);
    await this.client
      .from('match_game_merchants')
      .update({ enabled: false, updated_at: this.now() })
      .eq('merchant_id', merchantId);
    return { enabled: false };
  }

  // ==================== 用户端：门店与规则 ====================

  private async countUserPlays(userId: string, dateKey: string, merchantId?: number) {
    let query = this.client
      .from('match_game_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('date_key', dateKey);
    if (merchantId) query = query.eq('merchant_id', merchantId);
    const { count } = await query;
    return Number(count || 0);
  }

  async listPlayableMerchants(params: { user_id?: string; lat?: any; lng?: any }) {
    const config = await this.getConfig();
    const { data: rows } = await this.client
      .from('match_game_merchants')
      .select('merchant_id, blindbox_prize_ids, guaranteed_prize_ids, daily_play_limit, logo_image_url')
      .eq('enroll_status', 'approved')
      .eq('enabled', true);
    const approved = (rows || []) as any[];
    if (!approved.length) return { enabled: config.enabled, remaining: 0, merchants: [] };

    const ids = approved.map((r) => r.merchant_id);
    const { data: merchants } = await this.client
      .from('merchants')
      .select('id, name, logo, address, latitude, longitude')
      .in('id', ids);

    const userId = params.user_id;
    const today = this.dateKey();
    const usedGlobal = userId ? await this.countUserPlays(userId, today) : 0;
    const globalRemain = Math.max(0, config.dailyPlayLimit - usedGlobal);

    const list = [] as any[];
    for (const row of approved) {
      const merchant = (merchants || []).find((m: any) => Number(m.id) === Number(row.merchant_id));
      if (!merchant) continue;
      const prizeIds = [
        ...(row.guaranteed_prize_ids || []),
        ...((config.blindboxEnabled ? row.blindbox_prize_ids : []) || []),
      ];
      if (!prizeIds.length) continue;
      const { data: prizes } = await this.client
        .from('prizes')
        .select('id, name, image_url, prize_type, product_name, probability, stock')
        .in('id', prizeIds)
        .eq('is_active', true)
        .gt('stock', 0);
      const pool = (prizes || []) as any[];
      if (!pool.length) continue;

      const usedMerchant = userId ? await this.countUserPlays(userId, today, row.merchant_id) : 0;
      const merchantRemain = Math.max(0, Number(row.daily_play_limit ?? 1) - usedMerchant);
      const remaining = Math.min(globalRemain, merchantRemain);

      const lat = this.toNumber(params.lat, NaN);
      const lng = this.toNumber(params.lng, NaN);
      const distance =
        Number.isFinite(lat) && Number.isFinite(lng) && merchant.latitude && merchant.longitude
          ? this.haversineKm(lat, lng, Number(merchant.latitude), Number(merchant.longitude))
          : null;

      list.push({
        merchant_id: Number(merchant.id),
        name: merchant.name,
        logo: row.logo_image_url || merchant.logo || null,
        address: merchant.address || '',
        distance_km: distance,
        remaining,
        blindbox_enabled: config.blindboxEnabled && (row.blindbox_prize_ids || []).length > 0,
        prize_preview: pool.slice(0, 3).map((p: any) => ({
          name: p.name || p.product_name,
          image_url: p.image_url,
          prize_type: p.prize_type,
        })),
        prize_count: pool.length,
        guaranteed_prize_name:
          pool.find((p: any) => (row.guaranteed_prize_ids || []).includes(p.id))?.name ||
          pool.find((p: any) => (row.guaranteed_prize_ids || []).includes(p.id))?.product_name ||
          '',
      });
    }

    list.sort((a, b) => {
      if (a.distance_km == null && b.distance_km == null) return 0;
      if (a.distance_km == null) return 1;
      if (b.distance_km == null) return -1;
      return a.distance_km - b.distance_km;
    });

    return { enabled: config.enabled, remaining: globalRemain, merchants: list };
  }

  async getRules(merchantId?: number) {
    const config = await this.getConfig();
    const difficulty = MATCH_GAME_DIFFICULTY[config.difficulty] || MATCH_GAME_DIFFICULTY.standard;
    let probability: any[] = [];
    if (merchantId) {
      const row = await this.getEnrollRow(merchantId);
      const ids = (row?.blindbox_prize_ids || []) as string[];
      if (ids.length) {
        const { data } = await this.client
          .from('prizes')
          .select('name, product_name, probability, prize_type')
          .in('id', ids)
          .eq('is_active', true);
        probability = ((data || []) as any[]).map((p) => ({
          name: p.product_name || p.name,
          probability: this.toNumber(p.probability, 0),
          prize_type: p.prize_type,
        }));
      }
    }
    return {
      game_type: config.gameType,
      difficulty: config.difficulty,
      difficulty_label: difficulty.label,
      pairs: difficulty.pairs,
      time_limit_sec: config.timeLimitSec,
      daily_play_limit: config.dailyPlayLimit,
      per_merchant_daily_limit: config.perMerchantDailyLimit,
      blindbox_enabled: config.blindboxEnabled,
      blindbox_fallback: config.blindboxFallbackToGuaranteed,
      rules_text: config.rulesText,
      probability,
      notes: [
        '每人每日可在不同门店各玩 1 次，总次数受平台限制',
        '配对完成全部卡片即通关，超时或步数用完视为失败',
        '通关后可在“必得奖品”和“盲盒抽奖”中任选其一',
        '盲盒未中时自动回落为门店必得奖品（保底）',
      ],
    };
  }

  async getMerchantDetail(merchantId: number, userId?: string) {
    const config = await this.getConfig();
    const row = await this.getEnrollRow(merchantId);
    if (!row || row.enroll_status !== 'approved' || !row.enabled) {
      throw new BadRequestException('该门店暂未开放消消乐活动');
    }
    const { data: merchant } = await this.client
      .from('merchants')
      .select('id, name, logo, address, latitude, longitude, phone, business_hours')
      .eq('id', merchantId)
      .maybeSingle();

    const guaranteedIds = (row.guaranteed_prize_ids || []) as string[];
    const blindboxIds = (row.blindbox_prize_ids || []) as string[];
    const allIds = [...guaranteedIds, ...blindboxIds];
    const { data: prizes } = allIds.length
      ? await this.client
          .from('prizes')
          .select('id, name, image_url, prize_type, product_name, product_value, probability, stock, discount_rate, discount_cap')
          .in('id', allIds)
          .eq('is_active', true)
      : { data: [] as any[] };

    const today = this.dateKey();
    const usedGlobal = userId ? await this.countUserPlays(userId, today) : 0;
    const usedMerchant = userId ? await this.countUserPlays(userId, today, merchantId) : 0;
    const remaining = Math.max(
      0,
      Math.min(config.dailyPlayLimit - usedGlobal, Number(row.daily_play_limit ?? 1) - usedMerchant),
    );

    const mapPrize = (p: any) => ({
      id: p.id,
      name: p.product_name || p.name,
      image_url: p.image_url,
      prize_type: p.prize_type,
      product_value: this.toNumber(p.product_value, 0),
      probability: this.toNumber(p.probability, 0),
      discount_rate: this.toNumber(p.discount_rate, 0),
      stock: this.toNumber(p.stock, 0),
    });

    return {
      merchant,
      remaining,
      playable: config.enabled && remaining > 0,
      game_enabled: config.enabled,
      blindbox_enabled: config.blindboxEnabled && blindboxIds.length > 0,
      blindbox_fallback: config.blindboxFallbackToGuaranteed,
      guaranteed: (prizes || [])
        .filter((p: any) => guaranteedIds.includes(String(p.id)))
        .map(mapPrize)
        .filter((p: any) => p.stock > 0),
      blindbox: (prizes || [])
        .filter((p: any) => blindboxIds.includes(String(p.id)))
        .map(mapPrize)
        .filter((p: any) => p.stock > 0),
      share: {
        title: row.share_title || '',
        desc: row.share_desc || '',
        image_url: row.share_image_url || '',
      },
      difficulty: config.difficulty,
      time_limit_sec: config.timeLimitSec,
      peek_ms: config.peekMs,
    };
  }

  // ==================== 用户端：开局 / 结算 / 领奖 ====================

  async createSession(dto: { user_id: string; merchant_id: number }) {
    const userId = String(dto?.user_id || '').trim();
    const merchantId = Number(dto?.merchant_id);
    if (!userId) throw new BadRequestException('请先登录');
    if (!merchantId) throw new BadRequestException('缺少门店 ID');

    const config = await this.getConfig();
    if (!config.enabled) throw new BadRequestException('消消乐活动暂未开放');
    const detail = await this.getMerchantDetail(merchantId, userId);
    if (detail.remaining <= 0) throw new BadRequestException('今日挑战次数已用完，明天再来吧');

    const prizePool = [...detail.guaranteed, ...(detail.blindbox_enabled ? detail.blindbox : [])];
    if (!prizePool.length) throw new BadRequestException('门店奖品已发完，稍后再来');

    const difficulty = MATCH_GAME_DIFFICULTY[config.difficulty] || MATCH_GAME_DIFFICULTY.standard;
    const pairs = difficulty.pairs;

    // 牌面对：从奖池中循环取图，保证每对都有明确归属奖品
    const pairDefs = [] as any[];
    for (let i = 0; i < pairs; i++) {
      const prize = prizePool[i % prizePool.length];
      pairDefs.push({
        pairId: i,
        prizeId: prize.id,
        name: prize.name,
        imageUrl: prize.image_url || null,
        productValue: prize.product_value,
      });
    }

    // 生成位置 → 牌面 的洗牌映射（CSPRNG 洗牌，避免可预测）
    const positions = Array.from({ length: pairs * 2 }, (_, i) => i);
    const layout: any[] = [];
    pairDefs.forEach((def) => {
      const a = positions.splice(crypto.randomInt(0, positions.length), 1)[0];
      const b = positions.splice(crypto.randomInt(0, positions.length), 1)[0];
      layout.push({ pos: a, ...def });
      layout.push({ pos: b, ...def });
    });
    layout.sort((x, y) => x.pos - y.pos);

    // 作废该用户之前的未完成牌局（唯一索引要求同一时刻只有一局 playing）
    await this.client
      .from('match_game_sessions')
      .update({ status: 'expired' })
      .eq('user_id', userId)
      .eq('status', 'playing');

    const { data, error } = await this.client
      .from('match_game_sessions')
      .insert({
        user_id: userId,
        merchant_id: merchantId,
        status: 'playing',
        difficulty: config.difficulty,
        layout,
        moves: 0,
        date_key: this.dateKey(),
        started_at: this.now(),
      })
      .select('id, started_at')
      .maybeSingle();
    if (error) throw new BadRequestException(`开局失败: ${error.message}`);

    this.logger.log(`消消乐开局 user=${userId} merchant=${merchantId} session=${(data as any).id} pairs=${pairs}`);

    return {
      session_id: (data as any).id,
      started_at: (data as any).started_at,
      difficulty: config.difficulty,
      difficulty_label: difficulty.label,
      pairs,
      cards: pairs * 2,
      time_limit_sec: config.timeLimitSec,
      peek_ms: config.peekMs,
      layout: layout.map((l) => ({
        pos: l.pos,
        pair_id: l.pairId,
        image_url: l.imageUrl,
        name: l.name,
      })),
      remaining: Math.max(
        0,
        config.dailyPlayLimit - (await this.countUserPlays(userId, this.dateKey())),
      ),
    };
  }

  async settle(
    sessionId: string,
    dto: { user_id: string; matched?: number[]; moves?: number; durationMs?: number },
  ) {
    const userId = String(dto?.user_id || '');
    const { data: session } = await this.client
      .from('match_game_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();
    if (!session) throw new NotFoundException('牌局不存在');
    if ((session as any).user_id !== userId) throw new ForbiddenException('无权操作该牌局');
    if ((session as any).status !== 'playing') {
      throw new BadRequestException('该牌局已结算');
    }

    const config = await this.getConfig();
    const layout = ((session as any).layout || []) as any[];
    const matchedRaw = Array.isArray(dto.matched) ? dto.matched.map((n) => Number(n)) : [];
    const matchedSet = new Set(matchedRaw.filter((n) => Number.isInteger(n) && n >= 0 && n < layout.length));

    // 服务端按 layout 二次校验：只有成对出现的位置才算数
    const byPair = new Map<number, number[]>();
    layout.forEach((l) => {
      const arr = byPair.get(l.pairId) || [];
      arr.push(l.pos);
      byPair.set(l.pairId, arr);
    });
    let pairsMatched = 0;
    byPair.forEach((positions) => {
      if (positions.every((p) => matchedSet.has(p))) pairsMatched++;
    });
    const totalPairs = byPair.size;
    const allMatched = pairsMatched === totalPairs;

    const startedAt = new Date((session as any).started_at).getTime();
    const durationMs = Math.max(
      0,
      this.toNumber(dto.durationMs, Date.now() - startedAt),
    );
    const overTime = durationMs > config.timeLimitSec * 1000 + 3000;

    const won = allMatched && !overTime;
    const status = won ? 'won' : matchedSet.size > 0 ? 'lost' : 'lost';
    const finishedAt = this.now();

    await this.client
      .from('match_game_sessions')
      .update({
        status,
        matched: Array.from(matchedSet),
        moves: Math.max(0, this.toNumber(dto.moves, 0)),
        duration_ms: durationMs,
        finished_at: finishedAt,
      })
      .eq('id', sessionId);

    const today = this.dateKey();
    const usedGlobal = await this.countUserPlays(userId, today);
    const remain = Math.max(0, config.dailyPlayLimit - usedGlobal);

    this.logger.log(
      `消消乐结算 session=${sessionId} user=${userId} status=${status} pairs=${pairsMatched}/${totalPairs} duration=${durationMs}ms overtime=${overTime}`,
    );

    return {
      status,
      won,
      pairs_matched: pairsMatched,
      total_pairs: totalPairs,
      duration_ms: durationMs,
      over_time: overTime,
      finished_at: finishedAt,
      remain_play: remain,
      blindbox_enabled: config.blindboxEnabled,
      mode_hint: config.blindboxEnabled ? 'guaranteed_or_blindbox' : 'guaranteed',
    };
  }

  private async pickGuaranteed(prizeIds: string[]): Promise<any | null> {
    for (const id of prizeIds || []) {
      const { data: prize } = await this.client
        .from('prizes')
        .select('*')
        .eq('id', id)
        .eq('is_active', true)
        .maybeSingle();
      if (!prize) continue;
      if (this.toNumber((prize as any).stock, 0) <= 0) continue;
      const remain = await this.prizeGrant.decrementStock(String(id));
      if (remain >= 0) return { ...(prize as any), stock: remain };
    }
    return null;
  }

  private async pickBlindbox(prizeIds: string[]): Promise<any | null> {
    // 最多重试 5 次，避免概率池被抽空导致空奖
    for (let i = 0; i < 5; i++) {
      const picked = await this.prizeGrant.pickByProbability(prizeIds);
      if (!picked) return null;
      const remain = await this.prizeGrant.decrementStock(String(picked.id));
      if (remain >= 0) return { ...picked, stock: remain };
    }
    return null;
  }

  async draw(sessionId: string, dto: { user_id: string; mode: 'guaranteed' | 'blindbox' }) {
    const userId = String(dto?.user_id || '');
    const mode = dto?.mode === 'blindbox' ? 'blindbox' : 'guaranteed';

    const { data: session } = await this.client
      .from('match_game_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();
    if (!session) throw new NotFoundException('牌局不存在');
    if ((session as any).user_id !== userId) throw new ForbiddenException('无权操作该牌局');
    if ((session as any).status === 'settled') throw new BadRequestException('奖品已领取，请到卡包查看');
    if ((session as any).status !== 'won') throw new BadRequestException('尚未通关，无法领奖');

    const finishedAt = new Date((session as any).finished_at || this.now()).getTime();
    if (Date.now() - finishedAt > SESSION_TTL_MINUTES * 60 * 1000) {
      await this.client
        .from('match_game_sessions')
        .update({ status: 'expired' })
        .eq('id', sessionId);
      throw new BadRequestException('领奖已超时，奖品已退回门店');
    }

    const merchantId = Number((session as any).merchant_id);
    const row = await this.getEnrollRow(merchantId);
    if (!row) throw new BadRequestException('门店活动配置不存在');
    const config = await this.getConfig();

    const guaranteedIds = ((row.guaranteed_prize_ids || []) as string[]).slice();
    const blindboxIds = ((row.blindbox_prize_ids || []) as string[]).slice();

    // 幂等占位：session_id 唯一索引，重复领取会直接失败
    const { error: lockError } = await this.client.from('match_game_draws').insert({
      session_id: sessionId,
      user_id: userId,
      merchant_id: merchantId,
      mode,
      is_fallback: false,
      created_at: this.now(),
    });
    if (lockError) {
      if (String(lockError.message || '').includes('duplicate')) {
        throw new BadRequestException('奖品已领取，请到卡包查看');
      }
      throw new BadRequestException(`领奖失败: ${lockError.message}`);
    }

    let prize: any = null;
    let isFallback = false;
    let usedMode = mode;

    if (mode === 'blindbox' && config.blindboxEnabled && blindboxIds.length) {
      prize = await this.pickBlindbox(blindboxIds);
      if (!prize) {
        if (!config.blindboxFallbackToGuaranteed) {
          await this.client.from('match_game_draws').delete().eq('session_id', sessionId);
          throw new BadRequestException('盲盒奖品已抽完，请稍后再试');
        }
        isFallback = true;
        usedMode = 'guaranteed';
      }
    }

    if (!prize) {
      prize = await this.pickGuaranteed(guaranteedIds);
      if (!prize && blindboxIds.length) {
        prize = await this.pickBlindbox(blindboxIds);
        usedMode = 'blindbox';
      }
    }

    if (!prize) {
      await this.client.from('match_game_draws').delete().eq('session_id', sessionId);
      throw new BadRequestException('奖品已发完，请联系门店');
    }

    const result = await this.prizeGrant.grant({
      userId,
      prize,
      order: null,
      ctx: { merchantId, bizId: sessionId, channel: 'match_game' },
    });

    const prizeName = prize.product_name || prize.name;

    await this.client
      .from('match_game_draws')
      .update({
        mode: usedMode,
        is_fallback: isFallback,
        prize_id: prize.id,
        prize_name: prizeName,
        prize_type: prize.prize_type,
        redemption_code: result?.redemption_code || result?.coupon_code || null,
        refund_amount: this.toNumber(result?.coupon_amount ?? result?.refund_amount, 0),
        refund_status: result?.refund_status || null,
        coupon_id: (result as any)?.coupon_id || null,
      })
      .eq('session_id', sessionId);

    await this.client
      .from('match_game_sessions')
      .update({ status: 'settled' })
      .eq('id', sessionId);

    try {
      await this.notification.notify(userId, 'prize_won', {
        prize_name: prizeName,
        merchant_id: merchantId,
        order_no: sessionId.slice(0, 8).toUpperCase(),
      });
    } catch (e: any) {
      this.logger.warn(`消消乐中奖通知失败 user=${userId}: ${e?.message}`);
    }

    this.logger.log(
      `消消乐领奖 user=${userId} session=${sessionId} mode=${usedMode} fallback=${isFallback} prize=${prizeName}`,
    );

    return {
      ...result,
      mode,
      used_mode: usedMode,
      is_fallback: isFallback,
      prize_name: prizeName,
      prize_type: prize.prize_type,
      merchant_id: merchantId,
      session_id: sessionId,
    };
  }

  // ==================== 记录 / 统计 ====================

  async getRecords(params: { user_id: string; page: number; size: number }) {
    const page = Math.max(1, params.page || 1);
    const size = Math.min(Math.max(params.size || 20, 1), 50);
    const from = (page - 1) * size;

    const { data, count, error } = await this.client
      .from('match_game_draws')
      .select('*', { count: 'exact' })
      .eq('user_id', params.user_id)
      .order('created_at', { ascending: false })
      .range(from, from + size - 1);
    if (error) throw new BadRequestException(`查询记录失败: ${error.message}`);

    const items = (data || []) as any[];
    const merchantIds = Array.from(new Set(items.map((i) => i.merchant_id).filter(Boolean)));
    let merchantMap = new Map<number, any>();
    if (merchantIds.length) {
      const { data: merchants } = await this.client
        .from('merchants')
        .select('id, name, logo, address')
        .in('id', merchantIds);
      merchantMap = new Map(((merchants || []) as any[]).map((m) => [Number(m.id), m]));
    }

    return {
      total: Number(count || 0),
      page,
      size,
      list: items.map((i) => ({
        id: i.id,
        merchant: merchantMap.get(Number(i.merchant_id)) || null,
        mode: i.mode,
        is_fallback: i.is_fallback,
        prize_name: i.prize_name,
        prize_type: i.prize_type,
        redemption_code: i.redemption_code,
        refund_amount: this.toNumber(i.refund_amount, 0),
        created_at: i.created_at,
      })),
    };
  }

  async adminListEnrollments(params: {
    admin_user_id?: string;
    status?: string;
    keyword?: string;
    page: number;
    size: number;
  }) {
    await this.assertAdmin(params.admin_user_id);
    const page = Math.max(1, params.page || 1);
    const size = Math.min(Math.max(params.size || 20, 1), 50);
    const from = (page - 1) * size;

    let query = this.client.from('match_game_merchants').select('*', { count: 'exact' });
    if (params.status && params.status !== 'all') {
      query = query.eq('enroll_status', params.status);
    }
    const { data, count, error } = await query
      .order('enroll_at', { ascending: false, nullsFirst: false })
      .range(from, from + size - 1);
    if (error) throw new BadRequestException(`查询报名失败: ${error.message}`);

    const rows = (data || []) as any[];
    const ids = rows.map((r) => r.merchant_id);
    let merchantMap = new Map<number, any>();
    if (ids.length) {
      const { data: merchants } = await this.client
        .from('merchants')
        .select('id, name, logo, address, phone')
        .in('id', ids);
      merchantMap = new Map(((merchants || []) as any[]).map((m) => [Number(m.id), m]));
    }

    let list = rows.map((r) => ({
      id: r.id,
      merchant: merchantMap.get(Number(r.merchant_id)) || null,
      merchant_id: r.merchant_id,
      enroll_status: r.enroll_status,
      enroll_at: r.enroll_at,
      audit_at: r.audit_at,
      reject_reason: r.reject_reason,
      contact: r.enroll_contact,
      phone: r.enroll_phone,
      note: r.enroll_note,
      enabled: r.enabled,
      guaranteed_count: (r.guaranteed_prize_ids || []).length,
      blindbox_count: (r.blindbox_prize_ids || []).length,
      daily_play_limit: r.daily_play_limit,
    }));

    const kw = (params.keyword || '').trim();
    if (kw) {
      list = list.filter(
        (i) =>
          String(i.merchant?.name || '').includes(kw) ||
          String(i.contact || '').includes(kw) ||
          String(i.phone || '').includes(kw),
      );
    }

    return { total: Number(count || 0), page, size, list };
  }

  async adminAudit(
    id: string,
    dto: { action: 'approve' | 'reject' | 'offline'; reason?: string; admin_user_id?: string },
  ) {
    const admin = await this.assertAdmin(dto?.admin_user_id);
    const { data: row } = await this.client
      .from('match_game_merchants')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (!row) throw new NotFoundException('报名记录不存在');

    if (dto.action === 'approve') {
      const guaranteed = ((row as any).guaranteed_prize_ids || []) as string[];
      const blindbox = ((row as any).blindbox_prize_ids || []) as string[];
      if (!guaranteed.length && !blindbox.length) {
        throw new BadRequestException('该门店尚未配置奖品，请门店配置后再审核通过');
      }
      await this.client
        .from('match_game_merchants')
        .update({
          enroll_status: 'approved',
          enabled: true,
          audit_at: this.now(),
          audit_by: admin.user_id,
          reject_reason: null,
          updated_at: this.now(),
        })
        .eq('id', id);
      this.logger.log(`消消乐报名通过 merchant=${(row as any).merchant_id} by=${admin.user_id}`);
      return { enroll_status: 'approved', enabled: true };
    }

    if (dto.action === 'reject') {
      await this.client
        .from('match_game_merchants')
        .update({
          enroll_status: 'rejected',
          audit_at: this.now(),
          audit_by: admin.user_id,
          reject_reason: (dto.reason || '').slice(0, 255) || '奖品配置不符合要求',
          updated_at: this.now(),
        })
        .eq('id', id);
      return { enroll_status: 'rejected' };
    }

    await this.client
      .from('match_game_merchants')
      .update({ enabled: false, updated_at: this.now() })
      .eq('id', id);
    return { enabled: false };
  }

  async adminStats(adminUserId?: string) {
    await this.assertAdmin(adminUserId);

    const { count: enrollCount } = await this.client
      .from('match_game_merchants')
      .select('id', { count: 'exact', head: true })
      .eq('enroll_status', 'approved');
    const { count: pendingCount } = await this.client
      .from('match_game_merchants')
      .select('id', { count: 'exact', head: true })
      .eq('enroll_status', 'pending');
    const { count: sessionCount } = await this.client
      .from('match_game_sessions')
      .select('id', { count: 'exact', head: true });
    const { count: winCount } = await this.client
      .from('match_game_sessions')
      .select('id', { count: 'exact', head: true })
      .in('status', ['won', 'settled']);
    const { count: drawCount } = await this.client
      .from('match_game_draws')
      .select('id', { count: 'exact', head: true });

    return {
      approved_merchants: Number(enrollCount || 0),
      pending_merchants: Number(pendingCount || 0),
      sessions: Number(sessionCount || 0),
      wins: Number(winCount || 0),
      draws: Number(drawCount || 0),
      win_rate:
        Number(sessionCount || 0) > 0
          ? Math.round((Number(winCount || 0) / Number(sessionCount || 1)) * 100)
          : 0,
    };
  }
}
