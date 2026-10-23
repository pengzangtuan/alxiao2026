import Taro from '@tarojs/taro'
import { Network } from '@/network'

export interface ApiEnvelope<T> {
  code: number
  msg: string
  data: T
}

/** 统一请求：请求/响应全量打印，便于排查跨端问题 */
async function request<T>(
  url: string,
  method: 'GET' | 'POST' | 'PUT' = 'GET',
  data?: Record<string, any>,
): Promise<T> {
  console.log('[match-game] request', method, url, data || {})
  const res: any = await Network.request({ url, method, data })
  console.log('[match-game] response', url, res?.statusCode, res?.data)
  const body = res?.data as ApiEnvelope<T>
  if (!body || (body as any).code !== 200) {
    const msg = (body as any)?.message || (body as any)?.msg || '请求失败，请稍后重试'
    throw new Error(msg)
  }
  return body.data
}

export interface MerchantCard {
  merchant_id: number
  name: string
  logo: string | null
  address: string
  distance_km: number | null
  remaining: number
  blindbox_enabled: boolean
  prize_preview: { name: string; image_url: string | null; prize_type: string }[]
  prize_count: number
}

export interface MatchGamePrize {
  id: string
  name: string
  image_url: string | null
  prize_type: 'product' | 'coupon' | 'free_meal'
  product_value: number
  probability: number
  discount_rate: number
  stock: number
}

export interface MerchantDetail {
  merchant: { id: number; name: string; logo: string; address: string; latitude?: string; longitude?: string }
  remaining: number
  playable: boolean
  game_enabled: boolean
  blindbox_enabled: boolean
  blindbox_fallback: boolean
  guaranteed: MatchGamePrize[]
  blindbox: MatchGamePrize[]
  share: { title: string; desc: string; image_url: string }
  difficulty: string
  time_limit_sec: number
  peek_ms: number
}

export interface SessionLayoutItem {
  pos: number
  pair_id: number
  image_url: string | null
  name: string
}

export interface SessionData {
  session_id: string
  started_at: string
  difficulty: string
  difficulty_label: string
  pairs: number
  cards: number
  time_limit_sec: number
  peek_ms: number
  layout: SessionLayoutItem[]
  remaining: number
}

export interface SettleResult {
  status: 'won' | 'lost'
  won: boolean
  pairs_matched: number
  total_pairs: number
  duration_ms: number
  over_time: boolean
  remain_play: number
  blindbox_enabled: boolean
  mode_hint: string
}

export interface DrawResult {
  is_winner: boolean
  prize_name: string
  prize_type: string
  product_name: string
  redemption_code: string
  refund_amount: number
  refund_status: string | null
  coupon_amount: number
  discount_rate: number
  coupon_id?: string | null
  mode: string
  used_mode: string
  is_fallback: boolean
  merchant_id: number
  session_id: string
}

export const getMerchants = (userId: string, loc?: { lat?: number; lng?: number }) =>
  request<{ enabled: boolean; remaining: number; merchants: MerchantCard[] }>(
    '/api/match-game/merchants',
    'GET',
    { user_id: userId, lat: loc?.lat, lng: loc?.lng },
  )

export const getMerchantDetail = (merchantId: number, userId: string) =>
  request<MerchantDetail>(`/api/match-game/merchants/${merchantId}`, 'GET', { user_id: userId })

export const getRules = (merchantId?: number) =>
  request<any>('/api/match-game/rules', 'GET', merchantId ? { merchant_id: merchantId } : {})

export const createSession = (userId: string, merchantId: number) =>
  request<SessionData>('/api/match-game/sessions', 'POST', {
    user_id: userId,
    merchant_id: merchantId,
  })

export const settleSession = (
  sessionId: string,
  payload: { user_id: string; matched: number[]; moves: number; durationMs: number },
) => request<SettleResult>(`/api/match-game/sessions/${sessionId}/settle`, 'POST', payload)

export const drawPrize = (sessionId: string, userId: string, mode: 'guaranteed' | 'blindbox') =>
  request<DrawResult>(`/api/match-game/sessions/${sessionId}/draw`, 'POST', {
    user_id: userId,
    mode,
  })

export const getRecords = (userId: string, page = 1, size = 20) =>
  request<{ total: number; list: any[] }>('/api/match-game/records', 'GET', {
    user_id: userId,
    page,
    size,
  })

export const getMerchantConfig = (merchantId: number, userId: string) =>
  request<any>(`/api/match-game/merchant/config/${merchantId}`, 'GET', { user_id: userId })

export const enrollMerchant = (payload: {
  merchant_id: number
  user_id: string
  contact?: string
  phone?: string
  note?: string
}) => request<any>('/api/match-game/merchant/enroll', 'POST', payload)

export const saveMerchantConfig = (merchantId: number, payload: Record<string, any>) =>
  request<any>(`/api/match-game/merchant/config/${merchantId}`, 'PUT', payload)

export const offlineMerchant = (merchantId: number, userId: string) =>
  request<any>('/api/match-game/merchant/offline', 'POST', { merchant_id: merchantId, user_id: userId })

export const getAdminConfig = (adminUserId: string) =>
  request<{ config: any; stats: any }>('/api/match-game/admin/config', 'GET', {
    admin_user_id: adminUserId,
  })

export const saveAdminConfig = (payload: Record<string, any>) =>
  request<any>('/api/match-game/admin/config', 'PUT', payload)

export const getAdminEnrollments = (
  adminUserId: string,
  params: { status?: string; keyword?: string; page?: number } = {},
) =>
  request<{ total: number; list: any[] }>('/api/match-game/admin/enrollments', 'GET', {
    admin_user_id: adminUserId,
    status: params.status,
    keyword: params.keyword,
    page: params.page || 1,
  })

export const auditEnrollment = (
  id: string,
  payload: { action: 'approve' | 'reject' | 'offline'; reason?: string; admin_user_id: string },
) => request<any>(`/api/match-game/admin/enrollments/${id}/audit`, 'POST', payload)

export const getAdminStats = (adminUserId: string) =>
  request<any>('/api/match-game/admin/stats', 'GET', { admin_user_id: adminUserId })

/** 读取本地登录态（与项目其它页面保持一致：user_id / user_role / merchant_id） */
export function getLoginUser(): { user_id: string; role: string; merchant_id: number | null } | null {
  try {
    const userId = Taro.getStorageSync('user_id')
    if (!userId) return null
    const merchantId = Number(Taro.getStorageSync('merchant_id') || 0)
    return {
      user_id: String(userId),
      role: String(Taro.getStorageSync('user_role') || 'user'),
      merchant_id: merchantId > 0 ? merchantId : null,
    }
  } catch (e) {
    console.warn('[match-game] 读取登录态失败', e)
    return null
  }
}
