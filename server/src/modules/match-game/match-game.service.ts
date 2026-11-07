import { BadRequestException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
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
  GameAction,
  replay,
} from './engine/match-game-engine';
import {
  RESCUE_ENGINE_VERSION,
  createRng,
  createRescueState,
  normalizeRescueConfig,
  replayRescue,
  DEFAULT_RESCUE_LEVELS,
} from './engine/rescue-engine';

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

/** 全局难度档位：后台 3 档，整体作用于 5 个关卡（高于关卡默认难度） */
export type MatchGameDifficulty = 'easy' | 'normal' | 'hard';

export interface MatchGameConfig {
  enabled: boolean;
  /** 解救团团实时防守游戏活动开关 */
  rescueEnabled: boolean;
  /** 后台选设的难度档位：简单 / 标准 / 困难 */
  difficulty: MatchGameDifficulty;
  dailyPlayLimit: number;
  engineVer: string;
  levels: MatchGameLevel[];
  /** 衍生字段：应用难度后第 1 关参数，供前端颜色预览与兼容展示 */
  boardRows: number;
  boardCols: number;
  colorCount: number;
  moveLimit: number;
}

export const MAX_MATCH_GAME_LEVEL = 5;
/** 每天通过分享助力最多可额外增加的游玩次数 */
export const MAX_SHARE_BONUS = 3;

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
  rescueEnabled: true,
  difficulty: 'normal',
  dailyPlayLimit: 3,
  engineVer: ENGINE_VERSION,
  levels: DEFAULT_MATCH_GAME_LEVELS,
  boardRows: 7,
  boardCols: 7,
  colorCount: 4,
  moveLimit: 30,
};

/** 后台难度档位选项（3 档） */
export const MATCH_GAME_DIFFICULTY_OPTIONS: {
  value: MatchGameDifficulty;
  label: string;
  description: string;
}[] = [
  { value: 'easy', label: '简单', description: '步数更充裕、目标更少，适合新手引流' },
  { value: 'normal', label: '标准', description: '系统推荐，5 关难度均衡递增' },
  { value: 'hard', label: '困难', description: '步数收紧、目标更多，适合进阶挑战' },
];

/** 难度档位整体作用于系统设计的 5 个关卡：简单档更宽松、困难档更严格 */
export function applyMatchGameDifficulty(
  levels: MatchGameLevel[],
  difficulty: MatchGameDifficulty,
): MatchGameLevel[] {
  return levels.map((lv) => {
    if (difficulty === 'normal') return { ...lv };
    if (difficulty === 'easy') {
      return {
        ...lv,
        moveLimit: lv.moveLimit + 4,
        colorCount: Math.max(4, lv.colorCount - 1),
        needBase: Math.round(lv.needBase * 0.8),
        needRange: Math.round(lv.needRange * 0.8),
      };
    }
    return {
      ...lv,
      moveLimit: Math.max(10, lv.moveLimit - 3),
      colorCount: Math.min(5, lv.colorCount + 1),
      needBase: Math.round(lv.needBase * 1.25),
      needRange: Math.round(lv.needRange * 1.25),
    };
  });
}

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
    // 难度档位归一化（仅 3 档合法）
    merged.difficulty = (['easy', 'normal', 'hard'].includes(merged.difficulty as string)
      ? merged.difficulty
      : 'normal') as MatchGameDifficulty;
    merged.dailyPlayLimit = Math.max(0, Math.min(20, Number(merged.dailyPlayLimit) ?? 3));
    merged.enabled = !!merged.enabled;
    merged.rescueEnabled = !!merged.rescueEnabled;
    // 关卡参数由系统设计的 5 关基准 + 难度档位推导，不读取历史手动 levels
    merged.levels = applyMatchGameDifficulty(
      DEFAULT_MATCH_GAME_LEVELS.map((l) => ({ ...l })),
      merged.difficulty,
    );
    // 衍生字段：第 1 关参数，供前端颜色预览 / 兼容展示
    const first = merged.levels[0];
    merged.boardRows = first.boardRows;
    merged.boardCols = first.boardCols;
    merged.colorCount = first.colorCount;
    merged.moveLimit = first.moveLimit;
    return merged;
  }

  /** 平台端：更新全局参数（仅难度档位 + 每日次数，5 个关卡参数由系统设计） */
  async updateConfig(patch: Partial<MatchGameConfig>): Promise<MatchGameConfig> {
    const current = await this.getConfig();
    const next: MatchGameConfig = { ...current, ...patch };
    next.difficulty = (['easy', 'normal', 'hard'].includes(next.difficulty as string)
      ? next.difficulty
      : current.difficulty) as MatchGameDifficulty;
    next.dailyPlayLimit = Math.max(0, Math.min(20, Number(next.dailyPlayLimit) ?? 3));
    next.enabled = !!next.enabled;
    next.rescueEnabled = !!next.rescueEnabled;
    // 关卡参数由系统设计的 5 关基准 + 难度档位推导，不接受前端传入的 levels
    next.levels = applyMatchGameDifficulty(
      DEFAULT_MATCH_GAME_LEVELS.map((l) => ({ ...l })),
      next.difficulty,
    );
    // 衍生字段同步（第 1 关参数）
    const first = next.levels[0];
    next.boardRows = first.boardRows;
    next.boardCols = first.boardCols;
    next.colorCount = first.colorCount;
    next.moveLimit = first.moveLimit;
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
    const { data } = await this.supabase
      .from('prizes')
      .select('id, name, image_url, product_name, prize_type, stock, discount_rate, is_active')
      .in('id', list);
    return new Map<string, any>((data || []).map((p: any) => [String(p.id), p]));
  }

  /**
   * 次数口径：只有「开始 / 失败后继续」才消耗 1 次，过关直接进下一关不消耗。
   * 每次真正开局都会写一条 match_game_plays 记录，便于按天统计。
   */
  private async countTodayPlays(userId: string, merchantId?: number): Promise<number> {
    let query = this.supabase
      .from('match_game_plays')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('day_key', this.todayKey());
    if (merchantId !== undefined) query = query.eq('merchant_id', merchantId);
    const { count } = await query;
    return Number(count) || 0;
  }

  private async recordPlay(userId: string, merchantId: number, source = 'play') {
    await this.supabase.from('match_game_plays').insert({
      user_id: userId,
      merchant_id: merchantId,
      day_key: this.todayKey(),
      source,
    });
  }

  /** 当天 00:00（东八区）的 ISO 时间，用于按自然日统计抽奖次数 */
  private todayStartIso() {
    return `${this.todayKey()}T00:00:00+08:00`;
  }

  /** 每天通过游戏最多抽奖 1 次（含第 5 关的必得奖） */
  async canDrawToday(userId: string) {
    if (!userId) return false;
    const { count } = await this.supabase
      .from('match_game_draws')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('created_at', this.todayStartIso());
    return (Number(count) || 0) === 0;
  }

  /**
   * 系统抽奖记录页的「未抽奖」机会：消消乐当日可抽的 1 次机会。
   * 与订单抽奖口径一致——有资格但还没抽，就作为一条待抽奖记录展示。
   */
  async getDrawChances(userId: string) {
    if (!userId) return { list: [], canDraw: false };
    const canDraw = await this.canDrawToday(userId);
    if (!canDraw) return { list: [], canDraw: false };

    const { data: sessions } = await this.supabase
      .from('match_game_sessions')
      .select('id, merchant_id, level, status, created_at')
      .eq('user_id', userId)
      .in('status', ['won', 'lost'])
      .gte('created_at', this.todayStartIso())
      .order('created_at', { ascending: false });
    const rows = ((sessions as any[]) || []).filter(r => String(r.id));
    if (!rows.length) return { list: [], canDraw: false };

    const { data: draws } = await this.supabase
      .from('match_game_draws')
      .select('session_id')
      .in('session_id', rows.map(r => String(r.id)));
    const drawn = new Set(((draws as any[]) || []).map(d => String(d.session_id)));
    const pending = rows.filter(r => !drawn.has(String(r.id)));
    if (!pending.length) return { list: [], canDraw: false };

    const latest = pending[0];
    const merchantId = Number(latest.merchant_id);
    const { data: merchant } = await this.supabase
      .from('merchants')
      .select('name')
      .eq('id', merchantId)
      .maybeSingle();
    const level = Number(latest.level) || 1;
    const isFinalLevel = latest.status === 'won' && level >= MAX_MATCH_GAME_LEVEL;
    return {
      canDraw: true,
      list: [
        {
          source: 'match_game',
          sessionId: String(latest.id),
          merchantId,
          merchantName: (merchant as any)?.name || '消消乐门店',
          level,
          status: latest.status,
          mode: isFinalLevel ? 'guaranteed' : 'blindbox',
          title: isFinalLevel
            ? '消消乐第 5 关通关 · 必得奖品待领取'
            : latest.status === 'lost'
              ? '消消乐闯关结束 · 盲盒待抽'
              : `消消乐第 ${level} 关通关 · 盲盒待抽`,
          subtitle: '今日 1 次抽奖机会，点开盲盒立即到账',
        },
      ],
    };
  }

  /** 放弃闯关：结束本轮，之后可去抽奖。返回最近一局 sessionId 供结果页抽奖 */
  async abandonRun(userId: string, merchantId: number) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    const run = await this.getRun(userId, merchantId);
    if (run) await this.updateRun(run.id, { status: 'abandoned' });
    // 找到本门店今日最近一局（won/lost），作为「抽盲盒」的对局归属
    let latestSessionId = '';
    try {
      const { data } = await this.supabase
        .from('match_game_sessions')
        .select('id')
        .eq('user_id', userId)
        .eq('merchant_id', Number(merchantId))
        .in('status', ['won', 'lost'])
        .gte('created_at', this.todayStartIso())
        .order('created_at', { ascending: false })
        .limit(1);
      const rows = (data as any[]) || [];
      latestSessionId = rows.length ? String(rows[0].id) : '';
    } catch (error) {
      this.logger.warn(`[MatchGame] 放弃闯关取最近对局失败: ${(error as Error)?.message}`);
    }
    const canDraw = await this.canDrawToday(userId);
    return { abandoned: !!run, canDraw, sessionId: latestSessionId };
  }

  /** 分享助力：每天最多额外 +3 次 */
  async getShareBonus(userId: string): Promise<number> {
    if (!userId) return 0;
    const { data } = await this.supabase
      .from('match_game_share_bonus')
      .select('bonus')
      .eq('user_id', userId)
      .eq('day_key', this.todayKey())
      .maybeSingle();
    return Math.min(MAX_SHARE_BONUS, Number((data as any)?.bonus) || 0);
  }

  /**
   * 登录态二次校验（后端权威校验，防止前端绕过）
   * 校验规则：user_id 必须存在，且能在 users 表查到该用户
   * 未通过时抛出 401，由 Controller 统一返回，前端据此跳转登录页
   */
  private async assertLoggedUser(userId?: string): Promise<string> {
    if (!userId) throw new UnauthorizedException('请先登录后再参与消消乐游戏');
    const { data, error } = await this.supabase
      .from('users')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) {
      this.logger.error(`[登录校验] 查询用户失败: ${userId}`, error);
      throw new UnauthorizedException('登录态校验失败，请重新登录');
    }
    if (!data) throw new UnauthorizedException('登录态已失效，请重新登录');
    return userId;
  }

  /**
   * 生成（或复用当天有效的）好友助力邀请 token。
   * 分享卡片的 path 带上 token，好友打开后走 assistFriend 给分享者 +1 次。
   */
  async createShareToken(userId: string, merchantId?: number) {
    await this.assertLoggedUser(userId);
    const dayKey = this.todayKey();
    const bonus = await this.getShareBonus(userId);
    const { data: existing } = await this.supabase
      .from('match_game_share_tokens')
      .select('token, expires_at')
      .eq('sharer_id', userId)
      .eq('day_key', dayKey)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1);
    const row = (existing as any[])?.[0];
    if (row) {
      return { token: row.token, expiresAt: row.expires_at, bonus, maxBonus: MAX_SHARE_BONUS };
    }
    // 当天没有有效邀请则新建一个，12 小时有效
    const token = `mg${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const expiresAt = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
    const { error } = await this.supabase.from('match_game_share_tokens').insert({
      token,
      sharer_id: userId,
      merchant_id: merchantId || null,
      day_key: dayKey,
      expires_at: expiresAt,
    });
    if (error) throw new BadRequestException(`生成助力邀请失败：${error.message}`);
    return { token, expiresAt, bonus, maxBonus: MAX_SHARE_BONUS };
  }

  /** 今天给分享者助力过的好友（用于前端展示助力进度） */
  async getAssistStatus(userId: string) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    const dayKey = this.todayKey();
    const bonus = await this.getShareBonus(userId);
    const { data } = await this.supabase
      .from('match_game_assists')
      .select('helper_id, created_at')
      .eq('sharer_id', userId)
      .eq('day_key', dayKey)
      .not('helper_id', 'like', 'share_self_%')
      .order('created_at', { ascending: false });
    const helpers = ((data as any[]) || []).map(r => String(r.helper_id));
    return {
      bonus,
      maxBonus: MAX_SHARE_BONUS,
      helperCount: helpers.length,
      remain: Math.max(0, MAX_SHARE_BONUS - bonus),
    };
  }

  /**
   * 好友打开分享卡片后为他助力：分享者 +1 次游玩机会。
   * 优先用 token 定位分享者；token 缺失/过期时用 sharer_id 兜底（老版本分享卡片、H5 复制链接场景）。
   * 防刷规则：不能给自己助力、同一好友每天只能助力同一分享者一次、分享者每天上限 3 次。
   */
  async assistFriend(params: { token?: string; sharerId?: string; helperId: string }) {
    const token = String(params?.token || '').trim();
    const sharerParam = String(params?.sharerId || '').trim();
    const helperId = String(params?.helperId || '').trim();
    if (!helperId) throw new BadRequestException('缺少用户标识');
    await this.assertLoggedUser(helperId);
    if (!token && !sharerParam) throw new BadRequestException('缺少助力参数');

    const dayKey = this.todayKey();
    // 数据库层原子助力：防重复、防自助力、防满、原子自增一次完成（并发安全）
    // 后端强校验为权威防线，前端仅做体验拦截；唯一约束 + FOR UPDATE 锁彻底消除竞态
    const { data, error } = await this.supabase.rpc('match_game_assist', {
      p_token: token || null,
      p_sharer_id: sharerParam || null,
      p_helper_id: helperId,
      p_day_key: dayKey,
    });

    if (error) {
      this.logger.error('[助力] 数据库原子助力失败:', error);
      throw new BadRequestException(`助力失败：${error.message}`);
    }

    const result = (data as any) || { added: false, reason: 'invalid', message: '助力失败' };
    return {
      added: Boolean(result.added),
      reason: result.reason,
      bonus: Number(result.bonus) || undefined,
      maxBonus: Number(result.maxBonus) || MAX_SHARE_BONUS,
      sharerName: result.sharerName,
      message: result.message || (result.added ? '助力成功' : '助力失败'),
    };
  }

  /**
   * 分享成功即领取奖励（好友无需点进，仅校验真的分享了出去）。
   * 由前端在分享成功回调（小程序 button onShareAppMessage / H5 复制链接成功）后调用。
   * 数据库层原子处理：每天上限 3 次、同一天同用户只能领取一次（重复分享不再叠加）。
   */
  async shareReward(userId: string) {
    const uid = String(userId || '').trim();
    if (!uid) throw new BadRequestException('缺少用户标识');
    await this.assertLoggedUser(uid);
    const dayKey = this.todayKey();
    const fullResult = (bonus: number) => ({
      added: false,
      reason: 'full',
      bonus,
      maxBonus: MAX_SHARE_BONUS,
      message: '今日分享奖励已领满，明天再来',
    });

    const current = await this.getShareBonus(uid);
    if (current >= MAX_SHARE_BONUS) return fullResult(current);

    // 不依赖数据库函数（线上库无法建函数）：用 match_game_assists 的唯一约束
    // (sharer_id, helper_id, day_key) 把「第 n 次分享」当作 n 号名额，并发请求只有一个能抢到同一名额
    const { count, error: countError } = await this.supabase
      .from('match_game_assists')
      .select('id', { count: 'exact', head: true })
      .eq('sharer_id', uid)
      .eq('day_key', dayKey)
      .like('helper_id', 'share_self_%');
    if (countError) {
      this.logger.error('[分享奖励] 查询已领次数失败:', countError);
      throw new BadRequestException(`领取分享奖励失败：${countError.message}`);
    }
    const slot = (count || 0) + 1;
    if (slot > MAX_SHARE_BONUS) return fullResult(current);

    const { error: slotError } = await this.supabase.from('match_game_assists').insert({
      sharer_id: uid,
      helper_id: `share_self_${slot}`,
      merchant_id: null,
      day_key: dayKey,
      token: null,
    });
    if (slotError) {
      // 23505：同一名额被并发请求抢先占用，本次视为重复触发
      if ((slotError as { code?: string }).code === '23505') {
        return {
          added: false,
          reason: 'repeat',
          bonus: current,
          maxBonus: MAX_SHARE_BONUS,
          message: '操作太快了，请稍后再分享',
        };
      }
      this.logger.error('[分享奖励] 写入分享名额失败:', slotError);
      throw new BadRequestException(`领取分享奖励失败：${slotError.message}`);
    }

    const next = Math.min(MAX_SHARE_BONUS, current + 1);
    const { data: bonusRow, error: bonusReadError } = await this.supabase
      .from('match_game_share_bonus')
      .select('id')
      .eq('user_id', uid)
      .eq('day_key', dayKey)
      .maybeSingle();
    if (bonusReadError) {
      this.logger.error('[分享奖励] 查询助力次数失败:', bonusReadError);
      throw new BadRequestException(`领取分享奖励失败：${bonusReadError.message}`);
    }
    const bonusWrite = bonusRow
      ? await this.supabase
          .from('match_game_share_bonus')
          .update({ bonus: next, updated_at: new Date().toISOString() })
          .eq('id', (bonusRow as { id: string }).id)
      : await this.supabase
          .from('match_game_share_bonus')
          .insert({ user_id: uid, day_key: dayKey, bonus: next, updated_at: new Date().toISOString() });
    if (bonusWrite.error) {
      this.logger.error('[分享奖励] 写入助力次数失败:', bonusWrite.error);
      throw new BadRequestException(`领取分享奖励失败：${bonusWrite.error.message}`);
    }

    return {
      added: true,
      reason: undefined,
      bonus: next,
      maxBonus: MAX_SHARE_BONUS,
      message: '分享成功，可玩次数 +1',
    };
  }

  /**
   * 当前可继续的闯关轮次：active（刚过关，下一关免费续）
   * 或 stopped（本关失败，继续玩需再消耗 1 次，仍在失败这一关）
   */
  async getRun(userId: string, merchantId: number) {
    if (!userId) return null;
    const { data } = await this.supabase
      .from('match_game_runs')
      .select('*')
      .eq('user_id', userId)
      .eq('merchant_id', merchantId)
      .in('status', ['active', 'stopped'])
      .maybeSingle();
    const row = data as any;
    if (!row) return null;
    if (row.day_key !== this.todayKey()) {
      await this.updateRun(row.id, { status: 'expired' });
      return null;
    }
    return row;
  }

  /** 兼容旧调用 */
  async getActiveRun(userId: string, merchantId: number) {
    return this.getRun(userId, merchantId);
  }

  private async startRun(userId: string, merchantId: number) {
    // 兜底：清掉可能残留的 active 轮次，避免唯一索引冲突
    await this.supabase
      .from('match_game_runs')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('merchant_id', merchantId)
      .in('status', ['active', 'stopped']);
    const { data, error } = await this.supabase
      .from('match_game_runs')
      .insert({
        user_id: userId,
        merchant_id: merchantId,
        day_key: this.todayKey(),
        current_level: 1,
        status: 'active',
      })
      .select('*')
      .maybeSingle();
    if (error) throw new Error(`创建闯关轮次失败: ${error.message}`);
    return data as any;
  }

  private async updateRun(runId: string, patch: Record<string, any>) {
    await this.supabase
      .from('match_game_runs')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', runId);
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
    let bonus = 0;
    if (userId) {
      usedToday = await this.countTodayPlays(userId);
      bonus = await this.getShareBonus(userId);
    }

    for (const row of rows) {
      const guaranteed: string[] = Array.isArray(row.guaranteed_prize_ids) ? row.guaranteed_prize_ids : [];
      const blindbox: string[] = Array.isArray(row.blindbox_prize_ids) ? row.blindbox_prize_ids : [];
      const hasStock = (await this.poolHasStock(guaranteed)) || (await this.poolHasStock(blindbox));

      const { data: merchant } = await this.supabase
        .from('merchants')
        .select('id, name, logo, address, category')
        .eq('id', row.merchant_id)
        .maybeSingle();
      if (!merchant) continue;

      const merchantUsed = userId ? await this.countTodayPlays(userId, Number(row.merchant_id)) : 0;
      const merchantLimit = (Number(row.daily_play_limit) || 1) + bonus;
      const remainByMerchant = Math.max(0, merchantLimit - merchantUsed);
      const remainByGlobal = Math.max(0, config.dailyPlayLimit + bonus - usedToday);
      const activeRun = userId ? await this.getRun(userId, Number(row.merchant_id)) : null;
      const runActive = !!activeRun && activeRun.status === 'active' && (activeRun as any).free_pass === true;
      // 刚过关的轮次可以直接续关，不占用今日次数
      const remainToday = runActive
        ? Math.max(1, Math.min(remainByMerchant, remainByGlobal))
        : Math.min(remainByMerchant, remainByGlobal);

      const prizeMap = await this.loadPrizeMap([...guaranteed, ...blindbox]);
      // 定额券（仅有 coupon_amount、没有有效折扣）在消消乐券包中发不出去，展示时也要跳过
      const deliverable = (p: any) => {
        if (!p) return false;
        // 已停用的奖品不会发给玩家，展示时一并跳过
        if (p.is_active === false) return false;
        if (p.prize_type !== 'coupon') return true;
        const rate = Number(p.discount_rate) || 0;
        return rate > 0 && rate < 10;
      };
      const topGuaranteedId = guaranteed.find(
        id => (Number(prizeMap.get(String(id))?.stock) || 0) > 0 && deliverable(prizeMap.get(String(id))),
      );
      const topBlindboxId = blindbox.find(id => deliverable(prizeMap.get(String(id))));
      const topPrizeId = topGuaranteedId || topBlindboxId;
      const topPrize = topPrizeId ? prizeMap.get(String(topPrizeId)) : null;

      list.push({
        merchantId: Number(row.merchant_id),
        name: (merchant as any).name,
        logo: row.logo_image_url || (merchant as any).logo || null,
        address: (merchant as any).address || '',
        category: (merchant as any).category || '',
        distance: null,
        remainToday,
        dailyPlayLimit: Number(row.daily_play_limit) || 1,
        runActive,
        runStopped: !!activeRun && !runActive,
        runLevel: activeRun ? Number(activeRun.current_level) || 1 : 0,
        prizeCount: guaranteed.length + blindbox.length,
        // 奖池暂时无可用奖品（全部停用/无库存）：门店仍然展示，但前端禁用开局并提示补货
        soldOut: !hasStock,
        topPrize: topPrize
          ? {
              name: topPrize.product_name || topPrize.name,
              imageUrl: topPrize.image_url,
              // true = 通关第 5 关必得；false = 盲盒池可抽
              guaranteed: !!topGuaranteedId,
            }
          : null,
      });
    }

    return {
      config,
      balance: {
        usedToday,
        remainToday: Math.max(0, config.dailyPlayLimit + bonus - usedToday),
        dailyPlayLimit: config.dailyPlayLimit,
        bonus,
        maxBonus: MAX_SHARE_BONUS,
      },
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
  // 注：level 参数仅为兼容旧调用保留，实际关卡由服务端轮次决定（必须从第 1 关逐级往上）
  async createSession(userId: string, merchantId: number, _level?: number) {
    await this.assertLoggedUser(userId);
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

    // 同一用户同时只能有 1 个 playing 会话：先把残留会话置为 expired
    await this.supabase
      .from('match_game_sessions')
      .update({ status: 'expired', finished_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('status', 'playing');

    /**
     * 闯关规则：
     * - active 轮次（上一局刚过关）→ 直接进下一关，不消耗次数
     * - stopped 轮次（上一局失败）→ 仍停在失败这一关，继续玩要再消耗 1 次
     * - 没有可继续的轮次 → 消耗 1 次，从第 1 关开始
     */
    const bonus = await this.getShareBonus(userId);
    const run = await this.getRun(userId, merchantId);
    const freePass = !!run && run.status === 'active' && (run as any).free_pass === true;
    const powerupToday = await this.getPowerupStatus(userId);
    let levelNo: number;
    let runId = '';
    if (run && freePass) {
      // 刚过关进入下一关：这一次开局免费，凭证一次性使用
      levelNo = Math.max(1, Math.min(Number(run.current_level) || 1, MAX_MATCH_GAME_LEVEL));
      runId = run.id;
      await this.updateRun(run.id, { free_pass: false });
    } else {
      const usedToday = await this.countTodayPlays(userId);
      if (usedToday >= config.dailyPlayLimit + bonus) {
        throw new BadRequestException('今日游玩次数已用完，分享给好友可获得额外次数');
      }
      const usedByMerchant = await this.countTodayPlays(userId, merchantId);
      const merchantLimit = (Number((row as any).daily_play_limit) || 1) + bonus;
      if (usedByMerchant >= merchantLimit) {
        throw new BadRequestException('这家店的今日次数已用完，分享给好友可获得额外次数');
      }
      await this.recordPlay(userId, merchantId, run ? 'retry' : 'new');
      if (run) {
        // 失败后继续 / 中途退出后继续：仍停在当前这一关
        levelNo = Math.max(1, Math.min(Number(run.current_level) || 1, MAX_MATCH_GAME_LEVEL));
        runId = run.id;
        await this.updateRun(run.id, { status: 'active', free_pass: false });
      } else {
        const created = await this.startRun(userId, merchantId);
        runId = created?.id || '';
        levelNo = 1;
      }
    }

    // 无论续关还是新开，都必须从第 1 关开始逐级往上，客户端传的 level 不再直接生效
    // levelInfo 已经由 getConfig 叠加后台难度档位，直接使用即可
    const levelInfo = config.levels.find((item) => item.level === levelNo) || config.levels[0];
    const progress = await this.getProgress(userId);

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
      runId,
      runLevel: levelInfo.level,
      runContinued: freePass,
      runRetry: !!run && !freePass,
      bonus,
      pausedLevel: 1,
      powerupRemainToday: powerupToday.remainToday,
      powerupType: 'shuffle_bomb',
      powerupUsed: powerupToday.remainToday === 0,
    };
  }

  /** 炸弹状态：今日是否还有使用机会 */
  async getPowerupStatus(userId: string) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    const { data, error } = await this.supabase
      .from('match_game_powerup_usage')
      .select('id')
      .eq('user_id', userId)
      .eq('day_key', this.todayKey())
      .maybeSingle();
    if (error) {
      this.logger.error('查询道具状态失败:', error);
      throw new BadRequestException('查询道具状态失败，请稍后再试');
    }
    return {
      remainToday: data ? 0 : 1,
      powerupType: 'shuffle_bomb',
      message: data ? '今日道具已用完，明天再来' : '今日还有 1 次道具机会',
    };
  }

  /** 使用炸弹：每日一次（数据库唯一约束 user_id+day_key 防重复） */
  async usePowerup(sessionId: string, userId: string) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    await this.assertLoggedUser(userId);
    if (!sessionId) throw new BadRequestException('缺少对局标识');

    const { data: session } = await this.supabase.from('match_game_sessions').select('*').eq('id', sessionId).maybeSingle();
    if (!session) throw new NotFoundException('对局不存在');
    const row = session as any;
    if (row.user_id !== userId) throw new BadRequestException('无权操作该对局');
    if (row.status !== 'playing') throw new BadRequestException('该对局已结束');

    const dayKey = this.todayKey();
    const { data: existingUsage } = await this.supabase
      .from('match_game_powerup_usage')
      .select('id, day_key, session_id')
      .eq('user_id', userId)
      .eq('day_key', dayKey)
      .maybeSingle();
    if (existingUsage) {
      // 同一对局重试时按幂等成功返回，避免网络响应丢失后玩家无法确认道具状态
      if ((existingUsage as any).session_id === sessionId) {
        return {
          used: true,
          powerupType: 'shuffle_bomb',
          remainToday: 0,
          message: '炸弹已就绪',
        };
      }
      throw new BadRequestException('今天已经使用过道具，明天再来吧');
    }

    // 原子插入：靠唯一约束 (user_id, day_key) 兜底防重复使用
    const { error } = await this.supabase
      .from('match_game_powerup_usage')
      .insert({ user_id: userId, day_key: dayKey, session_id: sessionId, merchant_id: row.merchant_id ?? null });

    if (error) {
      if (error.code === '23505') {
        const { data: racedUsage } = await this.supabase
          .from('match_game_powerup_usage')
          .select('session_id')
          .eq('user_id', userId)
          .eq('day_key', dayKey)
          .maybeSingle();
        if ((racedUsage as any)?.session_id === sessionId) {
          return { used: true, powerupType: 'shuffle_bomb', remainToday: 0, message: '炸弹已就绪' };
        }
        throw new BadRequestException('今天已经使用过道具，明天再来吧');
      }
      this.logger.error('道具使用失败:', error);
      throw new BadRequestException('道具使用失败，请稍后再试');
    }

    return {
      used: true,
      powerupType: 'shuffle_bomb',
      remainToday: 0,
      message: '炸弹已就绪',
    };
  }

  /** C 端：结算（服务端用 seed + 操作序列重放，客户端上报值只作参考） */
  async settleSession(sessionId: string, body: {
    user_id: string;
    moves: GameAction[];
    claimedScore?: number;
    claimedStatus?: string;
    durationMs?: number;
    powerupUsed?: boolean;
  }) {
    await this.assertLoggedUser(body.user_id);
    const { data: session } = await this.supabase.from('match_game_sessions').select('*').eq('id', sessionId).maybeSingle();
    if (!session) throw new NotFoundException('对局不存在');
    const row = session as any;
    if (body.user_id && row.user_id !== body.user_id) throw new BadRequestException('无权操作该对局');
    if (row.status !== 'playing') throw new BadRequestException('该对局已结算');

    const moves: GameAction[] = Array.isArray(body.moves) ? body.moves.map((action: any) => action?.type === 'shuffle' ? { type: 'shuffle' as const } : ({ r1: Number(action.r1), c1: Number(action.c1), r2: Number(action.r2), c2: Number(action.c2) })) : [];
    const cfg = row.engine_cfg || {};

    // 仅按服务端本局道具记录授权一次炸弹洗牌，不信任客户端的 powerupUsed 标记。
    const { data: powerupRow, error: powerupLookupError } = await this.supabase
      .from('match_game_powerup_usage')
      .select('id')
      .eq('user_id', row.user_id)
      .eq('session_id', sessionId)
      .maybeSingle();
    if (powerupLookupError) {
      this.logger.error('查询对局道具记录失败:', powerupLookupError);
      throw new BadRequestException('对局校验失败，请稍后重试');
    }
    const allowShuffle = !!powerupRow;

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
      allowShuffle,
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
    const isFinalLevel = currentLevel >= MAX_MATCH_GAME_LEVEL;
    let maxLevel: number | null = null;

    /**
     * 轮次推进：
     * - 过关 → 进入下一关（免费续关）；第 5 关通关则整轮完成
     * - 失败 → 停在失败这一关（stopped），玩家可选择继续玩这一关或放弃去抽奖
     */
    const run = await this.getRun(row.user_id, Number(row.merchant_id));
    if (status === 'won') {
      maxLevel = await this.advanceProgress(row.user_id, currentLevel, cleared);
      if (run) {
        if (isFinalLevel) {
          await this.updateRun(run.id, { status: 'cleared', current_level: MAX_MATCH_GAME_LEVEL, free_pass: false });
        } else {
          // 过关后进入下一关的这一次开局免费（一次性凭证）
          await this.updateRun(run.id, { current_level: currentLevel + 1, status: 'active', free_pass: true });
        }
      }
    } else if (run) {
      await this.updateRun(run.id, { status: 'stopped', current_level: currentLevel, free_pass: false });
    }

    const runStatus = status === 'won' ? (isFinalLevel ? 'cleared' : 'active') : 'stopped';

    // 失败后给前端展示：还能不能再玩、今天还能不能抽奖
    let remainPlay = 0;
    let canDraw = false;
    if (run) {
      const bonus = await this.getShareBonus(row.user_id);
      const config = await this.getConfig();
      const usedToday = await this.countTodayPlays(row.user_id);
      const usedByMerchant = await this.countTodayPlays(row.user_id, Number(row.merchant_id));
      const { data: merchantRow } = await this.supabase
        .from('match_game_merchants')
        .select('daily_play_limit')
        .eq('merchant_id', Number(row.merchant_id))
        .maybeSingle();
      const merchantLimit = (Number((merchantRow as any)?.daily_play_limit) || 1) + bonus;
      remainPlay = Math.max(
        0,
        Math.min(merchantLimit - usedByMerchant, config.dailyPlayLimit + bonus - usedToday),
      );
      canDraw = await this.canDrawToday(row.user_id);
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
      isMaxLevel: isFinalLevel,
      levelUp: status === 'won' && !isFinalLevel,
      runStatus,
      remainPlay,
      canDraw,
      maxBonus: MAX_SHARE_BONUS,
      engineVer: ENGINE_VERSION,
    };
  }

  /** C 端：领奖（必得 / 盲盒二选一） */
  async drawPrize(sessionId: string, body: { user_id: string; mode?: MatchGameMode }) {
    await this.assertLoggedUser(body.user_id);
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

    // 通关可领奖；闯关失败（放弃闯关）也能用当日抽奖机会抽一次盲盒
    if (row.status !== 'won' && row.status !== 'lost') throw new BadRequestException('本局已结束，无法领奖');

    const merchantId = Number(row.merchant_id);
    const { data: cfgRow } = await this.supabase
      .from('match_game_merchants')
      .select('*')
      .eq('merchant_id', merchantId)
      .maybeSingle();
    if (!cfgRow) throw new BadRequestException('门店活动配置不存在');
    const guaranteed: string[] = Array.isArray((cfgRow as any).guaranteed_prize_ids) ? (cfgRow as any).guaranteed_prize_ids : [];
    const blindbox: string[] = Array.isArray((cfgRow as any).blindbox_prize_ids) ? (cfgRow as any).blindbox_prize_ids : [];

    // 每天通过游戏最多抽奖 1 次（含通关必得奖）
    if (!(await this.canDrawToday(row.user_id))) {
      throw new BadRequestException('今日游戏奖品已领取，明天再来');
    }

    /**
     * 奖励规则（按关卡区分）：
     * - 第 1-4 关通关：只给盲盒抽奖资格，不能直接拿必得奖
     * - 第 5 关通关：直接领取必得奖品
     * - 闯关失败后放弃：只能用当日抽奖机会抽一次盲盒
     */
    const isLost = row.status === 'lost';
    const sessionLevel = Number(row.level) || 1;
    const isFinalLevel = !isLost && sessionLevel >= MAX_MATCH_GAME_LEVEL;
    const requestedMode: MatchGameMode = body.mode === 'blindbox' ? 'blindbox' : 'guaranteed';
    if (!isLost && !isFinalLevel && requestedMode === 'guaranteed') {
      throw new BadRequestException(`通关第 ${MAX_MATCH_GAME_LEVEL} 关才能领取必得奖品，本关通过可获得盲盒抽奖机会`);
    }
    if (!isLost && isFinalLevel && requestedMode === 'blindbox') {
      throw new BadRequestException('第 5 关通关可直接领取必得奖品，无需抽奖');
    }
    const mode: MatchGameMode = isFinalLevel ? 'guaranteed' : 'blindbox';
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

    // 与系统抽奖打通：同步写入 lottery_records，抽奖记录页可按「游戏」标签展示
    const recordId = `mg_${sessionId}`;
    const { error: syncError } = await this.supabase.from('lottery_records').insert({
      id: recordId,
      order_id: recordId,
      user_id: row.user_id,
      prize_id: grant.prize_id || null,
      prize_name: grant.prize_name || '',
      is_winner: true,
      redemption_code: grant.redemption_code || null,
      refund_amount: Number(grant.refund_amount) || 0,
      refund_status: grant.refund_status || 'none',
      user_weight: 1,
      ip_address: '',
      nick_name: null,
      source: 'match_game',
    });
    if (syncError && String(syncError.code) !== '23505') {
      console.error('[MatchGame] 同步系统抽奖记录失败:', syncError.message);
    }

    await this.supabase
      .from('match_game_sessions')
      .update({ status: 'settled' })
      .eq('id', sessionId);

    return {
      ...grant,
      mode,
      merchantName: (merchant as any)?.name || '',
      level: sessionLevel,
      isFinalLevel,
      ruleHint: isFinalLevel
        ? `第 ${MAX_MATCH_GAME_LEVEL} 关通关，已直接发放必得奖品`
        : isLost
          ? '闯关结束，已发放今日盲盒抽奖奖品'
          : `第 ${sessionLevel} 关通关，已发放盲盒抽奖机会`,
    };
  }

  async abandonSession(sessionId: string, userId?: string) {
    await this.assertLoggedUser(userId);
    const { data: session } = await this.supabase
      .from('match_game_sessions')
      .select('id, user_id, status, merchant_id')
      .eq('id', sessionId)
      .maybeSingle();
    if (!session) throw new NotFoundException('对局不存在');
    if (userId && (session as any).user_id !== userId) throw new BadRequestException('无权操作该对局');
    if ((session as any).status !== 'playing') return { abandoned: false };
    await this.supabase
      .from('match_game_sessions')
      .update({ status: 'abandoned', finished_at: new Date().toISOString() })
      .eq('id', sessionId);
    // 主动退出对局 = 本轮暂停在失败/当前关卡，继续玩时要再消耗 1 次
    const run = await this.getRun((session as any).user_id, Number((session as any).merchant_id));
    if (run && run.status === 'active') {
      await this.updateRun(run.id, { status: 'stopped' });
    }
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
        '集齐顶部目标数量即通关，过关直接进入下一关、不消耗次数',
        '某一关失败可以继续挑战这一关，也可以结束本轮去抽盲盒',
        '每天通过游戏最多领 1 次奖：第 1-4 关通关抽盲盒，第 5 关通关直领必得奖品',
        '次数用完后点「邀请好友助力」，好友打开分享卡片即为你 +1 次，每人每天限 1 次',
        '奖品到账后凭核销码到店核销，优惠券自动进券包',
      ],
    };
  }

  /* ------------------------- 解救团团（Rescue） ------------------------- */

  /** 解救团团：开局，生成种子与初始棋盘 */
  async rescueStart(userId: string, level: number) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    await this.assertLoggedUser(userId);

    const globalConfig = await this.getConfig();
    if (!globalConfig.rescueEnabled) throw new BadRequestException('解救团团活动暂未开启');

    const lv = Math.min(Math.max(Number(level) || 1, 1), DEFAULT_RESCUE_LEVELS.length);
    const cfg = normalizeRescueConfig(DEFAULT_RESCUE_LEVELS[lv - 1]);
    const seed = crypto.randomInt(1, 2147483647);
    const rng = createRng(seed);
    const state = createRescueState(cfg, rng);

    // 兜底：清掉该用户残留的 playing 对局，避免唯一索引 match_game_sessions_playing_uidx 冲突
    // （每用户同时只能有一局进行中；上次未结算/中途退出会被标记为 abandoned）
    await this.supabase
      .from('match_game_sessions')
      .update({ status: 'abandoned', finished_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('status', 'playing');

    const { data: session, error } = await this.supabase
      .from('match_game_sessions')
      .insert({
        user_id: userId,
        merchant_id: 1,
        status: 'playing',
        seed,
        engine_ver: `${RESCUE_ENGINE_VERSION}-rescue`,
        level: cfg.level,
        move_limit: 0,
        moves_left: 0,
        score: cfg.dragonHp,
        targets: [],
        move_log: [],
        engine_cfg: cfg,
        date_key: this.todayKey(),
      })
      .select('id')
      .maybeSingle();
    if (error) throw new Error(`创建对局失败: ${error.message}`);

    return {
      sessionId: (session as any).id,
      seed,
      cfg,
      board: state.board,
      dragonHp: cfg.dragonHp,
      reachMs: cfg.reachMs,
      cannons: state.cannons,
      serverTime: Date.now(),
    };
  }

  /** 解救团团：结算，服务端完整重放点击序列，校验胜负并发放奖励 */
  async rescueSettle(sessionId: string, taps: any[], adUnlocked?: boolean) {
    if (!sessionId) throw new BadRequestException('缺少对局标识');
    const list = Array.isArray(taps) ? taps : [];

    const { data: session } = await this.supabase
      .from('match_game_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();
    if (!session) throw new NotFoundException('对局不存在');
    const row = session as any;
    if (!String(row.engine_ver || '').includes('rescue')) throw new BadRequestException('对局类型不符');

    // 幂等：已结算直接返回
    if (row.status !== 'playing') {
      return {
        win: row.status === 'won',
        dragonHpLeft: Number(row.score) || 0,
        durationMs: 0,
        reward: row.status === 'won' ? this.buildRescueReward() : null,
        idempotent: true,
      };
    }

    const cfg = normalizeRescueConfig(row.engine_cfg);
    const { state, error } = replayRescue(row.seed, cfg, list as any, { minTapGapMs: 120 });

    // 重放失败（非法点击/时间倒流等）判失败，不计奖励
    if (error) {
      await this.supabase
        .from('match_game_sessions')
        .update({ status: 'lost', score: 0, move_log: list })
        .eq('id', sessionId);
      return { win: false, dragonHpLeft: 0, durationMs: 0, reward: null, reason: error };
    }

    const win = state.status === 'won';
    const dragonHpLeft = Math.max(0, state.dragon.hp);
    const durationMs = Math.round(state.tMs);

    await this.supabase
      .from('match_game_sessions')
      .update({ status: win ? 'won' : 'lost', score: dragonHpLeft, move_log: list })
      .eq('id', sessionId);

    const reward = win ? this.buildRescueReward() : null;
    return { win, dragonHpLeft, durationMs, reward, adUnlocked: !!adUnlocked };
  }

  /** 解救团团通关奖励（演示发放，可对接 prize-grant 实体奖励） */
  private buildRescueReward() {
    return {
      items: [
        { label: '游戏积分', value: '+50' },
        { label: '抽奖机会', value: '+1' },
      ],
    };
  }
}
