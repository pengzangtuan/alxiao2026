import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { RequestUser } from '@/auth/decorators';
import { NotificationService } from '../notification/notification.service';
import { CommunityModerationService, PostReviewResult } from './community-moderation.service';

export type CommunityPostType = 'topic' | 'need' | 'merchant_event';

interface RawPost {
  id: string;
  author_id: string;
  author_role: string;
  post_type: string;
  title: string | null;
  content: string;
  images: string[] | null;
  need_category: string | null;
  need_budget: string | null;
  need_deadline: string | null;
  status: string;
  visibility: string;
  tag_id: string | null;
  tag_name: string | null;
  audit_status: string | null;
  audit_method: string | null;
  audit_reason: string | null;
  merchant_id: number | null;
  activity: Record<string, any> | null;
  like_count: number;
  comment_count: number;
  view_count: number;
  published_at: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface AuthorBrief {
  id: string;
  name: string;
  avatar: string | null;
  role: string;
  building: string | null;
  communityName: string | null;
  bio: string | null;
}

interface MerchantBrief {
  id: number;
  name: string;
  logo: string | null;
  address: string | null;
}

const MAX_IMAGES = 9;
const MAX_CONTENT = 1200;
const PAGE_SIZE_DEFAULT = 10;
const PAGE_SIZE_MAX = 30;

const TYPE_ALIAS: Record<string, CommunityPostType> = {
  topic: 'topic',
  need: 'need',
  merchant: 'merchant_event',
  merchant_event: 'merchant_event',
  activity: 'merchant_event',
  merchant_activity: 'merchant_event',
};

function normalizeType(input?: string | null): CommunityPostType {
  const key = String(input || 'topic').trim();
  const found = TYPE_ALIAS[key];
  if (!found) throw new BadRequestException('不支持的内容类型');
  return found;
}

function parseImages(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, MAX_IMAGES);
}

function timeText(iso?: string | null): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diff = Date.now() - ts;
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)}分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)}小时前`;
  if (diff < 2 * day) return '昨天';
  const d = new Date(ts);
  const now = new Date();
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function clampPage(page?: number | string): number {
  const value = Number(page || 1);
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.floor(value);
}

function clampPageSize(size?: number | string): number {
  const value = Number(size || PAGE_SIZE_DEFAULT);
  if (!Number.isFinite(value) || value < 1) return PAGE_SIZE_DEFAULT;
  return Math.min(Math.floor(value), PAGE_SIZE_MAX);
}

@Injectable()
export class CommunityService {
  private readonly logger = new Logger(CommunityService.name);

  constructor(
    private readonly moderation: CommunityModerationService,
    private readonly notificationService: NotificationService,
  ) {}

  private client() {
    return getSupabaseClient();
  }

  // ---------- 作者 / 商家信息补齐 ----------

  private async buildAuthorMap(userIds: string[]): Promise<Map<string, AuthorBrief>> {
    const map = new Map<string, AuthorBrief>();
    const ids = Array.from(new Set(userIds.filter(Boolean)));
    if (!ids.length) return map;

    const { data: users, error } = await this.client()
      .from('users')
      .select('user_id, nick_name, avatar_url, role')
      .in('user_id', ids);
    if (error) this.logger.warn(`查询用户失败: ${error.message}`);

    const { data: profiles } = await this.client()
      .from('community_user_profiles')
      .select('user_id, community_name, building, bio')
      .in('user_id', ids);

    const profileMap = new Map<string, Record<string, any>>();
    (profiles || []).forEach((row: Record<string, any>) => profileMap.set(row.user_id, row));

    ids.forEach((id) => {
      const user = (users || []).find((row: Record<string, any>) => row.user_id === id);
      const profile = profileMap.get(id) || {};
      map.set(id, {
        id,
        name: user?.nick_name || '邻里用户',
        avatar: user?.avatar_url || null,
        role: user?.role || 'consumer',
        building: profile.building || null,
        communityName: profile.community_name || null,
        bio: profile.bio || null,
      });
    });
    return map;
  }

  private async buildMerchantMap(merchantIds: number[]): Promise<Map<number, MerchantBrief>> {
    const map = new Map<number, MerchantBrief>();
    const ids = Array.from(new Set(merchantIds.filter((id) => Number.isFinite(id))));
    if (!ids.length) return map;
    const { data } = await this.client()
      .from('merchants')
      .select('id, name, logo, address')
      .in('id', ids);
    (data || []).forEach((row: Record<string, any>) => {
      map.set(Number(row.id), {
        id: Number(row.id),
        name: row.name || '附近商家',
        logo: row.logo || null,
        address: row.address || null,
      });
    });
    return map;
  }

  private async likedIds(user: RequestUser | null, postIds: string[]): Promise<Set<string>> {
    if (!user || !postIds.length) return new Set();
    const { data } = await this.client()
      .from('community_likes')
      .select('target_id')
      .eq('target_type', 'post')
      .eq('user_id', user.userId)
      .in('target_id', postIds);
    return new Set((data || []).map((row: Record<string, any>) => String(row.target_id)));
  }

  private async hiddenIds(user: RequestUser | null): Promise<Set<string>> {
    if (!user) return new Set();
    const { data } = await this.client()
      .from('community_hides')
      .select('post_id')
      .eq('user_id', user.userId);
    return new Set((data || []).map((row: Record<string, any>) => String(row.post_id)));
  }

  private async decoratePosts(
    rows: RawPost[],
    user: RequestUser | null,
  ): Promise<Record<string, any>[]> {
    if (!rows.length) return [];
    const authorMap = await this.buildAuthorMap(rows.map((row) => row.author_id));
    const merchantMap = await this.buildMerchantMap(
      rows.map((row) => Number(row.merchant_id)).filter((id) => Number.isFinite(id)),
    );
    const liked = await this.likedIds(
      user,
      rows.map((row) => row.id),
    );

    return rows.map((row) => {
      const author = authorMap.get(row.author_id);
      const merchant = row.merchant_id ? merchantMap.get(Number(row.merchant_id)) : undefined;
      const activity = row.activity || null;
      return {
        id: row.id,
        type: normalizeType(row.post_type),
        title: row.title || '',
        content: row.content || '',
        images: row.images || [],
        need: {
          category: row.need_category || '',
          budget: row.need_budget || '',
          deadline: row.need_deadline || '',
        },
        status: row.status || 'open',
        tagName: row.tag_name || '',
        auditStatus: row.audit_status || 'approved',
        auditReason: row.audit_reason || '',
        author: {
          id: row.author_id,
          name: author?.name || '邻里用户',
          avatar: author?.avatar || null,
          role: author?.role || row.author_role || 'consumer',
          building: author?.building || null,
          communityName: author?.communityName || null,
        },
        merchant: merchant
          ? { id: merchant.id, name: merchant.name, logo: merchant.logo, address: merchant.address }
          : null,
        activity: activity
          ? {
              id: activity.id || '',
              title: activity.title || '',
              type: activity.type || '',
              prizeName: activity.prizeName || activity.prize_name || '',
              prizeImage: activity.prizeImage || activity.prize_image || '',
              endTime: activity.endTime || activity.end_time || '',
              remainText: activity.remainText || '',
              path: activity.path || '',
            }
          : null,
        likeCount: Number(row.like_count || 0),
        commentCount: Number(row.comment_count || 0),
        viewCount: Number(row.view_count || 0),
        liked: liked.has(row.id),
        isMine: !!user && user.userId === row.author_id,
        publishedAt: row.published_at,
        timeText: timeText(row.published_at),
      };
    });
  }

  // ---------- 信息流 ----------

  async listFeed(params: {
    tab?: string;
    page?: number | string;
    pageSize?: number | string;
    keyword?: string;
    sort?: string;
    userId?: string;
    user?: RequestUser | null;
  }): Promise<{ list: Record<string, any>[]; page: number; pageSize: number; hasMore: boolean }> {
    return this.queryPosts({
      tab: params.tab,
      page: params.page,
      pageSize: params.pageSize,
      keyword: params.keyword,
      sort: params.sort,
      authorId: params.userId,
      user: params.user || null,
    });
  }

  private async queryPosts(options: {
    tab?: string;
    page?: number | string;
    pageSize?: number | string;
    keyword?: string;
    sort?: string;
    authorId?: string;
    user: RequestUser | null;
  }): Promise<{ list: Record<string, any>[]; page: number; pageSize: number; hasMore: boolean }> {
    const page = clampPage(options.page);
    const pageSize = clampPageSize(options.pageSize);
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const keyword = (options.keyword || '').trim();

    let query = this.client()
      .from('community_posts')
      .select('*')
      .eq('visibility', 'public')
      .is('deleted_at', null);
    if (options.sort === 'hot') {
      query = query
        .order('like_count', { ascending: false })
        .order('comment_count', { ascending: false })
        .order('published_at', { ascending: false });
    } else {
      query = query.order('published_at', { ascending: false });
    }
    query = query.range(from, to);

    const tab = String(options.tab || 'recommend');
    if (tab === 'topic') query = query.eq('post_type', 'topic');
    if (tab === 'need') query = query.eq('post_type', 'need');
    if (tab === 'activity') query = query.eq('post_type', 'merchant_event');
    const viewingOwn = !!options.authorId && options.authorId === options.user?.userId;
    if (options.authorId) query = query.eq('author_id', options.authorId);
    // 未审核通过的内容仅发布者本人（及管理员详情兜底）可见
    if (!viewingOwn) query = query.eq('audit_status', 'approved');
    if (keyword) query = query.or(`content.ilike.%${keyword}%,title.ilike.%${keyword}%`);

    const { data, error } = await query;
    if (error) {
      this.logger.error(`查询信息流失败: ${error.message}`);
      throw new BadRequestException('信息流加载失败，请稍后重试');
    }

    const rows = (data || []) as RawPost[];
    const hidden = await this.hiddenIds(options.user);
    const visibleRows = rows.filter((row) => !hidden.has(row.id));
    const list = await this.decoratePosts(visibleRows, options.user);
    return { list, page, pageSize, hasMore: rows.length >= pageSize };
  }

  async search(keyword: string, user: RequestUser | null) {
    const kw = (keyword || '').trim();
    if (!kw) return { posts: [], users: [] };
    const result = await this.queryPosts({ keyword: kw, pageSize: 20, user });
    const { data: users } = await this.client()
      .from('users')
      .select('user_id, nick_name, avatar_url, role')
      .ilike('nick_name', `%${kw}%`)
      .limit(8);
    return {
      posts: result.list,
      users: (users || []).map((row: Record<string, any>) => ({
        id: row.user_id,
        name: row.nick_name || '邻里用户',
        avatar: row.avatar_url || null,
        role: row.role || 'consumer',
      })),
    };
  }

  // ---------- 详情 ----------

  async getPost(id: string, user: RequestUser | null): Promise<Record<string, any>> {
    const { data, error } = await this.client()
      .from('community_posts')
      .select('*')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle();
    if (error || !data) throw new NotFoundException('内容不存在或已被删除');
    const row = data as RawPost;
    if (row.visibility !== 'public' && row.author_id !== user?.userId) {
      throw new ForbiddenException('内容不可见');
    }
    const isOwnerOrAdmin = row.author_id === user?.userId || user?.role === 'admin' || user?.role === 'super_admin';
    if ((row.audit_status || 'approved') !== 'approved' && !isOwnerOrAdmin) {
      throw new ForbiddenException('内容审核中，暂不可见');
    }
    void (async () => {
      try {
        await this.client()
          .from('community_posts')
          .update({ view_count: Number(row.view_count || 0) + 1 })
          .eq('id', id);
      } catch {
        // 浏览量属于弱一致，失败不影响详情返回
      }
    })();
    const [decorated] = await this.decoratePosts([row], user);
    return decorated;
  }

  // ---------- 标签与审核 ----------

  private normalizeTagName(input?: string | null): string {
    return String(input || '').trim().replace(/\s+/g, ' ').slice(0, 12);
  }

  async listTags(scope?: string) {
    const key = scope === 'need' ? 'need' : 'topic';
    const { data } = await this.client()
      .from('community_tags')
      .select('id, scope, name, use_count')
      .eq('scope', key)
      .eq('status', 'active')
      .order('use_count', { ascending: false })
      .limit(30);
    return {
      scope: key,
      tags: (data || []).map((row: Record<string, any>) => ({
        id: String(row.id),
        name: String(row.name || ''),
        useCount: Number(row.use_count || 0),
      })),
    };
  }

  private async upsertTagUse(
    scope: 'topic' | 'need',
    name: string,
    source: 'ai' | 'user',
    userId: string,
  ): Promise<{ tagId: string | null; tagName: string }> {
    const clean = this.normalizeTagName(name);
    if (!clean) return { tagId: null, tagName: '' };
    const { data: existing } = await this.client()
      .from('community_tags')
      .select('id, use_count')
      .eq('scope', scope)
      .eq('name', clean)
      .maybeSingle();
    if (existing?.id) {
      await this.client()
        .from('community_tags')
        .update({ use_count: Number(existing.use_count || 0) + 1, updated_at: new Date().toISOString() })
        .eq('id', existing.id);
      return { tagId: String(existing.id), tagName: clean };
    }
    const { data: created } = await this.client()
      .from('community_tags')
      .insert({ scope, name: clean, source, use_count: 1, created_by: userId })
      .select('id')
      .single();
    return { tagId: created?.id || null, tagName: clean };
  }

  private async writeAuditLog(postId: string, action: string, operator: string, reason: string): Promise<void> {
    try {
      await this.client().from('community_audit_logs').insert({ post_id: postId, action, operator, reason });
    } catch {
      // 审核日志失败不阻断主流程
    }
  }

  /** AI 审核 + 标签归类（同步执行，AI 不可用时兜底转人工） */
  private async reviewAndTagPost(params: {
    type: CommunityPostType;
    title: string;
    content: string;
    userTag: string;
    userId: string;
  }): Promise<{ auditStatus: string; auditMethod: string; auditReason: string; tagId: string | null; tagName: string }> {
    const scope: 'topic' | 'need' = params.type === 'need' ? 'need' : 'topic';
    let result: PostReviewResult | null = null;
    try {
      const { tags } = await this.listTags(scope);
      result = await this.moderation.reviewPost({
        type: params.type,
        title: params.title,
        content: params.content,
        userTag: params.userTag || undefined,
        existingTags: tags.map((item) => item.name),
      });
    } catch {
      result = null;
    }

    if (!result) {
      const fallback = await this.upsertTagUse(scope, params.userTag, 'user', params.userId);
      return {
        auditStatus: 'manual',
        auditMethod: 'system',
        auditReason: 'AI 审核暂不可用，已转人工审核',
        tagId: fallback.tagId,
        tagName: fallback.tagName,
      };
    }

    // 有相近标签自动归类到相近标签；没有则沿用/新建发布者或 AI 给出的标签
    const finalTagName = params.userTag && result.tagMatched ? result.tagName : params.userTag || result.tagName;
    const tagSource: 'ai' | 'user' = params.userTag && !result.tagMatched ? 'user' : 'ai';
    const resolved = await this.upsertTagUse(scope, finalTagName, tagSource, params.userId);
    return {
      auditStatus: result.decision,
      auditMethod: 'ai',
      auditReason: result.reason,
      tagId: resolved.tagId,
      tagName: resolved.tagName,
    };
  }

  /** 审核结果落地副作用：审核日志 + 站内/微信订阅消息通知 */
  private afterAudit(
    postId: string,
    auditStatus: string,
    auditReason: string,
    titleForNotify: string,
    authorId: string,
  ): void {
    if (auditStatus === 'manual') {
      this.writeAuditLog(postId, 'to_manual', 'system', auditReason);
      void this.notificationService
        .notifyPlatformAdmins('community_audit_manual', {
          post_title: titleForNotify.slice(0, 20) || '无标题',
          post_excerpt: titleForNotify.slice(0, 50),
          reason: auditReason || '系统无法判断内容',
          page: '/pages/community/audit/index',
        })
        .catch(() => undefined);
      return;
    }
    if (auditStatus === 'rejected') {
      this.writeAuditLog(postId, 'rejected', 'system:ai', auditReason);
      void this.pushNotification(
        authorId,
        'community_audit_rejected',
        '内容审核未通过',
        `「${titleForNotify.slice(0, 20)}」未通过审核：${auditReason}，可修改后重新发布`,
        { post_id: postId },
      );
      return;
    }
    this.writeAuditLog(postId, 'approved', 'system:ai', auditReason);
  }

  // ---------- 发布 / 编辑 / 状态 ----------

  private ensureCanPublish(user: RequestUser, type: CommunityPostType) {
    if (type === 'merchant_event' && user.role !== 'merchant' && user.role !== 'admin') {
      throw new ForbiddenException('仅商家可以发布活动内容');
    }
    if (type !== 'merchant_event' && user.role === 'merchant') {
      // 商家可以用普通身份发话题/需求，无需拦截
      return;
    }
  }

  async createPost(
    body: Record<string, any>,
    user: RequestUser,
  ): Promise<Record<string, any>> {
    const type = normalizeType(body?.type);
    this.ensureCanPublish(user, type);

    const content = String(body?.content || '').trim();
    const title = String(body?.title || '').trim();
    if (!content) throw new BadRequestException('说点什么再发布吧');
    if (content.length > MAX_CONTENT) throw new BadRequestException('内容太长了，请精简一下');
    const images = parseImages(body?.images);

    let merchantId: number | null = null;
    let activity: Record<string, any> | null = null;

    if (type === 'merchant_event') {
      if (!user.merchantId) throw new ForbiddenException('当前账号未绑定门店');
      merchantId = user.merchantId;
      const activityId = String(body?.activityId || '').trim();
      if (!activityId) throw new BadRequestException('请选择要关联的活动');
      const { data: activityRow } = await this.client()
        .from('merchant_marketing_activities')
        .select('id, title, type, status, start_time, end_time, config, merchant_id')
        .eq('id', activityId)
        .maybeSingle();
      if (!activityRow) throw new BadRequestException('关联的活动不存在');
      if (Number(activityRow.merchant_id) !== Number(user.merchantId)) {
        throw new ForbiddenException('只能关联本店活动');
      }
      const config = (activityRow.config || {}) as Record<string, any>;
      activity = {
        id: activityRow.id,
        title: activityRow.title,
        type: activityRow.type,
        status: activityRow.status,
        prizeName: config.prize_name || config.prizeName || '',
        prizeImage: config.prize_image || config.prizeImage || '',
        endTime: activityRow.end_time || '',
      };
    }

    let auditStatus = 'approved';
    let auditMethod: string | null = null;
    let auditReason = '';
    let tagId: string | null = null;
    let tagName = '';
    if (type === 'topic' || type === 'need') {
      const reviewed = await this.reviewAndTagPost({
        type,
        title,
        content,
        userTag: this.normalizeTagName(body?.tagName),
        userId: user.userId,
      });
      auditStatus = reviewed.auditStatus;
      auditMethod = reviewed.auditMethod;
      auditReason = reviewed.auditReason;
      tagId = reviewed.tagId;
      tagName = reviewed.tagName;
    }

    const { data, error } = await this.client()
      .from('community_posts')
      .insert({
        author_id: user.userId,
        author_role: user.role,
        post_type: type,
        title: title || null,
        content,
        images,
        need_category: type === 'need' ? String(body?.needCategory || '').trim() || null : null,
        need_budget: type === 'need' ? String(body?.needBudget || '').trim() || null : null,
        need_deadline: type === 'need' ? String(body?.needDeadline || '').trim() || null : null,
        status: 'open',
        visibility: 'public',
        merchant_id: merchantId,
        activity,
        tag_id: tagId,
        tag_name: tagName || null,
        audit_status: auditStatus,
        audit_method: auditMethod,
        audit_reason: auditReason || null,
        reviewed_at: auditStatus === 'approved' || auditStatus === 'rejected' ? new Date().toISOString() : null,
        published_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select('*')
      .single();
    if (error || !data) {
      this.logger.error(`发布失败: ${error?.message}`);
      throw new BadRequestException('发布失败，请稍后重试');
    }
    void (async () => {
      try {
        const { data: profile } = await this.client()
          .from('community_user_profiles')
          .select('user_id')
          .eq('user_id', user.userId)
          .maybeSingle();
        if (!profile) {
          await this.client()
            .from('community_user_profiles')
            .insert({ user_id: user.userId });
        }
      } catch {
        // 邻里档案属于弱一致，失败不阻断发布
      }
    })();
    const [decorated] = await this.decoratePosts([data as RawPost], user);
    this.afterAudit(String((data as RawPost).id), auditStatus, auditReason, title || content, user.userId);
    return decorated;
  }

  async updatePost(
    id: string,
    body: Record<string, any>,
    user: RequestUser,
  ): Promise<Record<string, any>> {
    const { data: row } = await this.client()
      .from('community_posts')
      .select('*')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle();
    if (!row) throw new NotFoundException('内容不存在');
    if (row.author_id !== user.userId) throw new ForbiddenException('只能编辑自己的内容');

    const content = String(body?.content ?? row.content ?? '').trim();
    if (!content) throw new BadRequestException('内容不能为空');
    if (content.length > MAX_CONTENT) throw new BadRequestException('内容太长了，请精简一下');

    const patch: Record<string, any> = {
      content,
      title: body?.title === undefined ? row.title : String(body.title || '').trim() || null,
      images: body?.images === undefined ? row.images : parseImages(body.images),
      updated_at: new Date().toISOString(),
    };
    if (row.post_type === 'need') {
      if (body?.needCategory !== undefined) patch.need_category = String(body.needCategory || '').trim() || null;
      if (body?.needBudget !== undefined) patch.need_budget = String(body.needBudget || '').trim() || null;
      if (body?.needDeadline !== undefined) patch.need_deadline = String(body.needDeadline || '').trim() || null;
    }

    // 内容变更后重新走审核与归类流程
    const type = normalizeType(row.post_type);
    const rawRow = row as RawPost;
    let auditStatus = rawRow.audit_status || 'approved';
    let auditMethod: string | null = rawRow.audit_method || null;
    let auditReason = rawRow.audit_reason || '';
    let tagId = rawRow.tag_id || null;
    let tagName = rawRow.tag_name || '';
    if (type === 'topic' || type === 'need') {
      const reviewed = await this.reviewAndTagPost({
        type,
        title: String(patch.title || ''),
        content,
        userTag: body?.tagName !== undefined ? this.normalizeTagName(body.tagName) : tagName,
        userId: user.userId,
      });
      auditStatus = reviewed.auditStatus;
      auditMethod = reviewed.auditMethod;
      auditReason = reviewed.auditReason;
      tagId = reviewed.tagId;
      tagName = reviewed.tagName;
      patch.tag_id = tagId;
      patch.tag_name = tagName || null;
      patch.audit_status = auditStatus;
      patch.audit_method = auditMethod;
      patch.audit_reason = auditReason || null;
      patch.reviewed_at = auditStatus === 'approved' || auditStatus === 'rejected' ? new Date().toISOString() : null;
    }
    const { data, error } = await this.client()
      .from('community_posts')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) throw new BadRequestException('保存失败，请稍后重试');
    if (type === 'topic' || type === 'need') {
      this.afterAudit(id, auditStatus, auditReason, String(patch.title || content), user.userId);
    }
    const [decorated] = await this.decoratePosts([data as RawPost], user);
    return decorated;
  }

  async deletePost(id: string, user: RequestUser): Promise<{ success: boolean }> {
    const { data: row } = await this.client()
      .from('community_posts')
      .select('author_id')
      .eq('id', id)
      .maybeSingle();
    if (!row) throw new NotFoundException('内容不存在');
    if (row.author_id !== user.userId && user.role !== 'admin') {
      throw new ForbiddenException('只能删除自己的内容');
    }
    await this.client()
      .from('community_posts')
      .update({ deleted_at: new Date().toISOString(), visibility: 'removed' })
      .eq('id', id);
    return { success: true };
  }

  async resolveNeed(id: string, resolved: boolean, user: RequestUser): Promise<{ success: boolean; status: string }> {
    const { data: row } = await this.client()
      .from('community_posts')
      .select('author_id, post_type')
      .eq('id', id)
      .maybeSingle();
    if (!row) throw new NotFoundException('内容不存在');
    if (row.author_id !== user.userId) throw new ForbiddenException('只有发布者可以修改需求状态');
    if (row.post_type !== 'need') throw new BadRequestException('该内容不是需求');
    const status = resolved ? 'resolved' : 'open';
    await this.client()
      .from('community_posts')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id);
    return { success: true, status };
  }

  // ---------- 管理员人工审核 ----------

  private assertAdminUser(user: RequestUser): void {
    if (user.role !== 'admin' && user.role !== 'super_admin') {
      throw new ForbiddenException('仅平台管理员可以审核内容');
    }
  }

  async adminAuditQueue(user: RequestUser, page?: number | string) {
    this.assertAdminUser(user);
    const p = clampPage(page);
    const size = clampPageSize(20);
    const from = (p - 1) * size;
    const to = from + size - 1;
    const { data, error } = await this.client()
      .from('community_posts')
      .select('*')
      .eq('visibility', 'public')
      .is('deleted_at', null)
      .in('audit_status', ['manual'])
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw new BadRequestException('审核队列加载失败');
    const rows = (data || []) as RawPost[];
    const list = await this.decoratePosts(rows, user);
    return { list, page: p, pageSize: size, hasMore: rows.length >= size };
  }

  async adminReviewPost(
    id: string,
    body: { action?: string; reason?: string },
    user: RequestUser,
  ): Promise<{ success: boolean; auditStatus: string }> {
    this.assertAdminUser(user);
    const action = String(body?.action || '');
    if (!['approve', 'reject'].includes(action)) throw new BadRequestException('不支持的操作');
    const { data: row } = await this.client()
      .from('community_posts')
      .select('*')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle();
    if (!row) throw new NotFoundException('内容不存在');
    const approved = action === 'approve';
    const reason =
      String(body?.reason || '').trim() || (approved ? '人工审核通过' : '内容不符合社区规范，人工审核未通过');
    const auditStatus = approved ? 'approved' : 'rejected';
    await this.client()
      .from('community_posts')
      .update({
        audit_status: auditStatus,
        audit_method: 'manual',
        audit_reason: reason,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);
    this.writeAuditLog(id, approved ? 'manual_approve' : 'manual_reject', user.userId, reason);
    const rawRow = row as RawPost;
    const titleForNotify = String(rawRow.title || rawRow.content || '').slice(0, 20);
    void this.pushNotification(
      rawRow.author_id,
      approved ? 'community_audit_approved' : 'community_audit_rejected',
      approved ? '内容审核通过' : '内容审核未通过',
      approved
        ? `您发布的内容「${titleForNotify}」已通过审核，邻居现在可以看到了`
        : `您发布的内容「${titleForNotify}」未通过审核：${reason}，可修改后重新发布`,
      { post_id: id },
    );
    return { success: true, auditStatus };
  }

  // ---------- 点赞 ----------

  async toggleLike(
    targetType: 'post' | 'comment',
    targetId: string,
    user: RequestUser,
  ): Promise<{ liked: boolean; count: number }> {
    const table = targetType === 'post' ? 'community_posts' : 'community_comments';
    const { data: target } = await this.client()
      .from(table)
      .select(targetType === 'post' ? 'id, like_count, author_id' : 'id, like_count, author_id')
      .eq('id', targetId)
      .maybeSingle();
    if (!target) throw new NotFoundException('内容不存在');

    const { data: existing } = await this.client()
      .from('community_likes')
      .select('id')
      .eq('target_type', targetType)
      .eq('target_id', targetId)
      .eq('user_id', user.userId)
      .maybeSingle();

    let liked: boolean;
    if (existing?.id) {
      await this.client().from('community_likes').delete().eq('id', existing.id);
      liked = false;
    } else {
      await this.client()
        .from('community_likes')
        .insert({ target_type: targetType, target_id: targetId, user_id: user.userId });
      liked = true;
    }

    const nextCount = Math.max(0, Number(target.like_count || 0) + (liked ? 1 : -1));
    await this.client().from(table).update({ like_count: nextCount }).eq('id', targetId);

    if (liked && targetType === 'post' && target.author_id !== user.userId) {
      void this.pushNotification(target.author_id, 'community_like', '收到一个赞', '有邻居给你的内容点了赞', {
        post_id: targetId,
      });
    }
    return { liked, count: nextCount };
  }

  // ---------- 评论 ----------

  async listComments(postId: string, page?: number | string, pageSize?: number | string) {
    const p = clampPage(page);
    const size = clampPageSize(pageSize || 30);
    const from = (p - 1) * size;
    const to = from + size - 1;
    const { data, error } = await this.client()
      .from('community_comments')
      .select('*')
      .eq('post_id', postId)
      .eq('status', 'public')
      .order('created_at', { ascending: true })
      .range(from, to);
    if (error) throw new BadRequestException('评论加载失败');
    const rows = data || [];
    const authorMap = await this.buildAuthorMap(rows.map((row: Record<string, any>) => row.author_id));
    return rows.map((row: Record<string, any>) => {
      const author = authorMap.get(row.author_id);
      return {
        id: row.id,
        postId: row.post_id,
        parentId: row.parent_id,
        rootId: row.root_id || row.id,
        content: row.content,
        likeCount: Number(row.like_count || 0),
        createdAt: row.created_at,
        timeText: timeText(row.created_at),
        author: {
          id: row.author_id,
          name: author?.name || '邻里用户',
          avatar: author?.avatar || null,
          building: author?.building || null,
          role: author?.role || row.author_role || 'consumer',
        },
      };
    });
  }

  async createComment(
    body: Record<string, any>,
    user: RequestUser,
  ): Promise<Record<string, any>> {
    const postId = String(body?.postId || '').trim();
    const content = String(body?.content || '').trim();
    if (!postId) throw new BadRequestException('缺少内容ID');
    if (!content) throw new BadRequestException('评论不能为空');
    if (content.length > 500) throw new BadRequestException('评论太长了');

    const { data: post } = await this.client()
      .from('community_posts')
      .select('id, author_id, comment_count, post_type')
      .eq('id', postId)
      .is('deleted_at', null)
      .maybeSingle();
    if (!post) throw new NotFoundException('内容不存在');

    const parentId = String(body?.parentId || '').trim() || null;
    let rootId: string | null = null;
    if (parentId) {
      const { data: parent } = await this.client()
        .from('community_comments')
        .select('id, root_id, author_id')
        .eq('id', parentId)
        .maybeSingle();
      if (!parent) throw new NotFoundException('被回复的评论不存在');
      rootId = parent.root_id || parent.id;
      if (parent.author_id !== user.userId) {
        void this.pushNotification(parent.author_id, 'community_reply', '有人回复了你', content.slice(0, 60), {
          post_id: postId,
          comment_id: parentId,
        });
      }
    }

    const { data, error } = await this.client()
      .from('community_comments')
      .insert({
        post_id: postId,
        parent_id: parentId,
        root_id: rootId,
        author_id: user.userId,
        author_role: user.role,
        content,
        status: 'public',
      })
      .select('*')
      .single();
    if (error || !data) throw new BadRequestException('评论失败，请稍后重试');

    await this.client()
      .from('community_posts')
      .update({ comment_count: Number(post.comment_count || 0) + 1 })
      .eq('id', postId);

    if (!parentId && post.author_id !== user.userId) {
      void this.pushNotification(post.author_id, 'community_comment', '你的内容有新评论', content.slice(0, 60), {
        post_id: postId,
        comment_id: data.id,
        post_type: post.post_type,
      });
    }

    const authorMap = await this.buildAuthorMap([user.userId]);
    const author = authorMap.get(user.userId);
    return {
      id: data.id,
      postId,
      parentId,
      rootId: rootId || data.id,
      content: data.content,
      likeCount: 0,
      createdAt: data.created_at,
      timeText: timeText(data.created_at),
      author: { id: user.userId, name: author?.name || '我', avatar: author?.avatar || null, building: author?.building || null },
    };
  }

  // ---------- 通知 ----------

  private async pushNotification(
    userId: string,
    type: string,
    title: string,
    content: string,
    data: Record<string, any>,
  ): Promise<void> {
    try {
      await this.client().from('notifications').insert({
        user_id: userId,
        type,
        title,
        content,
        data,
        is_read: false,
      });
    } catch {
      // 通知属于弱一致，失败不阻断主流程
    }
  }

  async listNotifications(user: RequestUser, page?: number | string, pageSize?: number | string) {
    const p = clampPage(page);
    const size = clampPageSize(pageSize || 20);
    const from = (p - 1) * size;
    const to = from + size - 1;
    const { data, error } = await this.client()
      .from('notifications')
      .select('*')
      .eq('user_id', user.userId)
      .like('type', 'community_%')
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw new BadRequestException('消息加载失败');
    const rows = data || [];
    const postIds = rows.map((row: Record<string, any>) => row.data?.post_id).filter(Boolean);
    const postMap = new Map<string, Record<string, any>>();
    if (postIds.length) {
      const { data: posts } = await this.client()
        .from('community_posts')
        .select('id, post_type, content, title')
        .in('id', postIds);
      (posts || []).forEach((post: Record<string, any>) => postMap.set(post.id, post));
    }
    return {
      list: rows.map((row: Record<string, any>) => {
        const post = row.data?.post_id ? postMap.get(row.data.post_id) : undefined;
        return {
          id: row.id,
          type: row.type,
          title: row.title,
          content: row.content,
          isRead: !!row.is_read,
          createdAt: row.created_at,
          timeText: timeText(row.created_at),
          postId: row.data?.post_id || '',
          commentId: row.data?.comment_id || '',
          postType: post?.post_type || row.data?.post_type || '',
          postExcerpt: (post?.content || '').slice(0, 40),
        };
      }),
      page: p,
      pageSize: size,
      hasMore: rows.length >= size,
    };
  }

  async readNotifications(user: RequestUser, id?: string): Promise<{ success: boolean }> {
    let query = this.client().from('notifications').update({ is_read: true }).eq('user_id', user.userId);
    if (id) query = query.eq('id', id);
    else query = query.like('type', 'community_%');
    await query;
    return { success: true };
  }

  async unreadCount(user: RequestUser): Promise<{ count: number }> {
    const { count } = await this.client()
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.userId)
      .eq('is_read', false)
      .like('type', 'community_%');
    return { count: count || 0 };
  }

  // ---------- 草稿 ----------

  async getDraft(user: RequestUser, type: string) {
    const draftType = normalizeType(type);
    const { data } = await this.client()
      .from('community_drafts')
      .select('*')
      .eq('author_id', user.userId)
      .eq('draft_type', draftType)
      .maybeSingle();
    if (!data) return { draft: null };
    return {
      draft: {
        type: draftType,
        payload: data.payload || {},
        updatedAt: data.updated_at,
        timeText: timeText(data.updated_at),
      },
    };
  }

  async saveDraft(user: RequestUser, type: string, payload: Record<string, any>) {
    const draftType = normalizeType(type);
    const { data: existing } = await this.client()
      .from('community_drafts')
      .select('id')
      .eq('author_id', user.userId)
      .eq('draft_type', draftType)
      .maybeSingle();
    const record = {
      author_id: user.userId,
      draft_type: draftType,
      payload: payload || {},
      updated_at: new Date().toISOString(),
    };
    if (existing?.id) {
      await this.client().from('community_drafts').update(record).eq('id', existing.id);
    } else {
      await this.client().from('community_drafts').insert(record);
    }
    return { success: true };
  }

  async clearDraft(user: RequestUser, type: string) {
    const draftType = normalizeType(type);
    await this.client()
      .from('community_drafts')
      .delete()
      .eq('author_id', user.userId)
      .eq('draft_type', draftType);
    return { success: true };
  }

  // ---------- 我的发布 / 邻里主页 ----------

  async myPosts(user: RequestUser, type?: string, page?: number | string) {
    const tab = type ? normalizeType(type) : 'all';
    return this.queryPosts({
      tab: tab === 'all' ? 'recommend' : tab,
      page,
      pageSize: 12,
      authorId: user.userId,
      user,
    });
  }

  async userProfile(userId: string, user: RequestUser | null) {
    const authorMap = await this.buildAuthorMap([userId]);
    const author = authorMap.get(userId) || {
      id: userId,
      name: '邻里用户',
      avatar: null,
      role: 'consumer',
      building: null,
      communityName: null,
      bio: null,
    };
    const { count: postCount } = await this.client()
      .from('community_posts')
      .select('id', { count: 'exact', head: true })
      .eq('author_id', userId)
      .eq('visibility', 'public')
      .is('deleted_at', null);
    const feed = await this.queryPosts({ pageSize: 12, authorId: userId, user });
    return {
      user: {
        id: author.id,
        name: author.name,
        avatar: author.avatar,
        role: author.role,
        building: author.building,
        communityName: author.communityName,
        bio: author.bio,
        isMe: !!user && user.userId === userId,
      },
      stats: { postCount: postCount || 0 },
      posts: feed.list,
      hasMore: feed.hasMore,
    };
  }

  // ---------- 举报 / 不感兴趣 ----------

  async report(body: Record<string, any>, user: RequestUser) {
    const targetType = String(body?.targetType || 'post');
    const targetId = String(body?.targetId || '').trim();
    const reason = String(body?.reason || '').trim();
    if (!targetId || !reason) throw new BadRequestException('请选择举报原因');
    await this.client().from('community_reports').insert({
      target_type: targetType,
      target_id: targetId,
      reporter_id: user.userId,
      reason,
      detail: String(body?.detail || '').slice(0, 300),
      status: 'pending',
    });
    return { success: true };
  }

  async hidePost(postId: string, user: RequestUser) {
    const { data: existing } = await this.client()
      .from('community_hides')
      .select('id')
      .eq('user_id', user.userId)
      .eq('post_id', postId)
      .maybeSingle();
    if (!existing) {
      await this.client().from('community_hides').insert({ user_id: user.userId, post_id: postId });
    }
    return { success: true };
  }

  // ---------- 发布选项 / 公告统计 ----------

  async publishOptions(user: RequestUser | null) {
    if (!user || !user.merchantId) return { isMerchant: false, merchant: null, activities: [] };
    const { data: merchant } = await this.client()
      .from('merchants')
      .select('id, name, logo, address')
      .eq('id', user.merchantId)
      .maybeSingle();
    const { data: activities } = await this.client()
      .from('merchant_marketing_activities')
      .select('id, title, type, status, start_time, end_time, config')
      .eq('merchant_id', user.merchantId)
      .order('created_at', { ascending: false })
      .limit(20);
    return {
      isMerchant: true,
      merchant: merchant
        ? { id: Number(merchant.id), name: merchant.name, logo: merchant.logo || null, address: merchant.address || null }
        : null,
      activities: (activities || []).map((row: Record<string, any>) => {
        const config = (row.config || {}) as Record<string, any>;
        return {
          id: row.id,
          title: row.title,
          type: row.type,
          status: row.status,
          prizeName: config.prize_name || config.prizeName || '',
          prizeImage: config.prize_image || config.prizeImage || '',
          endTime: row.end_time || '',
        };
      }),
    };
  }

  async summary() {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const [posts, comments, activities] = await Promise.all([
      this.client()
        .from('community_posts')
        .select('id', { count: 'exact', head: true })
        .eq('visibility', 'public')
        .is('deleted_at', null)
        .gte('published_at', startOfDay.toISOString()),
      this.client()
        .from('community_comments')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'public')
        .gte('created_at', startOfDay.toISOString()),
      this.client()
        .from('merchant_marketing_activities')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'active'),
    ]);
    return {
      todayPosts: posts.count || 0,
      todayComments: comments.count || 0,
      activeActivities: activities.count || 0,
      communityName: null,
    };
  }
}
