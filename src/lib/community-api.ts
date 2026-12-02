import { Network } from '@/network';

export type CommunityPostType = 'topic' | 'need' | 'merchant_event';

export interface CommunityAuthor {
  id: string;
  name: string;
  avatar: string | null;
  role: string;
  building: string | null;
  communityName: string | null;
}

export interface CommunityActivityRef {
  id: string;
  title: string;
  type: string;
  status?: string;
  prizeName: string;
  prizeImage: string;
  endTime: string;
  remainText: string;
  path: string;
}

export interface CommunityPost {
  id: string;
  type: CommunityPostType;
  title: string;
  content: string;
  images: string[];
  need: { category: string; budget: string; deadline: string };
  status: string;
  tagName: string;
  auditStatus: 'approved' | 'manual' | 'rejected';
  auditReason: string;
  author: CommunityAuthor;
  merchant: { id: number; name: string; logo: string | null; address: string | null } | null;
  activity: CommunityActivityRef | null;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  liked: boolean;
  isMine: boolean;
  publishedAt: string;
  timeText: string;
}

export interface CommunityTag {
  id: string;
  name: string;
  useCount: number;
}

export interface CommunityComment {
  id: string;
  postId: string;
  parentId: string | null;
  rootId: string;
  content: string;
  likeCount: number;
  createdAt: string;
  timeText: string;
  author: { id: string; name: string; avatar: string | null; building: string | null; role: string };
}

export interface CommunityNotification {
  id: string;
  type: string;
  title: string;
  content: string;
  isRead: boolean;
  timeText: string;
  postId: string;
  commentId: string;
  postType: string;
  postExcerpt: string;
}

interface ApiEnvelope<T> {
  code: number;
  msg: string;
  data: T;
}

async function request<T>(options: {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  data?: Record<string, any>;
}): Promise<T> {
  const res = await Network.request({
    url: options.url,
    method: options.method || 'GET',
    data: options.data,
  });
  const body = res?.data as ApiEnvelope<T> | undefined;
  console.log('[community]', options.method || 'GET', options.url, options.data || {}, '=>', body);
  if (!body || typeof body !== 'object') throw new Error('网络异常，请稍后重试');
  if (body.code !== 200) throw new Error(body.msg || '请求失败');
  return body.data;
}

export interface FeedResult {
  list: CommunityPost[];
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export const CommunityApi = {
  feed(params: {
    tab?: string;
    page?: number;
    pageSize?: number;
    keyword?: string;
    sort?: 'latest' | 'hot';
  }): Promise<FeedResult> {
    const query: string[] = [];
    if (params.tab) query.push(`tab=${encodeURIComponent(params.tab)}`);
    if (params.page) query.push(`page=${params.page}`);
    if (params.pageSize) query.push(`pageSize=${params.pageSize}`);
    if (params.keyword) query.push(`keyword=${encodeURIComponent(params.keyword)}`);
    if (params.sort) query.push(`sort=${encodeURIComponent(params.sort)}`);
    return request<FeedResult>({ url: `/api/community/feed${query.length ? `?${query.join('&')}` : ''}` });
  },

  search(keyword: string) {
    return request<{ posts: CommunityPost[]; users: CommunityAuthor[] }>({
      url: `/api/community/search?keyword=${encodeURIComponent(keyword)}`,
    });
  },

  summary() {
    return request<{
      todayPosts: number;
      todayComments: number;
      activeActivities: number;
      communityName: string | null;
    }>({ url: '/api/community/summary' });
  },

  publishOptions() {
    return request<{
      isMerchant: boolean;
      merchant: { id: number; name: string; logo: string | null; address: string | null } | null;
      activities: CommunityActivityRef[];
    }>({ url: '/api/community/publish-options' });
  },

  detail(id: string) {
    return request<CommunityPost>({ url: `/api/community/posts/${id}` });
  },

  create(body: Record<string, any>) {
    return request<CommunityPost>({ url: '/api/community/posts', method: 'POST', data: body });
  },

  update(id: string, body: Record<string, any>) {
    return request<CommunityPost>({ url: `/api/community/posts/${id}`, method: 'PUT', data: body });
  },

  remove(id: string) {
    return request<{ success: boolean }>({ url: `/api/community/posts/${id}`, method: 'DELETE' });
  },

  resolve(id: string, resolved: boolean) {
    return request<{ success: boolean; status: string }>({
      url: `/api/community/posts/${id}/resolve`,
      method: 'POST',
      data: { resolved },
    });
  },

  like(id: string) {
    return request<{ liked: boolean; count: number }>({
      url: `/api/community/posts/${id}/like`,
      method: 'POST',
    });
  },

  likeComment(id: string) {
    return request<{ liked: boolean; count: number }>({
      url: `/api/community/comments/${id}/like`,
      method: 'POST',
    });
  },

  hide(id: string) {
    return request<{ success: boolean }>({ url: `/api/community/posts/${id}/hide`, method: 'POST' });
  },

  comments(postId: string, page = 1, pageSize = 50) {
    return request<{ list: CommunityComment[] }>({
      url: `/api/community/posts/${postId}/comments?page=${page}&pageSize=${pageSize}`,
    });
  },

  comment(body: { postId: string; content: string; parentId?: string }) {
    return request<CommunityComment>({ url: '/api/community/comments', method: 'POST', data: body });
  },

  myPosts(type?: string, page = 1) {
    const query = [`page=${page}`];
    if (type) query.push(`type=${type}`);
    return request<FeedResult>({ url: `/api/community/me/posts?${query.join('&')}` });
  },

  userProfile(userId: string) {
    return request<{
      user: CommunityAuthor & { bio: string | null; isMe: boolean };
      stats: { postCount: number };
      posts: CommunityPost[];
      hasMore: boolean;
    }>({ url: `/api/community/users/${userId}` });
  },

  notifications(page = 1) {
    return request<{ list: CommunityNotification[]; hasMore: boolean }>({
      url: `/api/community/notifications?page=${page}&pageSize=20`,
    });
  },

  unreadCount() {
    return request<{ count: number }>({ url: '/api/community/notifications/unread-count' });
  },

  readNotifications(id?: string) {
    return request<{ success: boolean }>({
      url: '/api/community/notifications/read',
      method: 'POST',
      data: id ? { id } : {},
    });
  },

  getDraft(type: CommunityPostType) {
    return request<{
      draft: { type: CommunityPostType; payload: Record<string, any>; updatedAt: string; timeText: string } | null;
    }>({ url: `/api/community/drafts/${type}` });
  },

  saveDraft(type: CommunityPostType, payload: Record<string, any>) {
    return request<{ success: boolean }>({
      url: `/api/community/drafts/${type}`,
      method: 'PUT',
      data: payload,
    });
  },

  clearDraft(type: CommunityPostType) {
    return request<{ success: boolean }>({ url: `/api/community/drafts/${type}`, method: 'DELETE' });
  },

  tags(scope: 'topic' | 'need') {
    return request<{ scope: string; tags: CommunityTag[] }>({
      url: `/api/community/tags?scope=${scope}`,
    });
  },

  adminAuditQueue(page = 1) {
    return request<FeedResult>({ url: `/api/community/admin/audit-queue?page=${page}` });
  },

  adminReview(id: string, action: 'approve' | 'reject', reason?: string) {
    return request<{ success: boolean; auditStatus: string }>({
      url: `/api/community/admin/audit-queue/${id}/review`,
      method: 'POST',
      data: { action, reason },
    });
  },

  report(body: { targetType: 'post' | 'comment'; targetId: string; reason: string; detail?: string }) {
    return request<{ success: boolean }>({ url: '/api/community/reports', method: 'POST', data: body });
  },
};
