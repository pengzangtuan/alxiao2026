import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import * as crypto from 'crypto';
import { WechatNotifyService } from '../notification/wechat-notify.service';

/** 组队人数档位（固定三档：3 人 / 5 人 / 10 人） */
export const TEAM_TIER_SIZES = [3, 5, 10] as const;
/** 每档每次 30 秒摇奖最多可中奖数量（后台可覆盖） */
const DEFAULT_MAX_WINS = 3;

/** 奖品类型：现金券 / 商品券 / 指定商品折扣券 / 谢谢惠顾（纯文案兜底，不发券） */
export type RewardKind = 'cash' | 'goods' | 'item_discount' | 'thanks';

export interface RewardDraft {
  id?: string;
  member_count: number;
  kind: RewardKind;
  title: string;
  subtitle?: string;
  amount_cent?: number;
  min_spend_cent?: number;
  discount_bps?: number;
  discount_cap_cent?: number;
  product_ids?: string[];
  product_names?: string[];
  validity_days?: number;
  initial_stock?: number;
  remaining_stock?: number;
  weight?: number;
  user_limit?: number;
  enabled?: boolean;
  /** 兜底奖：不占用中奖概率，正常奖品份数抽完后补位 */
  is_fallback?: boolean;
}

export interface SaveActivityDto {
  title?: string;
  subtitle?: string;
  start_at?: string | null;
  end_at?: string | null;
  team_ttl_hours?: number;
  claim_ttl_hours?: number;
  session_seconds?: number;
  draw_interval_ms?: number;
  max_attempts?: number;
  max_wins?: number;
  shake_threshold?: number;
  tier_member_counts?: number[];
  rewards?: RewardDraft[];
}

export interface ActivityRow {
  id: string;
  merchant_id: number;
  enabled: boolean;
  status: string;
  title: string;
  subtitle: string | null;
  start_at: string | null;
  end_at: string | null;
  team_ttl_hours: number;
  claim_ttl_hours: number;
  session_seconds: number;
  draw_interval_ms: number;
  max_attempts: number;
  max_wins: number;
  shake_threshold: number;
  version_no: number;
  terminated_at: string | null;
}

interface RewardRow {
  id: string;
  activity_id: string;
  member_count: number;
  kind: RewardKind;
  title: string;
  subtitle: string | null;
  amount_cent: number;
  min_spend_cent: number;
  discount_bps: number;
  discount_cap_cent: number;
  product_ids: string[] | null;
  product_names: string[] | null;
  validity_days: number;
  initial_stock: number;
  remaining_stock: number;
  weight: number;
  user_limit: number;
  sort_order: number;
  enabled: boolean;
  is_fallback: boolean;
}

interface TeamRow {
  id: string;
  activity_id: string;
  merchant_id: number;
  member_count: number;
  leader_id: string;
  target_size: number;
  status: string;
  share_code: string;
  expires_at: string;
  ready_at: string | null;
  claim_deadline: string | null;
  created_at: string;
}

interface MemberRow {
  id: string;
  team_id: string;
  user_id: string;
  nickname: string | null;
  avatar_url: string | null;
  role: string;
  joined_at: string;
}

interface SessionRow {
  id: string;
  member_id: string;
  team_id: string;
  user_id: string;
  status: string;
  started_at: string;
  ends_at: string;
  attempt_count: number;
  won_count: number;
  last_draw_at: string | null;
}

interface VoucherRow {
  id: string;
  owner_id: string;
  merchant_id: number;
  activity_id: string | null;
  reward_id: string | null;
  draw_id: string | null;
  kind: RewardKind;
  title: string;
  amount_cent: number;
  min_spend_cent: number;
  discount_bps: number;
  discount_cap_cent: number;
  product_ids: string[] | null;
  product_names: string[] | null;
  status: string;
  code: string;
  expires_at: string | null;
  used_at: string | null;
  created_at: string;
}

/** 门店组队摇券：独立营销模块，不复用组队抽盲盒的奖池与订单逻辑 */
@Injectable()
export class TeamCouponService {
  private client = getSupabaseClient();
  private readonly logger = new Logger(TeamCouponService.name);

  constructor(private readonly wechatNotify: WechatNotifyService) {}

  private nowIso() {
    return new Date().toISOString();
  }

  private randomCode(len = 6) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += chars[crypto.randomInt(0, chars.length)];
    }
    return out;
  }

  /** 兼容查询：userId 既可能是 users.user_id，也可能是 users.id（uuid） */
  private async getOpenId(userId: string): Promise<string | null> {
    if (!userId) return null;
    const { data } = await this.client
      .from('users')
      .select('open_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (data) return (data as { open_id?: string | null }).open_id || null;
    const { data: byId } = await this.client
      .from('users')
      .select('open_id')
      .eq('id', userId)
      .maybeSingle();
    return (byId as { open_id?: string | null } | null)?.open_id || null;
  }

  /** 组队满人：向所有队员推送订阅消息 */
  private async notifyTeamReady(teamId: string, teamSize: number, activityTitle: string) {
    try {
      const { data: members } = await this.client
        .from('team_coupon_members')
        .select('user_id')
        .eq('team_id', teamId);
      const ids = ((members as { user_id: string }[] | null) || []).map((m) => m.user_id);
      await Promise.all(
        ids.map(async (uid) => {
          const openId = await this.getOpenId(uid);
          await this.wechatNotify.sendSubscribeMessage({
            openId: openId || '',
            type: 'team_ready',
            data: { team_size: teamSize, activity_title: activityTitle },
            page: 'pages/team-coupon/index',
          });
        }),
      );
    } catch (e) {
      this.logger.warn(`[team_ready] 订阅消息发送失败: ${(e as Error).message}`);
    }
  }

  /** 中奖：向中奖者推送订阅消息 */
  private async notifyPrizeWon(userId: string, prizeName: string) {
    try {
      const openId = await this.getOpenId(userId);
      await this.wechatNotify.sendSubscribeMessage({
        openId: openId || '',
        type: 'prize_won',
        data: { prize_name: prizeName },
        page: 'pages/coupons/index',
      });
    } catch (e) {
      this.logger.warn(`[prize_won] 订阅消息发送失败: ${(e as Error).message}`);
    }
  }

  private randomShareCode() {
    return crypto.randomBytes(6).toString('hex');
  }

  private async getMerchantName(merchantId: number) {
    const { data } = await this.client
      .from('merchants')
      .select('id,name,logo')
      .eq('id', merchantId)
      .maybeSingle();
    return data as { id: number; name: string; logo: string | null } | null;
  }

  private async findActivity(merchantId: number): Promise<ActivityRow | null> {
    const { data, error } = await this.client
      .from('team_coupon_activities')
      .select('*')
      .eq('merchant_id', merchantId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    return (data as ActivityRow) || null;
  }

  private async requireActivity(merchantId: number): Promise<ActivityRow> {
    const activity = await this.findActivity(merchantId);
    if (!activity) throw new NotFoundException('门店尚未配置组队摇券活动');
    return activity;
  }

  private async listRewards(activityId: string): Promise<RewardRow[]> {
    const { data, error } = await this.client
      .from('team_coupon_rewards')
      .select('*')
      .eq('activity_id', activityId)
      .eq('enabled', true)
      .order('member_count', { ascending: true })
      .order('sort_order', { ascending: true });
    if (error) throw new BadRequestException(error.message);
    return (data as RewardRow[]) || [];
  }

  private assertActivityOpen(activity: ActivityRow) {
    if (activity.status === 'terminated') throw new GoneException('活动已紧急终止');
    if (!activity.enabled) throw new ForbiddenException('活动未开启');
    if (activity.status !== 'published') throw new ForbiddenException('活动尚未发布');
    const now = Date.now();
    if (activity.start_at && new Date(activity.start_at).getTime() > now) {
      throw new ForbiddenException('活动还未开始');
    }
    if (activity.end_at && new Date(activity.end_at).getTime() <= now) {
      throw new GoneException('活动已结束');
    }
  }

  /** C 端：活动详情 + 各人数档奖池预览 */
  async getMerchantStatus(merchantId: number, userId?: string) {
    const merchant = await this.getMerchantName(merchantId);
    if (!merchant) throw new NotFoundException('门店不存在');
    const activity = await this.findActivity(merchantId);
    if (!activity) {
      return {
        merchant,
        activity: null,
        enabled: false,
        tiers: [],
        my_team: null,
        server_time: this.nowIso(),
      };
    }
    const rewards = await this.listRewards(activity.id);
    const tierMap = new Map<number, RewardRow[]>();
    // 兜底奖不参与概率计算，也不出现在奖池展示里，单独按档位索引
    const fallbackMap = new Map<number, RewardRow>();
    rewards.forEach((r) => {
      if (r.is_fallback) {
        if (r.enabled) fallbackMap.set(r.member_count, r);
        return;
      }
      const list = tierMap.get(r.member_count) || [];
      list.push(r);
      tierMap.set(r.member_count, list);
    });
    const tiers = Array.from(tierMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([memberCount, list]) => {
        const active = list.filter((item) => item.enabled);
        const fallback = fallbackMap.get(memberCount);
        return {
          member_count: memberCount,
          total_stock: active.reduce((sum, item) => sum + item.remaining_stock, 0),
          // 档位中奖概率合计（剩余部分为未中奖）
          win_rate: Math.min(100, active.reduce((sum, item) => sum + item.weight, 0)),
          max_wins: activity.max_wins,
          fallback: fallback
            ? {
                kind: fallback.kind,
                title: fallback.title,
                subtitle: fallback.subtitle || '',
                remaining_stock: fallback.remaining_stock,
              }
            : null,
          rewards: active.map((item) => ({
            id: item.id,
            kind: item.kind,
            title: item.title,
            subtitle: item.subtitle,
            amount_cent: item.amount_cent,
            min_spend_cent: item.min_spend_cent,
            discount_bps: item.discount_bps,
            discount_cap_cent: item.discount_cap_cent,
            product_names: item.product_names || [],
            remaining_stock: item.remaining_stock,
            win_rate: item.weight,
          })),
        };
      });

    let myTeam: unknown = null;
    let todayUsedTiers: number[] = [];
    if (userId) {
      // 只取「今天（北京时间）」参与的队伍：跨天的历史队伍不再阻塞今天的档位选择
      const dayStart = this.beijingDayStartIso();
      const { data: mine } = await this.client
        .from('team_coupon_members')
        .select('team_id,joined_at')
        .eq('user_id', userId)
        .gte('joined_at', dayStart)
        .order('joined_at', { ascending: false });
      const rows = (mine as Array<{ team_id: string; joined_at: string }> | null) || [];
      const teamIds = Array.from(new Set(rows.map((item) => item.team_id)));
      const activityTeams = teamIds.length
        ? await this.client
            .from('team_coupon_teams')
            .select('id,member_count,status,activity_id,expires_at,claim_deadline,created_at')
            .in('id', teamIds)
            .eq('activity_id', activity.id)
            .order('created_at', { ascending: false })
        : { data: [] };
      const list = (activityTeams.data as Array<Pick<TeamRow, 'id' | 'member_count' | 'status' | 'activity_id' | 'expires_at' | 'claim_deadline'>> | null) || [];      const openTeams = list.filter((team) => !this.isTeamClosed(team));
      const latestId = openTeams[0]?.id;
      if (latestId) {
        const { data: latest } = await this.client.from('team_coupon_teams').select('*').eq('id', latestId).maybeSingle();
        if (latest) myTeam = await this.buildTeamView(latest as TeamRow, userId);
      }
      // 每个档位分别统计今天是否使用，不受其它档位历史记录影响
      todayUsedTiers = Array.from(new Set(list.map((team) => team.member_count))).sort((a, b) => a - b);
      await this.closeStaleTeams(userId);
    }

    return {
      merchant,
      activity: {
        id: activity.id,
        title: activity.title,
        subtitle: activity.subtitle,
        status: activity.status,
        enabled: activity.enabled,
        start_at: activity.start_at,
        end_at: activity.end_at,
        session_seconds: activity.session_seconds,
        team_ttl_hours: activity.team_ttl_hours,
        claim_ttl_hours: activity.claim_ttl_hours,
        max_attempts: activity.max_attempts,
        max_wins: activity.max_wins,
        draw_interval_ms: activity.draw_interval_ms,
        shake_threshold: activity.shake_threshold ?? 1.2,
      },
      enabled: activity.enabled && activity.status === 'published',
      tiers,
      my_team: myTeam,
      today_used_tiers: todayUsedTiers,
      server_time: this.nowIso(),
    };
  }

  private async buildTeamView(team: TeamRow, userId?: string) {
    const { data: memberData } = await this.client
      .from('team_coupon_members')
      .select('*')
      .eq('team_id', team.id)
      .order('joined_at', { ascending: true });
    const members = (memberData as MemberRow[]) || [];

    let mySession: SessionRow | null = null;
    let myRole = '';
    if (userId) {
      const me = members.find((m) => m.user_id === userId);
      if (me) {
        myRole = me.role;
        const { data: session } = await this.client
          .from('team_coupon_sessions')
          .select('*')
          .eq('member_id', me.id)
          .maybeSingle();
        mySession = (session as SessionRow) || null;
      }
    }
    const now = Date.now();
    const expired =
      (team.status === 'recruiting' && new Date(team.expires_at).getTime() <= now) ||
      (team.status === 'ready' &&
        !!team.claim_deadline &&
        new Date(team.claim_deadline).getTime() <= now);

    return {
      id: team.id,
      activity_id: team.activity_id,
      merchant_id: team.merchant_id,
      member_count: team.member_count,
      target_size: team.target_size,
      status: team.status,
      share_code: team.share_code,
      expires_at: team.expires_at,
      ready_at: team.ready_at,
      claim_deadline: team.claim_deadline,
      expires_soon: expired,
      members: members.map((m) => ({
        user_id: m.user_id,
        nickname: m.nickname || '队友',
        avatar_url: m.avatar_url || '',
        role: m.role,
        joined_at: m.joined_at,
      })),
      joined_count: members.length,
      my_role: myRole,
      my_session: mySession
        ? {
            id: mySession.id,
            status: mySession.status,
            started_at: mySession.started_at,
            ends_at: mySession.ends_at,
            attempt_count: mySession.attempt_count,
            won_count: mySession.won_count,
          }
        : null,
      server_time: this.nowIso(),
    };
  }

  /** 团长：创建队伍（团长自动计入） */
  async createTeam(userId: string, merchantId: number, memberCount: number) {
    if (!userId) throw new ForbiddenException('请先登录');
    const activity = await this.requireActivity(merchantId);
    this.assertActivityOpen(activity);
    if (!TEAM_TIER_SIZES.includes(memberCount as 3 | 5 | 10)) {
      throw new BadRequestException('队伍人数仅支持 3 人 / 5 人 / 10 人三档');
    }
    const rewards = await this.listRewards(activity.id);
    const tierRewards = rewards.filter((item) => item.member_count === memberCount && item.enabled);
    if (!tierRewards.length) throw new BadRequestException('该人数档位暂未配置奖池');

    // 每个组别每人每天 1 次参与机会：今天在该档位已有队伍时不再重复创建
    const todayTeams = await this.findTodayTeams(userId, activity.id, memberCount);
    const activeTeam = todayTeams.find((item) => !this.isTeamClosed(item));
    if (activeTeam) {
      if (activeTeam.status === 'ready') {
        throw new ConflictException(`今天 ${memberCount} 人组的机会已用完，明天再来`);
      }
      const view = await this.buildTeamView(activeTeam, userId);
      return { team: view, already_existed: true };
    }

    const ttlMs = activity.team_ttl_hours * 3600 * 1000;
    const expireAt = Math.min(
      Date.now() + ttlMs,
      activity.end_at ? new Date(activity.end_at).getTime() : Number.MAX_SAFE_INTEGER,
    );
    const insert = {
      activity_id: activity.id,
      merchant_id: activity.merchant_id,
      member_count: memberCount,
      leader_id: userId,
      target_size: memberCount,
      status: 'recruiting',
      share_code: this.randomShareCode(),
      expires_at: new Date(expireAt).toISOString(),
    };
    const { data: created, error } = await this.client
      .from('team_coupon_teams')
      .insert(insert)
      .select('*')
      .single();
    if (error || !created) throw new BadRequestException(error?.message || '创建队伍失败');
    const team = created as TeamRow;

    const profile = await this.getUserProfile(userId);
    const { error: memberError } = await this.client.from('team_coupon_members').insert({
      team_id: team.id,
      user_id: userId,
      nickname: profile?.nick_name || '',
      avatar_url: profile?.avatar_url || '',
      role: 'leader',
    });
    if (memberError) throw new BadRequestException(memberError.message);

    const view = await this.buildTeamView(team, userId);
    return { team: view, already_existed: false };
  }

  /** 北京时间自然日 key（yyyy-mm-dd），用于「每天一次」判定 */
  private beijingDayKey(value: string | Date | null | undefined): string {
    if (!value) return '';
    const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
    if (!Number.isFinite(time)) return '';
    return new Date(time + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }

  /** 队伍是否已失效（终止 / 招募超时 / 领奖超时） */
  private isTeamClosed(team: Pick<TeamRow, 'status' | 'expires_at' | 'claim_deadline'>): boolean {
    if (team.status === 'terminated') return true;
    const deadline = team.status === 'ready' ? team.claim_deadline : team.expires_at;
    return !!deadline && new Date(deadline).getTime() <= Date.now();
  }

  /** 北京时间当天 00:00 对应的 UTC ISO 时间，用于数据库时间范围过滤 */
  private beijingDayStartIso(value: Date = new Date()): string {
    const shifted = new Date(value.getTime() + 8 * 3600 * 1000);
    const date = shifted.toISOString().slice(0, 10);
    return new Date(`${date}T00:00:00+08:00`).toISOString();
  }

  /** 关闭该用户参与过的过期招募队伍及过期领奖队伍，保留历史记录 */
  private async closeStaleTeams(userId: string): Promise<void> {
    const now = this.nowIso();
    const { data: memberships } = await this.client
      .from('team_coupon_members')
      .select('team_id')
      .eq('user_id', userId);
    const ids = Array.from(new Set(((memberships as Array<{ team_id: string }> | null) || []).map((row) => row.team_id)));
    if (!ids.length) return;
    await this.client
      .from('team_coupon_teams')
      .update({ status: 'expired', updated_at: now })
      .in('id', ids)
      .eq('status', 'recruiting')
      .lt('created_at', this.beijingDayStartIso());
    await this.client
      .from('team_coupon_teams')
      .update({ status: 'expired', updated_at: now })
      .in('id', ids)
      .eq('status', 'recruiting')
      .lt('created_at', this.beijingDayStartIso());
    await this.client
      .from('team_coupon_teams')
      .update({ status: 'expired', updated_at: now })
      .in('id', ids)
      .eq('status', 'ready')
      .lte('claim_deadline', now);
  }

  /** 用户在某活动某人数档位下、北京时间「今天」参与过的队伍 */
  private async findTodayTeams(
    userId: string,
    activityId: string,
    memberCount: number,
  ): Promise<TeamRow[]> {
    const { data: mine } = await this.client
      .from('team_coupon_members')
      .select('team_id,joined_at')
      .eq('user_id', userId)
      .gte('joined_at', this.beijingDayStartIso());
    const rows = (mine as Array<{ team_id: string; joined_at: string }> | null) || [];
    const ids = Array.from(new Set(rows.map((item) => item.team_id)));
    if (!ids.length) return [];
    const { data: teams } = await this.client
      .from('team_coupon_teams')
      .select('*')
      .in('id', ids)
      .eq('activity_id', activityId)
      .eq('member_count', memberCount)
      .order('created_at', { ascending: false });
    return (teams as TeamRow[]) || [];
  }

  private async getUserProfile(userId: string) {
    const { data } = await this.client
      .from('users')
      .select('user_id,nick_name,avatar_url')
      .eq('user_id', userId)
      .maybeSingle();
    return data as { user_id: string; nick_name: string | null; avatar_url: string | null } | null;
  }

  async getTeam(teamId: string, userId?: string) {
    const { data, error } = await this.client
      .from('team_coupon_teams')
      .select('*')
      .eq('id', teamId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('队伍不存在');
    return this.buildTeamView(data as TeamRow, userId);
  }

  async getTeamByShareCode(shareCode: string, userId?: string) {
    const { data } = await this.client
      .from('team_coupon_teams')
      .select('*')
      .eq('share_code', shareCode)
      .maybeSingle();
    if (!data) throw new NotFoundException('队伍不存在或分享链接已失效');
    const team = data as TeamRow;
    // 队伍已组队完成 / 招募超时：只有原队员可以查看，其他人不再允许进入组队
    const joinable = team.status === 'recruiting' && new Date(team.expires_at).getTime() > Date.now();
    if (!joinable) {
      let isMember = false;
      if (userId) {
        const { data: mine } = await this.client
          .from('team_coupon_members')
          .select('id')
          .eq('team_id', team.id)
          .eq('user_id', userId)
          .maybeSingle();
        isMember = !!mine;
      }
      if (!isMember) {
        throw new GoneException(`今日 ${team.member_count} 人组已组队完成，不可再组队，明天再来`);
      }
    }
    return this.buildTeamView(team, userId);
  }

  /** 好友：参团（必须在 recruiting 且未超时，最后一个席位只成功一次） */
  async joinTeam(userId: string, teamId: string) {
    if (!userId) throw new ForbiddenException('请先登录');
    const { data: teamData } = await this.client
      .from('team_coupon_teams')
      .select('*')
      .eq('id', teamId)
      .maybeSingle();
    if (!teamData) throw new NotFoundException('队伍不存在');
    const team = teamData as TeamRow;
    if (team.leader_id === userId) {
      return { team: await this.buildTeamView(team, userId), already_member: true };
    }
    if (team.status === 'expired' || new Date(team.expires_at).getTime() <= Date.now()) {
      await this.client
        .from('team_coupon_teams')
        .update({ status: 'expired', updated_at: this.nowIso() })
        .eq('id', team.id)
        .eq('status', 'recruiting');
      throw new GoneException(
        `今日 ${team.member_count} 人组已组队完成，不可再组队，明天再来`,
      );
    }
    if (team.status !== 'recruiting') {
      const view = await this.buildTeamView(team, userId);
      const joined = view.members.some((m) => m.user_id === userId);
      if (!joined) {
        throw new ConflictException(
          `今日 ${team.member_count} 人组已组队完成，不可再组队，明天再来`,
        );
      }
      return { team: view, already_member: true };
    }

    // 每个组别每人每天 1 次参与机会：已满员或已结束的同档队伍才算真正用完机会
    const todayTeams = await this.findTodayTeams(userId, team.activity_id, team.member_count);
    const blockingTeam = todayTeams.find(
      (item) =>
        item.id !== team.id &&
        (item.status === 'ready' || item.status === 'terminated') &&
        !this.isTeamClosed(item),
    );
    if (blockingTeam) {
      throw new ConflictException(`今天 ${team.member_count} 人组的机会已用完，明天再来`);
    }
    // 招募中且未开奖的旧队伍不消耗机会：自动退出旧队，避免同一人占两个名额
    const staleTeam = todayTeams.find((item) => item.id !== team.id && item.status === 'recruiting');
    if (staleTeam) {
      await this.client
        .from('team_coupon_members')
        .delete()
        .eq('team_id', staleTeam.id)
        .eq('user_id', userId);
    }

    const profile = await this.getUserProfile(userId);
    const { error: insertError } = await this.client
      .from('team_coupon_members')
      .insert({
        team_id: team.id,
        user_id: userId,
      nickname: profile?.nick_name || '',
      avatar_url: profile?.avatar_url || '',
      role: 'member',
    });
    if (insertError && !`${insertError.message}`.includes('duplicate')) {
      throw new BadRequestException(insertError.message);
    }

    const { data: memberData } = await this.client
      .from('team_coupon_members')
      .select('*')
      .eq('team_id', team.id);
    const members = (memberData as MemberRow[]) || [];
    if (members.length > team.target_size) {
      // 并发抢最后席位失败：回滚本次加入
      await this.client
        .from('team_coupon_members')
        .delete()
        .eq('team_id', team.id)
        .eq('user_id', userId);
      throw new ConflictException('手慢了，队伍已满员');
    }

    if (members.length >= team.target_size) {
      const { data: activity } = await this.client
        .from('team_coupon_activities')
        .select('claim_ttl_hours,end_at,title')
        .eq('id', team.activity_id)
        .maybeSingle();
      const claimTtl = Number(
        (activity as { claim_ttl_hours?: number } | null)?.claim_ttl_hours || 24,
      );
      const endAt = (activity as { end_at?: string | null } | null)?.end_at;
      const deadline = Math.min(
        Date.now() + claimTtl * 3600 * 1000,
        endAt ? new Date(endAt).getTime() : Number.MAX_SAFE_INTEGER,
      );
      await this.client
        .from('team_coupon_teams')
        .update({
          status: 'ready',
          ready_at: this.nowIso(),
          claim_deadline: new Date(deadline).toISOString(),
          updated_at: this.nowIso(),
        })
        .eq('id', team.id)
        .eq('status', 'recruiting');

      // 组队满人：推送微信订阅消息「组队成功，可以去摇券」
      const title = (activity as { title?: string } | null)?.title || '组队摇券';
      void this.notifyTeamReady(team.id, team.target_size, title);
    }

    const { data: fresh } = await this.client
      .from('team_coupon_teams')
      .select('*')
      .eq('id', team.id)
      .maybeSingle();
    return {
      team: await this.buildTeamView((fresh as TeamRow) || team, userId),
      already_member: false,
    };
  }

  /** 每位成员各自开始 30 秒，重复调用返回同一会话（不重置时间） */
  async startSession(userId: string, teamId: string) {
    if (!userId) throw new ForbiddenException('请先登录');
    const { data: teamData } = await this.client
      .from('team_coupon_teams')
      .select('*')
      .eq('id', teamId)
      .maybeSingle();
    if (!teamData) throw new NotFoundException('队伍不存在');
    const team = teamData as TeamRow;
    if (team.status !== 'ready') throw new ConflictException('队伍还未满员，暂时不能开始');

    const { data: meData } = await this.client
      .from('team_coupon_members')
      .select('*')
      .eq('team_id', team.id)
      .eq('user_id', userId)
      .maybeSingle();
    if (!meData) throw new ForbiddenException('你不在该队伍中');
    const me = meData as MemberRow;

    const { data: existSession } = await this.client
      .from('team_coupon_sessions')
      .select('*')
      .eq('member_id', me.id)
      .maybeSingle();
    if (existSession) {
      const session = existSession as SessionRow;
      const expired = new Date(session.ends_at).getTime() <= Date.now();
      if (!expired) {
        return { session: this.toSessionView(session), replayed: true, server_time: this.nowIso() };
      }
      // 会话已过期：
      // 1) 已摇过 → 直接引导查看结果
      // 2) 从未摇过（历史前端结构不匹配导致机会被浪费）→ 重置同长窗口，允许重新开始
      if ((session.attempt_count || 0) > 0) {
        throw new GoneException('本次摇券已结束，请查看领取结果');
      }
      const duration = Math.max(1000, new Date(session.ends_at).getTime() - new Date(session.started_at).getTime());
      const startedAt = new Date();
      const endsAt = new Date(startedAt.getTime() + duration);
      const { error: resetErr } = await this.client
        .from('team_coupon_sessions')
        .update({ started_at: startedAt.toISOString(), ends_at: endsAt.toISOString(), status: 'running' })
        .eq('id', session.id);
      if (resetErr) throw new BadRequestException(resetErr.message);
      return {
        session: this.toSessionView({ ...session, started_at: startedAt.toISOString(), ends_at: endsAt.toISOString(), status: 'running' }),
        replayed: false,
        server_time: this.nowIso(),
      };
    }

    const deadline = team.claim_deadline
      ? new Date(team.claim_deadline).getTime()
      : team.ready_at
        ? new Date(team.ready_at).getTime() + 24 * 3600 * 1000
        : Number.MAX_SAFE_INTEGER;
    if (Date.now() >= deadline) throw new GoneException('开抢时间已过');

    const { data: activity } = await this.client
      .from('team_coupon_activities')
      .select('session_seconds')
      .eq('id', team.activity_id)
      .maybeSingle();
    const seconds = Number((activity as { session_seconds?: number } | null)?.session_seconds || 30);
    const startedAt = Date.now();
    const { data: created, error } = await this.client
      .from('team_coupon_sessions')
      .insert({
        member_id: me.id,
        team_id: team.id,
        user_id: userId,
        status: 'running',
        started_at: new Date(startedAt).toISOString(),
        ends_at: new Date(startedAt + seconds * 1000).toISOString(),
        attempt_count: 0,
        won_count: 0,
      })
      .select('*')
      .single();
    if (error && !`${error.message}`.includes('duplicate')) {
      throw new BadRequestException(error.message);
    }
    if (error && created === null) {
      const { data: again } = await this.client
        .from('team_coupon_sessions')
        .select('*')
        .eq('member_id', me.id)
        .maybeSingle();
      const session = again as SessionRow;
      return { session: this.toSessionView(session), replayed: true, server_time: this.nowIso() };
    }
    const session = created as SessionRow;
    return { session: this.toSessionView(session), replayed: false, server_time: this.nowIso() };
  }

  /** 会话视图：与 status 接口 my_session 结构一致，前端 SessionView 直接消费 */
  private toSessionView(session: SessionRow) {
    return {
      id: session.id,
      status: session.status,
      started_at: session.started_at,
      ends_at: session.ends_at,
      attempt_count: session.attempt_count,
      won_count: session.won_count,
    };
  }

  async getSession(userId: string, sessionId: string) {
    const { data } = await this.client
      .from('team_coupon_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();
    if (!data) throw new NotFoundException('摇券记录不存在');
    const session = data as SessionRow;
    if (session.user_id !== userId) throw new ForbiddenException('无权查看他人摇券记录');
    const { data: voucherData } = await this.client
      .from('team_coupon_vouchers')
      .select('*')
      .eq('owner_id', userId)
      .eq('activity_id', session.team_id ? undefined : undefined);
    const { data: drawData } = await this.client
      .from('team_coupon_draws')
      .select('id,reward_id,result,created_at')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: false })
      .limit(20);
    const drawIds = ((drawData as Array<{ id: string }>) || []).map((d) => d.id);
    let vouchers: VoucherRow[] = [];
    if (drawIds.length) {
      const { data } = await this.client
        .from('team_coupon_vouchers')
        .select('*')
        .in('draw_id', drawIds);
      vouchers = (data as VoucherRow[]) || [];
    }
    void voucherData;
    return {
      session: {
        id: session.id,
        status: session.status,
        started_at: session.started_at,
        ends_at: session.ends_at,
        attempt_count: session.attempt_count,
        won_count: session.won_count,
      },
      vouchers: vouchers.map((v) => this.toVoucherDto(v)),
      server_time: this.nowIso(),
    };
  }

  /** 单次摇券：服务端校时、限频、限次、按权重抽取、条件扣库存、同事务入账 */
  async draw(userId: string, sessionId: string, requestId: string) {
    if (!userId) throw new ForbiddenException('请先登录');
    if (!requestId) throw new BadRequestException('缺少请求标识');

    const { data: sessionData } = await this.client
      .from('team_coupon_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();
    if (!sessionData) throw new NotFoundException('摇券记录不存在');
    const session = sessionData as SessionRow;
    if (session.user_id !== userId) throw new ForbiddenException('无权操作他人摇券记录');

    // 幂等：同一 request_id 直接返回原结果
    const { data: existed } = await this.client
      .from('team_coupon_draws')
      .select('*')
      .eq('session_id', sessionId)
      .eq('request_id', requestId)
      .maybeSingle();
    if (existed) {
      return this.buildDrawResult(sessionId, existed as { id: string; result: string; reward_id: string | null });
    }

    const { data: teamData } = await this.client
      .from('team_coupon_teams')
      .select('*')
      .eq('id', session.team_id)
      .maybeSingle();
    const team = teamData as TeamRow;
    if (!team) throw new NotFoundException('队伍不存在');

    const { data: activityData } = await this.client
      .from('team_coupon_activities')
      .select('*')
      .eq('id', team.activity_id)
      .maybeSingle();
    if (!activityData) throw new NotFoundException('活动不存在');
    const activity = activityData as ActivityRow;
    if (activity.status === 'terminated') throw new GoneException('活动已紧急终止');
    if (!activity.enabled) throw new ForbiddenException('活动已关闭');

    const now = Date.now();
    if (now >= new Date(session.ends_at).getTime()) {
      throw new GoneException('本次摇券时间已结束');
    }
    // 每一场摇券最多获得一份奖品，中奖后立即结束本场。
    if (session.won_count >= 1 || session.status !== 'running') {
      throw new GoneException('本场已获得奖品，请查看我的奖品');
    }
    if (session.attempt_count >= activity.max_attempts) {
      throw new HttpException('本次摇券次数已用完', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (
      session.last_draw_at &&
      now - new Date(session.last_draw_at).getTime() < activity.draw_interval_ms
    ) {
      throw new HttpException('摇动太快了，请稍后再试', HttpStatus.TOO_MANY_REQUESTS);
    }

    // 先条件占位：同一时刻只允许一个请求处理该场次，避免重复请求/多点点击并发发奖。
    const reservedAt = this.nowIso();
    const { data: reserved, error: reserveError } = await this.client
      .from('team_coupon_sessions')
      .update({ attempt_count: session.attempt_count + 1, last_draw_at: reservedAt })
      .eq('id', sessionId)
      .eq('user_id', userId)
      .eq('status', 'running')
      .eq('won_count', 0)
      .eq('attempt_count', session.attempt_count)
      .select('id')
      .maybeSingle();
    if (reserveError) throw new BadRequestException(reserveError.message);
    if (!reserved) {
      throw new HttpException('本场抽奖正在处理中或已经结束', HttpStatus.TOO_MANY_REQUESTS);
    }

    const tierRewards = (await this.listRewards(activity.id)).filter(
      (item) => item.member_count === team.member_count && item.enabled,
    );
    // 中奖概率按后台配置的百分比发放：每个奖品 weight 即中奖概率(%)，档位总概率 ≤ 100，
    // 未覆盖的部分为「未中奖」。兜底奖不占概率，正常奖品抽完或概率未命中时补位，
    // 兜底奖份数也抽完后回落为「谢谢惠顾」（纯文案，不发券）
    const normalRewards = tierRewards.filter((item) => !item.is_fallback && item.weight > 0);
    const fallbackReward = tierRewards.find((item) => item.is_fallback) || null;
    const seq = session.attempt_count + 1;
    const canWin = session.won_count < activity.max_wins;

    let wonReward: RewardRow | null = null;
    if (canWin && normalRewards.length) {
      // 最多重试 6 次，避免库存竞争导致虚假中奖
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const candidates = normalRewards.filter((item) => item.remaining_stock > 0);
        if (!candidates.length) break;
        // 百分位随机数 0.00 ~ 99.99，逐个扣减概率区间
        let roll = crypto.randomInt(0, 10000) / 100;
        let picked: RewardRow | null = null;
        for (const item of candidates) {
          if (roll < item.weight) {
            picked = item;
            break;
          }
          roll -= item.weight;
        }
        // 落在总概率之外 → 本次未中奖
        if (!picked) break;
        const stocked = await this.takeStock(picked);
        if (stocked) {
          wonReward = picked;
          break;
        }
        picked.remaining_stock = 0;
      }
    }
    // 兜底奖补位：正常奖品没抽中时兜底（kind=thanks 只返回文案，不发券）
    if (canWin && !wonReward && fallbackReward && fallbackReward.kind !== 'thanks') {
      const stocked = await this.takeStock(fallbackReward);
      if (stocked) wonReward = fallbackReward;
    }
    // 谢谢惠顾文案：优先用后台配置的兜底文案，未配置时用默认俏皮话术
    const thanksTitle = fallbackReward?.kind === 'thanks' ? fallbackReward.title : '差一点点就中了';
    const thanksSubtitle =
      fallbackReward?.kind === 'thanks'
        ? fallbackReward.subtitle || ''
        : '好运正在赶来的路上，缓一秒再摇更灵～';

    const { data: drawData, error: drawError } = await this.client
      .from('team_coupon_draws')
      .insert({
        session_id: sessionId,
        request_id: requestId,
        seq,
        reward_id: wonReward?.id || null,
        result: wonReward ? 'won' : 'miss',
      })
      .select('*')
      .single();
    if (drawError) {
      if (`${drawError.message}`.includes('duplicate')) {
        const { data: again } = await this.client
          .from('team_coupon_draws')
          .select('*')
          .eq('session_id', sessionId)
          .eq('request_id', requestId)
          .maybeSingle();
        if (again) {
          return this.buildDrawResult(
            sessionId,
            again as { id: string; result: string; reward_id: string | null },
          );
        }
      }
      // 入账失败要把已扣库存补回，避免库存被吞
      if (wonReward) {
        await this.client
          .from('team_coupon_rewards')
          .update({ remaining_stock: wonReward.remaining_stock, updated_at: this.nowIso() })
          .eq('id', wonReward.id);
      }
      throw new BadRequestException(drawError.message);
    }
    const draw = drawData as { id: string; result: string; reward_id: string | null };

    let voucher: VoucherRow | null = null;
    if (wonReward) {
      const expiresAt = new Date(
        Date.now() + (wonReward.validity_days || 7) * 24 * 3600 * 1000,
      ).toISOString();
      const { data: voucherData, error: voucherError } = await this.client
        .from('team_coupon_vouchers')
        .insert({
          owner_id: userId,
          merchant_id: activity.merchant_id,
          activity_id: activity.id,
          reward_id: wonReward.id,
          draw_id: draw.id,
          kind: wonReward.kind,
          title: wonReward.title,
          amount_cent: wonReward.amount_cent,
          min_spend_cent: wonReward.min_spend_cent,
          discount_bps: wonReward.discount_bps,
          discount_cap_cent: wonReward.discount_cap_cent,
          product_ids: wonReward.product_ids || [],
          product_names: wonReward.product_names || [],
          status: 'unused',
          code: this.randomCode(8),
          expires_at: expiresAt,
        })
        .select('*')
        .single();
      if (voucherError) {
        await this.client.from('team_coupon_draws').delete().eq('id', draw.id);
        await this.client
          .from('team_coupon_rewards')
          .update({ remaining_stock: wonReward.remaining_stock, updated_at: this.nowIso() })
          .eq('id', wonReward.id);
        throw new BadRequestException(voucherError.message);
      }
      voucher = voucherData as VoucherRow;
      // 奖品落地：商品券生成待核销订单、现金券/折扣券写入「我的优惠券」，并打上来源标签
      await this.grantRewardSideEffects(voucher, activity);
      // 中奖：推送微信订阅消息「恭喜中奖」
      void this.notifyPrizeWon(userId, wonReward.title);
    }

    const nextAttempt = session.attempt_count + 1;
    const nextWon = session.won_count + (voucher ? 1 : 0);
    await this.client
      .from('team_coupon_sessions')
      .update({
        attempt_count: nextAttempt,
        won_count: nextWon,
        last_draw_at: this.nowIso(),
        status: voucher || now >= new Date(session.ends_at).getTime() ? 'ended' : 'running',
      })
      .eq('id', sessionId);

    return {
      result: voucher ? 'won' : 'miss',
      voucher: voucher ? this.toVoucherDto(voucher) : null,
      attempt_count: nextAttempt,
      won_count: nextWon,
      ends_at: session.ends_at,
      // 未中奖时返回兜底/谢谢惠顾文案，前端直接展示
      miss_title: voucher ? null : thanksTitle,
      miss_subtitle: voucher ? null : thanksSubtitle,
      max_wins_reached: Boolean(voucher) || nextWon >= 1,
      server_time: this.nowIso(),
    };
  }

  /**
   * 原子扣减奖品库存：乐观锁 + 少量重试，并发抢同一份奖品时不会超发
   * @returns true 表示扣减成功；false 表示库存已耗尽
   */
  private async takeStock(reward: RewardRow): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (reward.remaining_stock <= 0) return false;
      const { data: updated, error } = await this.client
        .from('team_coupon_rewards')
        .update({ remaining_stock: reward.remaining_stock - 1, updated_at: this.nowIso() })
        .eq('id', reward.id)
        .eq('remaining_stock', reward.remaining_stock)
        .select('id,remaining_stock')
        .maybeSingle();
      if (!error && updated) return true;
      // 并发冲突：回读最新库存后重试
      const { data: fresh } = await this.client
        .from('team_coupon_rewards')
        .select('remaining_stock')
        .eq('id', reward.id)
        .maybeSingle();
      const left = (fresh as { remaining_stock: number } | null)?.remaining_stock;
      if (left === undefined || left === null || left <= 0) return false;
      reward.remaining_stock = left;
    }
    return false;
  }

  /**
   * 按 requestId 查询抽奖结果（网络异常恢复专用）。
   * 只查询，不重新抽取；查不到记录时返回 NOTFOUND，由客户端决定回到可摇状态。
   */
  async getDrawByRequestId(userId: string, sessionId: string, requestId: string) {
    if (!userId) throw new ForbiddenException('请先登录');
    if (!requestId) throw new BadRequestException('缺少请求标识');
    const { data: sessionData } = await this.client
      .from('team_coupon_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();
    if (!sessionData) throw new NotFoundException('摇券记录不存在');
    const session = sessionData as SessionRow;
    if (session.user_id !== userId) throw new ForbiddenException('无权操作他人摇券记录');

    const { data: draw } = await this.client
      .from('team_coupon_draws')
      .select('*')
      .eq('session_id', sessionId)
      .eq('request_id', requestId)
      .maybeSingle();
    if (!draw) {
      return { status: 'NOTFOUND', data: null, server_time: this.nowIso() };
    }
    const result = await this.buildDrawResult(
      sessionId,
      draw as { id: string; result: string; reward_id: string | null },
    );
    return { status: 'COMPLETED', data: result, server_time: this.nowIso() };
  }

  private async buildDrawResult(
    sessionId: string,
    draw: { id: string; result: string; reward_id: string | null },
  ) {
    const { data: sessionData } = await this.client
      .from('team_coupon_sessions')
      .select('*')
      .eq('id', sessionId)
      .maybeSingle();
    const session = sessionData as SessionRow;
    let voucher: VoucherRow | null = null;
    if (draw.reward_id) {
      const { data } = await this.client
        .from('team_coupon_vouchers')
        .select('*')
        .eq('draw_id', draw.id)
        .maybeSingle();
      voucher = (data as VoucherRow) || null;
    }
    let missTitle: string | null = null;
    let missSubtitle: string | null = null;
    if (draw.result === 'miss' && session?.team_id) {
      const { data: teamData } = await this.client
        .from('team_coupon_teams')
        .select('activity_id,member_count')
        .eq('id', session.team_id)
        .maybeSingle();
      const team = teamData as { activity_id: string; member_count: number } | null;
      if (team) {
        const { data: fbData } = await this.client
          .from('team_coupon_rewards')
          .select('kind,title,subtitle')
          .eq('activity_id', team.activity_id)
          .eq('member_count', team.member_count)
          .eq('is_fallback', true)
          .eq('enabled', true)
          .maybeSingle();
        const fb = fbData as { kind: string; title: string; subtitle: string | null } | null;
        missTitle = fb?.kind === 'thanks' ? fb.title : '差一点点就中了';
        missSubtitle =
          fb?.kind === 'thanks' ? fb.subtitle || '' : '好运正在赶来的路上，缓一秒再摇更灵～';
      }
    }
    return {
      result: draw.result,
      voucher: voucher ? this.toVoucherDto(voucher) : null,
      attempt_count: session?.attempt_count || 0,
      won_count: session?.won_count || 0,
      ends_at: session?.ends_at || null,
      session: session ? this.toSessionView(session) : null,
      miss_title: missTitle,
      miss_subtitle: missSubtitle,
      max_wins_reached: Boolean(voucher) || Number(session?.won_count || 0) >= 1,
      server_time: this.nowIso(),
      replayed: true,
    };
  }

  /**
   * 奖品落地：中奖后把奖品同步到对应业务单据，并打上「组队摇券」来源标签，便于后续查询核对
   * - 商品券 goods：直接生成一笔待核销订单（带核销码），在我的订单可查、到店扫码核销
   * - 现金券 cash / 指定商品折扣券 item_discount：写入「我的优惠券」，下单时可用
   */
  private async grantRewardSideEffects(voucher: VoucherRow, activity: ActivityRow): Promise<void> {
    try {
      const nowIso = this.nowIso();
      const productIds = Array.isArray(voucher.product_ids) ? voucher.product_ids : [];
      if (voucher.kind === 'goods') {
        const productId = productIds.length ? String(productIds[0]) : null;
        let packageName = voucher.title;
        let packagePrice = 0;
        if (productId) {
          const { data: pkg } = await this.client
            .from('packages')
            .select('name,price')
            .eq('id', productId)
            .maybeSingle();
          const p = pkg as { name?: string; price?: number | string } | null;
          if (p) {
            packageName = p.name || packageName;
            packagePrice = Number(p.price) || 0;
          }
        }
        const { data: merchant } = await this.client
          .from('merchants')
          .select('name')
          .eq('id', activity.merchant_id)
          .maybeSingle();
        const shopName = (merchant as { name?: string } | null)?.name || null;
        const randDigits = (len: number): string => {
          let s = String(Math.floor(1 + Math.random() * 9));
          for (let i = 1; i < len; i += 1) s += String(Math.floor(Math.random() * 10));
          return s;
        };
        const d = new Date();
        const dateStr = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
        const { error: orderError } = await this.client.from('orders').insert({
          id: `tc_${voucher.id}`,
          user_id: voucher.owner_id,
          package_id: productId,
          package_name: packageName,
          price: '0',
          original_price: String(packagePrice),
          quantity: 1,
          verified_count: 0,
          refunded_quantity: 0,
          points_awarded: 0,
          verification_code: voucher.code,
          shop_name: shopName,
          order_no: `${randDigits(6)}${dateStr}${randDigits(5)}`,
          status: 'paid',
          original_amount: packagePrice.toFixed(2),
          discount_amount: packagePrice.toFixed(2),
          pay_amount: '0.00',
          expire_at: voucher.expires_at,
          paid_at: nowIso,
          source: 'team_coupon',
          source_label: '组队摇券',
          source_ref_id: voucher.id,
        });
        if (orderError) {
          this.logger.error(
            `[组队摇券] 订单创建失败 voucher=${voucher.id}: ${orderError.message} | ${orderError.details || ''} | ${orderError.hint || ''}`,
          );
        }
        return;
      }
      if (voucher.kind === 'cash' || voucher.kind === 'item_discount') {
        const isDiscount = voucher.kind === 'item_discount';
        // 指定商品折扣券绑定具体商品，只在该商品下单时可用
        const packageId = isDiscount && productIds.length ? String(productIds[0]) : null;
        const bps = Number(voucher.discount_bps || 0);
        const discountRate = isDiscount && bps > 0 && bps < 10000 ? Number((bps / 1000).toFixed(1)) : 10;
        const { error: couponError } = await this.client.from('discount_coupons').insert({
          id: `tc_${voucher.id}`,
          code: voucher.code,
          user_id: voucher.owner_id,
          merchant_id: activity.merchant_id,
          package_id: packageId,
          title: voucher.title,
          amount: voucher.kind === 'cash' ? Number(voucher.amount_cent || 0) / 100 : 0,
          discount_rate: discountRate,
          discount_cap: isDiscount ? Number(voucher.discount_cap_cent || 0) / 100 : 0,
          min_spend: Number(voucher.min_spend_cent || 0) / 100,
          status: 'unused',
          source: 'team_coupon',
          expire_at: voucher.expires_at,
        });
        if (couponError) {
          this.logger.error(
            `[组队摇券] 优惠券创建失败 voucher=${voucher.id} kind=${voucher.kind}: ${couponError.message} | ${couponError.details || ''} | ${couponError.hint || ''}`,
          );
        }
      }
    } catch (err) {
      this.logger.error(
        `[组队摇券] 奖品落地失败 voucher=${voucher.id} kind=${voucher.kind}: ${(err as Error).message}`,
      );
    }
  }

  private toVoucherDto(v: VoucherRow) {
    const expired = v.expires_at ? new Date(v.expires_at).getTime() <= Date.now() : false;
    const status = v.status === 'unused' && expired ? 'expired' : v.status;
    return {
      id: v.id,
      merchant_id: v.merchant_id,
      kind: v.kind,
      title: v.title,
      amount_cent: v.amount_cent,
      min_spend_cent: v.min_spend_cent,
      discount_bps: v.discount_bps,
      discount_cap_cent: v.discount_cap_cent,
      product_ids: v.product_ids || [],
      product_names: v.product_names || [],
      // 指定商品折扣券绑定首个商品 id，供「我的优惠券」点击直达商品详情下单
      product_id:
        v.kind === 'item_discount' && Array.isArray(v.product_ids) && v.product_ids.length
          ? String(v.product_ids[0])
          : null,
      // 商品券发奖时会生成一笔订单（id = tc_<voucherId>），供前端直达订单详情
      order_id: v.kind === 'goods' ? `tc_${v.id}` : null,
      status,
      code: status === 'unused' ? v.code : `${v.code.slice(0, 2)}****${v.code.slice(-2)}`,
      expires_at: v.expires_at,
      used_at: v.used_at,
      created_at: v.created_at,
    };
  }

  /** 我的优惠券（新券独立台账） */
  async listVouchers(userId: string, status?: string, merchantId?: number) {
    if (!userId) throw new ForbiddenException('请先登录');
    let query = this.client.from('team_coupon_vouchers').select('*').eq('owner_id', userId);
    if (merchantId) query = query.eq('merchant_id', merchantId);
    const { data, error } = await query.order('created_at', { ascending: false }).limit(100);
    if (error) throw new BadRequestException(error.message);
    const list = ((data as VoucherRow[]) || []).map((v) => this.toVoucherDto(v));
    if (!status || status === 'all') return list;
    return list.filter((v) => v.status === status);
  }

  /** 下单前试算：金额券直接抵，商品券不抵金额，指定商品折扣只打折匹配商品 */
  async quote(
    userId: string,
    payload: { package_id: string; quantity?: number; voucher_id: string },
  ) {
    if (!userId) throw new ForbiddenException('请先登录');
    const quantity = Math.max(1, Number(payload.quantity || 1));
    const { data: voucherData } = await this.client
      .from('team_coupon_vouchers')
      .select('*')
      .eq('id', payload.voucher_id)
      .maybeSingle();
    if (!voucherData) throw new NotFoundException('优惠券不存在');
    const voucher = voucherData as VoucherRow;
    if (voucher.owner_id !== userId) throw new ForbiddenException('无权使用他人优惠券');
    const dto = this.toVoucherDto(voucher);
    if (dto.kind === 'goods') {
      return {
        eligible: false,
        reason: '商品券需到店出示核销码使用，不参与套餐抵扣',
        discount_cent: 0,
        payable_cent: 0,
      };
    }
    if (dto.status !== 'unused') {
      return { eligible: false, reason: '优惠券已使用或已过期', discount_cent: 0, payable_cent: 0 };
    }

    const { data: packageData } = await this.client
      .from('packages')
      .select('id,name,price,merchant_id,combinations')
      .eq('id', payload.package_id)
      .maybeSingle();
    if (!packageData) throw new NotFoundException('套餐不存在');
    const pkg = packageData as {
      id: string;
      name: string;
      price: string;
      merchant_id: string | null;
      combinations: unknown;
    };
    if (String(pkg.merchant_id) !== String(voucher.merchant_id)) {
      return { eligible: false, reason: '该优惠券仅限原门店使用', discount_cent: 0, payable_cent: 0 };
    }
    const baseCent = Math.round(Number(pkg.price) * 100) * quantity;
    if (baseCent < voucher.min_spend_cent) {
      return {
        eligible: false,
        reason: `还差 ${((voucher.min_spend_cent - baseCent) / 100).toFixed(2)} 元可用`,
        discount_cent: 0,
        payable_cent: baseCent,
      };
    }

    let discountCent = 0;
    if (voucher.kind === 'cash') {
      discountCent = Math.min(voucher.amount_cent, baseCent);
    } else if (voucher.kind === 'item_discount') {
      const targets = (voucher.product_names || []).map((name) => name.trim());
      const combos = Array.isArray(pkg.combinations) ? (pkg.combinations as unknown[]) : [];
      // 套餐 combinations 形如 [{ name, items: [{ name, price, quantity }] }]，逐层展开取商品项
      const items: Array<{ name?: string; price?: number | string; count?: number; quantity?: number }> = [];
      combos.forEach((combo) => {
        const c = combo as { name?: string; items?: unknown[] };
        if (Array.isArray(c?.items)) {
          items.push(...(c.items as Array<{ name?: string; price?: number | string; count?: number; quantity?: number }>));
        } else if (c?.name) {
          items.push(c);
        }
      });
      const matched = items.filter((item) => item?.name && targets.includes(String(item.name).trim()));
      if (!matched.length) {
        return {
          eligible: false,
          reason: '该套餐不含优惠券指定商品，无法使用',
          discount_cent: 0,
          payable_cent: baseCent,
        };
      }
      const matchedCent = matched.reduce((sum, item) => {
        const itemPrice = Math.round(Number(item.price || 0) * 100);
        return sum + itemPrice * Math.max(1, Number(item.count || item.quantity || 1));
      }, 0);
      // discount_bps 表示「折后比例 ×10000」（8 折 = 8000），减免额 = 匹配金额 × (10000 - bps) / 10000
      const discountRatio = Math.max(0, Math.min(10000, 10000 - voucher.discount_bps));
      const rawDiscount = Math.round((matchedCent * discountRatio) / 10000) * quantity;
      discountCent = Math.min(
        rawDiscount,
        voucher.discount_cap_cent > 0 ? voucher.discount_cap_cent * quantity : Number.MAX_SAFE_INTEGER,
      );
    }
    if (discountCent > baseCent - 1) discountCent = baseCent - 1;
    return {
      eligible: true,
      reason: '',
      discount_cent: Math.max(discountCent, 0),
      payable_cent: Math.max(baseCent - discountCent, 1),
    };
  }

  /** 门店核销员：按券码核销商品券（一次且仅一次） */
  async redeem(userId: string, merchantId: number, code: string) {
    if (!userId) throw new ForbiddenException('请先登录');
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized) throw new BadRequestException('请输入核销码');
    const { data } = await this.client
      .from('team_coupon_vouchers')
      .select('*')
      .eq('code', normalized)
      .maybeSingle();
    if (!data) throw new NotFoundException('核销码不存在');
    const voucher = data as VoucherRow;
    if (voucher.merchant_id !== Number(merchantId)) {
      throw new ForbiddenException('该券不属于当前门店');
    }
    if (voucher.kind !== 'goods') throw new BadRequestException('该券不是商品券，不支持核销');
    if (voucher.status === 'used') throw new ConflictException('该券已核销，不能重复使用');
    if (voucher.expires_at && new Date(voucher.expires_at).getTime() <= Date.now()) {
      throw new GoneException('该券已过期');
    }
    const { data: updated, error } = await this.client
      .from('team_coupon_vouchers')
      .update({
        status: 'used',
        used_at: this.nowIso(),
        used_merchant_id: Number(merchantId),
      })
      .eq('id', voucher.id)
      .eq('status', 'unused')
      .select('*')
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!updated) throw new ConflictException('该券已被核销');
    return this.toVoucherDto(updated as VoucherRow);
  }

  /** 管理端：读取门店配置 */
  async getAdminConfig(merchantId: number) {
    const merchant = await this.getMerchantName(merchantId);
    const activity = await this.findActivity(merchantId);
    if (!activity) {
      // 门店尚未配置时返回默认骨架，便于管理端直接编辑并首次保存
      return {
        merchant,
        activity: {
          id: '',
          merchant_id: merchantId,
          enabled: false,
          status: 'draft',
          title: '好券，热乎出炉',
          subtitle: '组队摇一摇，券券到手',
          start_at: null,
          end_at: null,
          team_ttl_hours: 24,
          claim_ttl_hours: 24,
          session_seconds: 30,
          draw_interval_ms: 800,
          max_attempts: 30,
          max_wins: DEFAULT_MAX_WINS,
          shake_threshold: 1.2,
          version_no: 0,
          terminated_at: null,
          created_at: null,
          updated_at: null,
        },
        tiers: TEAM_TIER_SIZES.map((count) => ({ member_count: count, rewards: [] })),
        needs_init: true,
      };
    }
    const rewards = await this.listRewards(activity.id);
    const tiers = Array.from(new Set<number>([...TEAM_TIER_SIZES, ...rewards.map((r) => r.member_count)]))
      .sort((a, b) => a - b)
      .map((count) => ({
        member_count: count,
        rewards: rewards
          .filter((r) => r.member_count === count)
          .map((r) => ({
            id: r.id,
            kind: r.kind,
            title: r.title,
            subtitle: r.subtitle,
            amount_cent: r.amount_cent,
            min_spend_cent: r.min_spend_cent,
            discount_bps: r.discount_bps,
            discount_cap_cent: r.discount_cap_cent,
            product_ids: r.product_ids || [],
            product_names: r.product_names || [],
            validity_days: r.validity_days,
            initial_stock: r.initial_stock,
            remaining_stock: r.remaining_stock,
            weight: r.weight,
            enabled: r.enabled,
            is_fallback: r.is_fallback,
          })),
      }));
    return { merchant, activity, tiers };
  }

  /** 管理端：保存草稿（并同步营销模块开关） */
  async saveAdminConfig(merchantId: number, dto: SaveActivityDto) {
    const existing = await this.findActivity(merchantId);
    const payload = {
      merchant_id: merchantId,
      title: dto.title?.trim() || existing?.title || '组队摇券',
      subtitle: dto.subtitle ?? existing?.subtitle ?? '',
      start_at: dto.start_at ?? existing?.start_at ?? null,
      end_at: dto.end_at ?? existing?.end_at ?? null,
      team_ttl_hours: dto.team_ttl_hours ?? existing?.team_ttl_hours ?? 24,
      claim_ttl_hours: dto.claim_ttl_hours ?? existing?.claim_ttl_hours ?? 24,
      session_seconds: dto.session_seconds ?? existing?.session_seconds ?? 30,
      draw_interval_ms: dto.draw_interval_ms ?? existing?.draw_interval_ms ?? 800,
      max_attempts: dto.max_attempts ?? existing?.max_attempts ?? 30,
      max_wins: dto.max_wins ?? existing?.max_wins ?? DEFAULT_MAX_WINS,
      shake_threshold: dto.shake_threshold ?? existing?.shake_threshold ?? 1.2,
      updated_at: this.nowIso(),
    };

    let activityId = existing?.id || '';
    if (existing) {
      const { error } = await this.client
        .from('team_coupon_activities')
        .update(payload)
        .eq('id', existing.id);
      if (error) throw new BadRequestException(error.message);
    } else {
      const { data, error } = await this.client
        .from('team_coupon_activities')
        .insert({ ...payload, status: 'draft', enabled: false })
        .select('*')
        .single();
      if (error || !data) throw new BadRequestException(error?.message || '创建失败');
      activityId = (data as ActivityRow).id;
    }

    if (dto.rewards) {
      // 同一档位的中奖概率合计不能超过 100%，剩余部分自动为「未中奖」
      const rateMap = new Map<number, number>();
      dto.rewards.forEach((item) => {
        if (item.enabled === false || !item.title?.trim()) return;
        // 兜底奖不占用中奖概率
        if (item.is_fallback) return;
        const count = Number(item.member_count);
        if (!TEAM_TIER_SIZES.includes(count as 3 | 5 | 10)) return;
        const rate = Math.min(100, Math.max(1, Math.round(Number(item.weight || 1))));
        rateMap.set(count, (rateMap.get(count) || 0) + rate);
      });
      for (const [count, rate] of rateMap.entries()) {
        if (rate > 100) {
          throw new BadRequestException(`${count} 人池中奖概率合计 ${rate}%，不能超过 100%`);
        }
      }
      const memberCounts = Array.from(
        new Set(
          dto.rewards
            .map((item) => Number(item.member_count))
            .filter((n) => TEAM_TIER_SIZES.includes(n as 3 | 5 | 10)),
        ),
      );
      if (memberCounts.length) {
        const { data: olds } = await this.client
          .from('team_coupon_rewards')
          .select('id')
          .eq('activity_id', activityId);
        const oldIds = ((olds as Array<{ id: string }>) || []).map((r) => r.id);
        if (oldIds.length) {
          await this.client.from('team_coupon_rewards').delete().in('id', oldIds);
        }
      }
      const rows = dto.rewards
        .filter(
          (item) =>
            item.title?.trim() && TEAM_TIER_SIZES.includes(Number(item.member_count) as 3 | 5 | 10),
        )
        .map((item, index) => ({
          activity_id: activityId,
          member_count: Number(item.member_count),
          kind: item.kind,
          title: item.title.trim(),
          subtitle: item.subtitle || '',
          amount_cent: Math.max(0, Math.round(Number(item.amount_cent || 0))),
          min_spend_cent: Math.max(0, Math.round(Number(item.min_spend_cent || 0))),
          discount_bps: Math.max(0, Math.min(10000, Math.round(Number(item.discount_bps || 0)))),
          discount_cap_cent: Math.max(0, Math.round(Number(item.discount_cap_cent || 0))),
          product_ids: item.product_ids || [],
          product_names: item.product_names || [],
          validity_days: Math.max(1, Math.round(Number(item.validity_days || 7))),
          initial_stock: Math.max(0, Math.round(Number(item.initial_stock || 0))),
          remaining_stock: Math.max(
            0,
            Math.round(Number(item.remaining_stock ?? item.initial_stock ?? 0)),
          ),
          // 兜底奖不占概率（weight 固定 0），普通奖品 1~100
          weight: item.is_fallback
            ? 0
            : Math.min(100, Math.max(1, Math.round(Number(item.weight || 1)))),
          user_limit: Math.max(1, Math.round(Number(item.user_limit || 1))),
          sort_order: index,
          enabled: item.enabled !== false,
          is_fallback: !!item.is_fallback,
        }));
      if (rows.length) {
        const { error } = await this.client.from('team_coupon_rewards').insert(rows);
        if (error) throw new BadRequestException(error.message);
      }
    }

    return this.getAdminConfig(merchantId);
  }

  /** 管理端：发布（有奖池才允许发布），并打开营销模块开关 */
  async publish(merchantId: number) {
    const activity = await this.requireActivity(merchantId);
    const rewards = await this.listRewards(activity.id);
    if (!rewards.length) throw new BadRequestException('请先配置至少一个奖池奖品');
    const totalStock = rewards.reduce((sum, item) => sum + item.remaining_stock, 0);
    if (totalStock <= 0) throw new BadRequestException('奖品库存为 0，无法发布');
    const { error } = await this.client
      .from('team_coupon_activities')
      .update({
        status: 'published',
        enabled: true,
        version_no: activity.version_no + 1,
        updated_at: this.nowIso(),
      })
      .eq('id', activity.id);
    if (error) throw new BadRequestException(error.message);
    await this.syncMarketingFeature(merchantId, true);
    return this.getAdminConfig(merchantId);
  }

  /** 管理端：营销模块开关（普通关闭保留已成团队伍，仅阻止新队） */
  async toggle(merchantId: number, enabled: boolean) {
    const existing = await this.findActivity(merchantId);
    if (!existing) {
      if (!enabled) {
        await this.syncMarketingFeature(merchantId, false);
        return { enabled: false, status: 'draft' };
      }
      // 未配置门店首次开启：自动创建默认活动，避免开关点了没反应
      const { data, error } = await this.client
        .from('team_coupon_activities')
        .insert({
          merchant_id: merchantId,
          title: '好券，热乎出炉',
          subtitle: '组队摇一摇，券券到手',
          team_ttl_hours: 24,
          claim_ttl_hours: 24,
          session_seconds: 30,
          draw_interval_ms: 800,
          max_attempts: 30,
          max_wins: DEFAULT_MAX_WINS,
          status: 'draft',
          enabled: true,
          updated_at: this.nowIso(),
        })
        .select('*')
        .single();
      if (error || !data) throw new BadRequestException(error?.message || '创建活动失败');
      await this.syncMarketingFeature(merchantId, true);
      return { enabled: true, status: (data as ActivityRow).status };
    }
    const { error } = await this.client
      .from('team_coupon_activities')
      .update({ enabled, updated_at: this.nowIso() })
      .eq('id', existing.id);
    if (error) throw new BadRequestException(error.message);
    await this.syncMarketingFeature(merchantId, enabled);
    return { enabled, status: existing.status };
  }

  /** 管理端：紧急终止，停止新抽取，已发券仍有效 */
  async terminate(merchantId: number, reason: string) {
    const activity = await this.requireActivity(merchantId);
    const { error } = await this.client
      .from('team_coupon_activities')
      .update({
        status: 'terminated',
        enabled: false,
        terminated_at: this.nowIso(),
        subtitle: reason ? `${activity.subtitle || ''}`.trim() : activity.subtitle,
        updated_at: this.nowIso(),
      })
      .eq('id', activity.id);
    if (error) throw new BadRequestException(error.message);
    await this.client
      .from('team_coupon_teams')
      .update({ status: 'terminated', updated_at: this.nowIso() })
      .eq('activity_id', activity.id)
      .in('status', ['recruiting', 'ready']);
    await this.syncMarketingFeature(merchantId, false);
    return { status: 'terminated', reason };
  }

  /** 与营销模块管理页的开关保持一致（独立 key，不影响其它模块） */
  private async syncMarketingFeature(merchantId: number, enabled: boolean) {
    const { data } = await this.client
      .from('merchants')
      .select('marketing_features')
      .eq('id', merchantId)
      .maybeSingle();
    const current = (data as { marketing_features?: Record<string, boolean> } | null)
      ?.marketing_features || {};
    const next = { ...current, team_coupon: enabled };
    await this.client.from('merchants').update({ marketing_features: next }).eq('id', merchantId);
  }
}
