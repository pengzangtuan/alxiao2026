import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import * as crypto from 'crypto';
import {
  MatchGamePrizeService,
  MatchGameMode,
  GrantResult,
} from './prize-grant.service';
import {
  ENGINE_VERSION,
  GameState,
  Move,
  replay,
} from './engine/match-game-engine';

/** 关卡难度：步数收紧、目标变多/变高、后期加色，一关比一关难 */
export interface MatchGameLevel {
  level: number;
  name: string;
  boardRows: number;
  boardCols: number;
  colorCount: number;
  moveLimit: number;
  targetCount: number;
  needBase: number;
  needRange: number;
  rewardTag: string;
}

export interface MatchGameConfig {
  enabled: boolean;
  boardRows: number;
  boardCols: number;
  colorCount: number;
  moveLimit: number;
  dailyPlayLimit: number;
  engineVer: string;
  levels: MatchGameLevel[];
}

export const MAX_MATCH_GAME_LEVEL = 5;

/**
 * 五级难度：Lv1 好上手，越往后越吃规划，给玩家「再试一关」的动机
 * 贪婪策略压测通关率：Lv1 ≈100% / Lv2 ≈97% / Lv3 ≈75% / Lv4 ≈53% / Lv5 ≈28%
 */
export const DEFAULT_MATCH_GAME_LEVELS: MatchGameLevel[] = [
  {
    level: 1,
    name: '轻松入门',
    boardRows: 7,
    boardCols: 7,
    colorCount: 4,
    moveLimit: 30,
    targetCount: 2,
    needBase: 24,
    needRange: 6,
    rewardTag: '热身局，熟悉棋盘基本都能过关',
  },
  {
    level: 2,
    name: '小试身手',
    boardRows: 7,
    boardCols: 7,
    colorCount: 4,
    moveLimit: 28,
    targetCount: 3,
    needBase: 52,
    needRange: 8,
    rewardTag: '三个收集目标，开始要挑颜色',
  },
  {
    level: 3,
    name: '渐入佳境',
    boardRows: 7,
    boardCols: 7,
    colorCount: 4,
    moveLimit: 24,
    targetCount: 3,
    needBase: 66,
    needRange: 8,
    rewardTag: '目标拉高，连锁才够用',
  },
  {
    level: 4,
    name: '高手过招',
    boardRows: 7,
    boardCols: 7,
    colorCount: 4,
    moveLimit: 23,
    targetCount: 3,
    needBase: 72,
    needRange: 8,
    rewardTag: '步数收紧，每次交换都要算',
  },
  {
    level: 5,
    name: '挑战极限',
    boardRows: 7,
    boardCols: 7,
    colorCount: 5,
    moveLimit: 26,
    targetCount: 2,
    needBase: 36,
    needRange: 12,
    rewardTag: '五色上阵，通关就是高手',
  },
];

export const DEFAULT_MATCH_GAME_CONFIG: MatchGameConfig = {
  enabled: true,
  boardRows: 7,
  boardCols: 7,
  colorCount: 4,
  moveLimit: 22,
  dailyPlayLimit: 3,
  engineVer: ENGINE_VERSION,
  levels: DEFAULT_MATCH_GAME_LEVELS,
};

/**
 * 默认色板：5 种互不相同的棋子（蓝/红/绿/紫/橙），与前端 src/lib/match-game/tiles.ts 严格对齐。
 * 素材中没有第 6 种颜色，不能重复用图，否则收集目标会出现两个一模一样的图标。
 */
export const TILE_COLORS = [
  { color: 0, key: 'hippo', name: '河马', primary: '#2563EB' },
  { color: 1, key: 'fox', name: '狐狸', primary: '#EF4444' },
  { color: 2, key: 'frog', name: '青蛙', primary: '#22C55E' },
  { color: 3, key: 'octopus', name: '章鱼', primary: '#7C3AED' },
  { color: 4, key: 'panda', name: '熊猫', primary: '#F97316' },
];

@Injectable()
export class MatchGameService {
  private readonly logger = new Logger(MatchGameService.name);
  private supabase = getSupabaseClient();

  constructor(private readonly prizeService: MatchGamePrizeService) {}

  private todayKey(): string {
    const now = new Date();
    const bj = new Date(now.getTime() + 8 * 3600 * 1000);
    return bj.toISOString().slice(0, 10);
  }

  async getConfig(): Promise<MatchGameConfig> {
    const { data } = await this.supabase.from('match_game_config').select('config').eq('id', 1).maybeSingle();
    const raw = ((data as any)?.config || {}) as Partial<MatchGameConfig>;
    const merged = { ...DEFAULT_MATCH_GAME_CONFIG, ...raw };
    merged.levels = this.normalizeLevels(raw.levels);
    return merged;
  }

  /** 关卡参数归一化：缺项用默认值补齐，始终保证 5 级且逐级递增 */
  private normalizeLevels(input?: MatchGameLevel[]): MatchGameLevel[] {
    const list = Array.isArray(input) ? input : [];
    return DEFAULT_MATCH_GAME_LEVELS.map((base) => {
      const hit = list.find((item) => Number(item?.level) === base.level) || ({} as Partial<MatchGameLevel>);
      return {
        level: base.level,
        name: hit.name || base.name,
        boardRows: Math.max(5, Math.min(10, Number(hit.boardRows) || base.boardRows)),
        boardCols: Math.max(5, Math.min(10, Number(hit.boardCols) || base.boardCols)),
        colorCount: Number(hit.colorCount || base.colorCount) === 5 ? 5 : 4,
        moveLimit: Math.max(10, Math.min(60, Number(hit.moveLimit) || base.moveLimit)),
        targetCount: Math.max(1, Math.min(4, Number(hit.targetCount) || base.targetCount)),
        needBase: Math.max(5, Math.min(80, Number(hit.needBase) || base.needBase)),
        needRange: Math.max(1, Math.min(30, Number(hit.needRange) || base.needRange)),
        rewardTag: hit.rewardTag || base.rewardTag,
      };
    });
  }

  /** 平台端：更新全局参数 */
  async updateConfig(patch: Partial<MatchGameConfig>): Promise<MatchGameConfig> {
    const current = await this.getConfig();
    const next: MatchGameConfig = { ...current, ...patch };
    next.boardRows = Math.max(4, Math.min(10, Number(next.boardRows) || 7));
    next.boardCols = Math.max(4, Math.min(10, Number(next.boardCols) || 7));
    // 规格书 11.4：6 色前置条件不满足（橙/红易混），后台只开放 4、5 两档
    next.colorCount = Number(next.colorCount) === 5 ? 5 : 4;
    next.moveLimit = Math.max(8, Math.min(60, Number(next.moveLimit) || 22));
    next.dailyPlayLimit = Math.max(0, Math.min(20, Number(next.dailyPlayLimit) ?? 3));
    next.enabled = !!next.enabled;
    next.levels = this.normalizeLevels(next.levels);
    delete (next as any).engineVer;
    const { error } = await this.supabase
      .from('match_game_config')
      .upsert({ id: 1, config: next, updated_at: new Date().toISOString() }, { onConflict: 'id' });
    if (error) throw new Error(`保存消消乐配置失败: ${error.message}`);
    return { ...next, engineVer: ENGINE_VERSION };
  }

  private async loadActiveMerchants() {
    const { data, error } = await this.supabase
      .from('match_game_merchants')
      .select('*')
      .eq('enroll_status', 'approved')
      .eq('enabled', true);
    if (error) throw new Error(`查询消消乐门店失败: ${error.message}`);
    return (data || []) as any[];
  }

  /** 判断奖品池里是否还有库存 */
  private async poolHasStock(poolIds: string[]): Promise<boolean> {
    const ids = (poolIds || []).filter(Boolean);
    if (!ids.length) return false;
    const { data } = await this.supabase.from('prizes').select('id, stock, is_active').in('id', ids).eq('is_active', true);
    return (data || []).some((p: any) => Number(p.stock) > 0);
  }

  private async loadPrizeMap(ids: string[]) {
    const list = (ids || []).filter(Boolean);
    if (!list.length) return new Map<string, any>();
    const { data } = await this.supabase.from('prizes').select('id, name, image_url, product_name, prize_type, stock').in('id', list);
    return new Map<string, any>((data || []).map((p: any) => [String(p.id), p]));
  }

  private async countTodaySessions(userId: string, merchantId?: number): Promise<number> {
    let query = this.supabase
      .from('match_game_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('date_key', this.todayKey())
      .neq('status', 'abandoned');
    if (merchantId !== undefined) query = query.eq('merchant_id', merchantId);
    const { count } = await query;
    return Number(count) || 0;
  }

  /** C 端：可玩门店列表（未报名 / 无库存的门店绝不出现） */
  async listMerchants(userId?: string) {
    const config = await this.getConfig();
    const rows = await this.loadActiveMerchants();
    const list: any[] = [];
    let usedToday = 0;
    if (userId) usedToday = await this.countTodaySessions(userId);

    for (const row of rows) {
      const guaranteed: string[] = Array.isArray(row.guaranteed_prize_ids) ? row.guaranteed_prize_ids : [];
      const blindbox: string[] = Array.isArray(row.blindbox_prize_ids) ? row.blindbox_prize_ids : [];
      const hasStock = (await this.poolHasStock(guaranteed)) || (await this.poolHasStock(blindbox));
      if (!hasStock) continue;

      const { data: merchant } = await this.supabase
        .from('merchants')
        .select('id, name, logo, address, category')
        .eq('id', row.merchant_id)
        .maybeSingle();
      if (!merchant) continue;

      const merchantUsed = userId ? await this.countTodaySessions(userId, Number(row.merchant_id)) : 0;
      const merchantLimit = Number(row.daily_play_limit) || 1;
      const remainByMerchant = Math.max(0, merchantLimit - merchantUsed);
      const remainByGlobal = Math.max(0, config.dailyPlayLimit - usedToday);
      const remainToday = Math.min(remainByMerchant, remainByGlobal);

      const prizeMap = await this.loadPrizeMap([...guaranteed, ...blindbox]);
      const topPrizeId = guaranteed.find(id => (Number(prizeMap.get(String(id))?.stock) || 0) > 0) || blindbox[0];
      const topPrize = prizeMap.get(String(topPrizeId));

      list.push({
        merchantId: Number(row.merchant_id),
        name: (merchant as any).name,
        logo: row.logo_image_url || (merchant as any).logo || null,
        address: (merchant as any).address || '',
        category: (merchant as any).category || '',
        distance: null,
        remainToday,
        dailyPlayLimit: merchantLimit,
        prizeCount: guaranteed.length + blindbox.length,
        topPrize: topPrize ? { name: topPrize.product_name || topPrize.name, imageUrl: topPrize.image_url } : null,
      });
    }

    return {
      config,
      balance: { usedToday, remainToday: Math.max(0, config.dailyPlayLimit - usedToday), dailyPlayLimit: config.dailyPlayLimit },
      progress: userId ? await this.getProgress(userId) : null,
      list,
      tiles: TILE_COLORS.slice(0, config.colorCount),
    };
  }

  /** C 端：门店详情 + 奖品预览 */
  async getMerchantDetail(merchantId: number, userId?: string) {
    const { data: row } = await this.supabase
      .from('match_game_merchants')
      .select('*')
      .eq('merchant_id', merchantId)
      .maybeSingle();
    if (!row) throw new NotFoundException('该门店暂未参加消消乐');
    const { data: merchant } = await this.supabase
      .from('merchants')
      .select('id, name, logo, address, category, phone, business_hours')
      .eq('id', merchantId)
      .maybeSingle();
    if (!merchant) throw new NotFoundException('门店不存在');

    const guaranteed: string[] = Array.isArray((row as any).guaranteed_prize_ids) ? (row as any).guaranteed_prize_ids : [];
    const blindbox: string[] = Array.isArray((row as any).blindbox_prize_ids) ? (row as any).blindbox_prize_ids : [];
    const map = await this.loadPrizeMap([...guaranteed, ...blindbox]);
    const config = await this.getConfig();
    const usedToday = userId ? await this.countTodaySessions(userId) : 0;
    const merchantUsed = userId ? await this.countTodaySessions(userId, merchantId) : 0;

    return {
      merchant: { ...(merchant as any), logo: (row as any).logo_image_url || (merchant as any).logo },
      config,
      tiles: TILE_COLORS.slice(0, config.colorCount),
      remainToday: Math.max(
        0,
        Math.min(
          (Number((row as any).daily_play_limit) || 1) - merchantUsed,
          config.dailyPlayLimit - usedToday,
        ),
      ),
      guaranteed: guaranteed.map(id => map.get(String(id))).filter(Boolean),
      blindbox: blindbox.map(id => map.get(String(id))).filter(Boolean),
      enrollStatus: (row as any).enroll_status,
    };
  }

  /** 生成目标：从参与颜色里挑 2 种，各 22-30 个 */
  private buildTargets(level: MatchGameLevel, seed: number) {
    const colorCount = level.colorCount;
    const rngColors: number[] = [];
    for (let i = 0; i < colorCount; i++) rngColors.push(i);
    for (let i = rngColors.length - 1; i > 0; i--) {
      const j = Math.abs(seed + i * 31) % (i + 1);
      const t = rngColors[i];
      rngColors[i] = rngColors[j];
      rngColors[j] = t;
    }
    const picked = rngColors.slice(0, Math.min(level.targetCount, rngColors.length));
    return picked.map((color, idx) => ({
      color,
      need: level.needBase + (Math.abs(seed >> (idx + 1)) % level.needRange),
      got: 0,
    }));
  }

  /** C 端：玩家关卡进度（未通关过为 0，解锁到 maxLevel + 1，最多 5 级） */
  async getProgress(userId: string) {
    const config = await this.getConfig();
    let row: any = null;
    if (userId) {
      const { data } = await this.supabase.from('match_game_progress').select('*').eq('user_id', userId).maybeSingle();
      row = data;
    }
    const maxLevel = Math.min(MAX_MATCH_GAME_LEVEL, Number(row?.max_level) || 0);
    const maxUnlocked = Math.min(MAX_MATCH_GAME_LEVEL, maxLevel + 1);
    return {
      maxLevel,
      maxUnlocked,
      totalClears: Number(row?.total_clears) || 0,
      currentLevel: maxUnlocked,
      maxLevelCount: MAX_MATCH_GAME_LEVEL,
      levels: config.levels.map((l) => ({
        level: l.level,
        name: l.name,
        rewardTag: l.rewardTag,
        moveLimit: l.moveLimit,
        colorCount: l.colorCount,
        targetCount: l.targetCount,
        cleared: l.level <= maxLevel,
        unlocked: l.level <= maxUnlocked,
      })),
    };
  }

  /** 通关后推进关卡进度 */
  private async advanceProgress(userId: string, level: number, cleared: number) {
    const { data } = await this.supabase.from('match_game_progress').select('*').eq('user_id', userId).maybeSingle();
    const row = data as any;
    const nextMax = Math.max(Number(row?.max_level) || 0, Math.min(MAX_MATCH_GAME_LEVEL, Number(level) || 1));
    await this.supabase.from('match_game_progress').upsert(
      {
        user_id: userId,
        max_level: nextMax,
        total_clears: (Number(row?.total_clears) || 0) + Math.max(0, Number(cleared) || 0),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );
    return nextMax;
  }

  /** C 端：开局。不返回棋盘，棋盘由客户端用 seed 本地生成 */
  async createSession(userId: string, merchantId: number, level?: number) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    const config = await this.getConfig();
    if (!config.enabled) throw new BadRequestException('消消乐活动暂未开启');

    const { data: row } = await this.supabase
      .from('match_game_merchants')
      .select('*')
      .eq('merchant_id', merchantId)
      .eq('enroll_status', 'approved')
      .eq('enabled', true)
      .maybeSingle();
    if (!row) throw new BadRequestException('该门店暂未参加消消乐');

    const guaranteed: string[] = Array.isArray((row as any).guaranteed_prize_ids) ? (row as any).guaranteed_prize_ids : [];
    const blindbox: string[] = Array.isArray((row as any).blindbox_prize_ids) ? (row as any).blindbox_prize_ids : [];
    if (!(await this.poolHasStock(guaranteed)) && !(await this.poolHasStock(blindbox))) {
      throw new BadRequestException('该门店奖品已发完，去看看其他门店吧');
    }

    const usedToday = await this.countTodaySessions(userId);
    if (usedToday >= config.dailyPlayLimit) throw new BadRequestException('今日游玩次数已用完，明天再来');
    const usedByMerchant = await this.countTodaySessions(userId, merchantId);
    const merchantLimit = Number((row as any).daily_play_limit) || 1;
    if (usedByMerchant >= merchantLimit) throw new BadRequestException('这家店的今日次数已用完');

    // 同一用户同时只能有 1 个 playing 会话：先把残留会话置为 expired
    await this.supabase
      .from('match_game_sessions')
      .update({ status: 'expired', finished_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('status', 'playing');

    // 关卡：只能挑战已解锁的关卡（最高 maxLevel + 1，最多 5 级），传超了自动回落
    const progress = await this.getProgress(userId);
    const requested = Number(level) || progress.maxUnlocked;
    const levelNo = Math.max(1, Math.min(requested, progress.maxUnlocked));
    const levelInfo = config.levels.find((item) => item.level === levelNo) || config.levels[0];

    const seed = crypto.randomInt(1, 2147483647);
    const targets = this.buildTargets(levelInfo, seed);
    const engineCfg = {
      rows: levelInfo.boardRows,
      cols: levelInfo.boardCols,
      colorCount: levelInfo.colorCount,
      moveLimit: levelInfo.moveLimit,
      targetSpec: targets.map(t => ({ color: t.color, need: t.need })),
    };

    const { data: session, error } = await this.supabase
      .from('match_game_sessions')
      .insert({
        user_id: userId,
        merchant_id: merchantId,
        status: 'playing',
        seed,
        engine_ver: ENGINE_VERSION,
        level: levelInfo.level,
        move_limit: levelInfo.moveLimit,
        moves_left: levelInfo.moveLimit,
        score: 0,
        targets,
        move_log: [],
        engine_cfg: engineCfg,
        date_key: this.todayKey(),
      })
      .select('id')
      .maybeSingle();
    if (error) throw new Error(`创建对局失败: ${error.message}`);

    return {
      sessionId: (session as any).id,
      seed,
      rows: levelInfo.boardRows,
      cols: levelInfo.boardCols,
      colorCount: levelInfo.colorCount,
      moveLimit: levelInfo.moveLimit,
      targets,
      tiles: TILE_COLORS.slice(0, levelInfo.colorCount),
      engineVer: ENGINE_VERSION,
      merchantId,
      level: levelInfo.level,
      levelName: levelInfo.name,
      rewardTag: levelInfo.rewardTag,
      maxUnlocked: progress.maxUnlocked,
      nextLevel: Math.min(MAX_MATCH_GAME_LEVEL, levelInfo.level + 1),
      isMaxLevel: levelInfo.level >= MAX_MATCH_GAME_LEVEL,
    };
  }

  /** C 端：结算（服务端用 seed + 操作序列重放，客户端上报值只作参考） */
  async settleSession(sessionId: string, body: {
    user_id: string;
    moves: Move[];
    claimedScore?: number;
    claimedStatus?: string;
    durationMs?: number;
  }) {
    const { data: session } = await this.supabase.from('match_game_sessions').select('*').eq('id', sessionId).maybeSingle();
    if (!session) throw new NotFoundException('对局不存在');
    const row = session as any;
    if (body.user_id && row.user_id !== body.user_id) throw new BadRequestException('无权操作该对局');
    if (row.status !== 'playing') throw new BadRequestException('该对局已结算');

    const moves: Move[] = Array.isArray(body.moves) ? body.moves.map(m => ({ r1: Number(m.r1), c1: Number(m.c1), r2: Number(m.r2), c2: Number(m.c2) })) : [];
    const cfg = row.engine_cfg || {};
    const result = replay(
      Number(row.seed),
      moves,
      {
        rows: Number(cfg.rows) || 7,
        cols: Number(cfg.cols) || 7,
        colorCount: Number(cfg.colorCount) || 4,
        moveLimit: Number(cfg.moveLimit) || Number(row.move_limit),
        targetSpec: (Array.isArray(row.targets) ? row.targets : []).map((t: any) => ({ color: Number(t.color), need: Number(t.need) })),
      },
    );

    if (!result.ok) {
      this.logger.warn(`消消乐重放拒绝 session=${sessionId} error=${result.error} user=${row.user_id}`);
      throw new BadRequestException(
        result.error === 'too_many_moves' ? '操作步数异常' : '对局校验未通过，请重新开始一局',
      );
    }

    const state: GameState = result.state;
    const status = state.status === 'won' ? 'won' : 'lost';
    const durationMs = Math.min(Math.max(0, Number(body.durationMs) || 0), 30 * 60 * 1000);
    const claimedScore = Number(body.claimedScore) || 0;
    if (claimedScore && Math.abs(claimedScore - state.score) > state.score * 0.05 + 1) {
      this.logger.warn(`消消乐 score 上报偏差 session=${sessionId} claimed=${claimedScore} real=${state.score}`);
    }

    await this.supabase
      .from('match_game_sessions')
      .update({
        status,
        score: state.score,
        moves_left: state.movesLeft,
        targets: state.targets,
        move_log: moves,
        finished_at: new Date().toISOString(),
        duration_ms: durationMs,
      })
      .eq('id', sessionId);

    const cleared = state.targets.reduce((sum, t) => sum + t.got, 0);
    const currentLevel = Number(row.level) || 1;
    let maxLevel: number | null = null;
    if (status === 'won') {
      maxLevel = await this.advanceProgress(row.user_id, currentLevel, cleared);
    }

    return {
      status,
      score: state.score,
      movesLeft: state.movesLeft,
      moveLimit: state.moveLimit,
      targets: state.targets,
      cleared,
      level: currentLevel,
      maxLevel,
      nextLevel: Math.min(MAX_MATCH_GAME_LEVEL, currentLevel + 1),
      isMaxLevel: currentLevel >= MAX_MATCH_GAME_LEVEL,
      levelUp: status === 'won' && currentLevel >= (Number(maxLevel) || 0) && currentLevel < MAX_MATCH_GAME_LEVEL,
      engineVer: ENGINE_VERSION,
    };
  }

  /** C 端：领奖（必得 / 盲盒二选一） */
  async drawPrize(sessionId: string, body: { user_id: string; mode?: MatchGameMode }) {
    const { data: session } = await this.supabase.from('match_game_sessions').select('*').eq('id', sessionId).maybeSingle();
    if (!session) throw new NotFoundException('对局不存在');
    const row = session as any;
    if (body.user_id && row.user_id !== body.user_id) throw new BadRequestException('无权操作该对局');

    // 幂等：已领过奖直接返回既有记录
    const { data: existing } = await this.supabase.from('match_game_draws').select('*').eq('session_id', sessionId).maybeSingle();
    if (existing) {
      const e = existing as any;
      return {
        is_winner: true,
        mode: e.mode,
        is_fallback: !!e.is_fallback,
        prize_id: e.prize_id,
        prize_name: e.prize_name,
        prize_type: e.prize_type,
        redemption_code: e.redemption_code,
        refund_amount: Number(e.refund_amount) || 0,
        refund_status: e.refund_status,
        duplicate: true,
      };
    }

    if (row.status !== 'won') throw new BadRequestException('本局未通关，无法领奖');

    const merchantId = Number(row.merchant_id);
    const { data: cfgRow } = await this.supabase
      .from('match_game_merchants')
      .select('*')
      .eq('merchant_id', merchantId)
      .maybeSingle();
    if (!cfgRow) throw new BadRequestException('门店活动配置不存在');
    const guaranteed: string[] = Array.isArray((cfgRow as any).guaranteed_prize_ids) ? (cfgRow as any).guaranteed_prize_ids : [];
    const blindbox: string[] = Array.isArray((cfgRow as any).blindbox_prize_ids) ? (cfgRow as any).blindbox_prize_ids : [];

    const mode: MatchGameMode = body.mode === 'blindbox' ? 'blindbox' : 'guaranteed';
    let prize: any = null;
    let isFallback = false;
    if (mode === 'guaranteed') {
      prize = await this.prizeService.pickGuaranteed(guaranteed);
      if (!prize) {
        // 必得池被抢空 → 自动降级到盲盒池
        const res = await this.prizeService.pickBlindbox(blindbox, []);
        prize = res.prize;
      }
    } else {
      const res = await this.prizeService.pickBlindbox(blindbox, guaranteed);
      prize = res.prize;
      isFallback = res.isFallback;
    }

    if (!prize) {
      // 全部奖品发完：本局作废并退还游玩次数（会话标 abandoned 不计入今日次数）
      await this.supabase
        .from('match_game_sessions')
        .update({ status: 'abandoned', finished_at: new Date().toISOString() })
        .eq('id', sessionId);
      return {
        is_winner: false,
        mode,
        is_fallback: false,
        prize_id: null,
        prize_name: '',
        prize_type: null,
        redemption_code: '',
        refund_amount: 0,
        refund_status: null,
        refunded: true,
        message: '奖品刚被抢空，已退还本次游玩次数',
      };
    }

    const grant: GrantResult = await this.prizeService.grant(
      row.user_id,
      prize,
      { merchantId, sessionId, mode },
      { isFallback },
    );

    if (!grant.is_winner) {
      throw new BadRequestException('奖品发放失败，请稍后重试');
    }

    const { error: drawError } = await this.supabase.from('match_game_draws').insert({
      session_id: sessionId,
      user_id: row.user_id,
      merchant_id: merchantId,
      mode,
      is_fallback: isFallback,
      prize_id: grant.prize_id,
      prize_name: grant.prize_name,
      prize_type: grant.prize_type,
      redemption_code: grant.redemption_code,
      refund_amount: grant.refund_amount,
      refund_status: grant.refund_status,
      coupon_id: grant.coupon_id || null,
    });
    if (drawError) {
      // 并发重复领奖：唯一约束拦截，返回已发结果
      if (String(drawError.code) === '23505') {
        const { data: dup } = await this.supabase.from('match_game_draws').select('*').eq('session_id', sessionId).maybeSingle();
        const d = dup as any;
        if (d) {
          return {
            is_winner: true,
            mode: d.mode,
            is_fallback: !!d.is_fallback,
            prize_id: d.prize_id,
            prize_name: d.prize_name,
            prize_type: d.prize_type,
            redemption_code: d.redemption_code,
            refund_status: d.refund_status,
            refund_amount: Number(d.refund_amount) || 0,
            duplicate: true,
          };
        }
      }
      throw new Error(`保存领奖记录失败: ${drawError.message}`);
    }

    const { data: merchant } = await this.supabase.from('merchants').select('name').eq('id', merchantId).maybeSingle();
    await this.supabase
      .from('match_game_sessions')
      .update({ status: 'settled' })
      .eq('id', sessionId);

    return {
      ...grant,
      mode,
      merchantName: (merchant as any)?.name || '',
    };
  }

  async abandonSession(sessionId: string, userId?: string) {
    const { data: session } = await this.supabase.from('match_game_sessions').select('id, user_id, status').eq('id', sessionId).maybeSingle();
    if (!session) throw new NotFoundException('对局不存在');
    if (userId && (session as any).user_id !== userId) throw new BadRequestException('无权操作该对局');
    if ((session as any).status !== 'playing') return { abandoned: false };
    await this.supabase
      .from('match_game_sessions')
      .update({ status: 'abandoned', finished_at: new Date().toISOString() })
      .eq('id', sessionId);
    return { abandoned: true };
  }

  /** C 端：我的中奖记录 */
  async getRecords(userId: string, page = 1, size = 20) {
    const from = (Math.max(1, page) - 1) * size;
    const { data, count } = await this.supabase
      .from('match_game_draws')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(from, from + size - 1);
    const rows = (data || []) as any[];
    const merchantIds = Array.from(new Set(rows.map(r => Number(r.merchant_id))));
    const map = new Map<number, string>();
    if (merchantIds.length) {
      const { data: merchants } = await this.supabase.from('merchants').select('id, name').in('id', merchantIds);
      (merchants || []).forEach((m: any) => map.set(Number(m.id), m.name));
    }
    return {
      total: Number(count) || 0,
      list: rows.map(r => ({
        id: r.id,
        prizeName: r.prize_name,
        prizeType: r.prize_type,
        redemptionCode: r.redemption_code,
        mode: r.mode,
        merchantId: Number(r.merchant_id),
        merchantName: map.get(Number(r.merchant_id)) || '',
        createdAt: r.created_at,
      })),
    };
  }

  /** C 端：规则 + 奖品概率公示 */
  async getRules() {
    const config = await this.getConfig();
    const rows = await this.loadActiveMerchants();
    const allIds = new Set<string>();
    rows.forEach(row => {
      (Array.isArray(row.guaranteed_prize_ids) ? row.guaranteed_prize_ids : []).forEach((id: string) => allIds.add(id));
      (Array.isArray(row.blindbox_prize_ids) ? row.blindbox_prize_ids : []).forEach((id: string) => allIds.add(id));
    });
    const { data: prizes } = await this.supabase
      .from('prizes')
      .select('id, name, product_name, prize_type, probability, image_url')
      .in('id', Array.from(allIds).length ? Array.from(allIds) : ['-']);
    return {
      config,
      tiles: TILE_COLORS.slice(0, config.colorCount),
      prizes: (prizes || []).map((p: any) => ({
        id: p.id,
        name: p.product_name || p.name,
        prizeType: p.prize_type,
        probability: Number(p.probability) || 0,
        imageUrl: p.image_url,
      })),
      steps: [
        '选一家正在玩消消乐的门店，点「开始游戏」',
        '在步数用完前，把 3 个及以上相同小动物连成一线消除',
        '集齐顶部两种小动物的目标数量即通关',
        '通关后二选一：直接领必得奖，或开盲盒冲大奖（盲盒空了自动回落必得奖）',
        '奖品到账后凭核销码到店核销，优惠券自动进券包',
      ],
    };
  }
}
