import { useState, useEffect, useRef } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text, Image } from '@tarojs/components'
import { Network } from '@/network'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Trophy, Package, Clock, Gift, QrCode, MapPin, Navigation, Users, Share2, Gamepad2 } from 'lucide-react-taro'
import { formatDateTime, formatShortDateTime } from '@/lib/utils'
import './index.css'

/** 消消乐抽奖机会：与系统抽奖打通后，作为一条待抽奖记录展示 */
interface GameChance {
  sessionId: string
  merchantId: number
  merchantName: string
  level: number
  status: string
  mode: 'guaranteed' | 'blindbox'
  title: string
  subtitle: string
}

interface LotteryRecord {
  id: string
  user_id: string
  order_id: string
  /** order = 订单抽奖；match_game = 消消乐抽奖 */
  source?: string
  prize_id: string
  prize_name: string
  prize_type: string
  is_winner: boolean
  coupon_amount?: string | number | null
  coupon_condition?: string | number | null
  discount_rate?: number
  discount_cap?: number
  product_name?: string
  product_value?: string | number | null
  prize_image?: string
  redemption_code?: string
  refund_amount?: string | number | null
  refund_status?: string
  /** 核销时间：核销后由后端回传，用于展示「已核销」状态 */
  redeemed_at?: string | null
  created_at: string
  expired?: boolean
  expiry_date?: string
  expiry_hours?: number
  // 商家信息
  shop_name?: string
  shop_address?: string
  shop_latitude?: number
  shop_longitude?: number
  // 抽奖类型与组队实时状态
  lottery_type?: 'normal' | 'team'
  team_role?: 'leader' | 'member'
  is_team_leader?: boolean
  team_invite_code?: string
  team_group_id?: string | null
  merchant_id?: number | null
  package_id?: string | null
  team_size?: number | null
  team_current_count?: number | null
  team_status?: string
  team_status_text?: string
  leader_refunded?: boolean
}

interface Order {
  id: string
  package_id: string
  user_id: string
  user_name: string
  user_phone: string
  quantity: number
  total_amount: number
  status: string
  shop_name: string
  package_name?: string
  package_cover?: string
  merchant_id?: number | null
  created_at: string
}

export default function LotteryRecordsPage() {
  const [activeTab, setActiveTab] = useState('records')
  const [records, setRecords] = useState<LotteryRecord[]>([])
  const [unparticipated, setUnparticipated] = useState<Order[]>([])
  const [loading, setLoading] = useState(false)

  // 核销码弹窗状态
  const [qrDialogOpen, setQrDialogOpen] = useState(false)
  const [qrLoading, setQrLoading] = useState(false)
  const [qrCodeUrl, setQrCodeUrl] = useState('')
  const [currentRecord, setCurrentRecord] = useState<LotteryRecord | null>(null)

  // 选择抽奖方式弹窗状态
  const [choiceOpen, setChoiceOpen] = useState(false)
  const [choiceOrder, setChoiceOrder] = useState<Order | null>(null)
  // 组队玩法情报：团长必得奖品与成团人数，用于「想怎么抽」弹窗的诱惑文案
  const [teamPerk, setTeamPerk] = useState<{ enabled: boolean; leaderPrizeName: string; teamSize: number }>({
    enabled: false,
    leaderPrizeName: '',
    teamSize: 2,
  })
  const [checking, setChecking] = useState(false)
  const uidRef = useRef('')

  // 页面每次显示时刷新（首次进入 / 从盲盒抽奖页返回都会触发）
  useDidShow(() => {
    const uid = Taro.getStorageSync('user_id') || Taro.getStorageSync('userInfo')?.user_id || ''
    uidRef.current = uid
    if (uid) {
      loadRecords(uid)
      loadUnparticipated(uid)
      loadGameChances(uid)
    }
  })

  const [gameChances, setGameChances] = useState<GameChance[]>([])

  /** 消消乐待抽奖机会（与系统抽奖打通的「未抽奖记录」） */
  const loadGameChances = async (uid: string) => {
    try {
      const res = await Network.request({
        url: `/api/match-game/draw-chances?user_id=${encodeURIComponent(uid)}`,
      })
      console.log('消消乐待抽奖机会:', res.data)
      const list = res.data?.data?.list
      setGameChances(Array.isArray(list) ? list : [])
    } catch (err) {
      console.error('加载消消乐抽奖机会失败:', err)
    }
  }

  /** 跳转系统同款盲盒抽奖页 */
  const goGameDraw = (chance: GameChance) => {
    Taro.navigateTo({
      url: `/pages/match-game/draw/index?sessionId=${chance.sessionId}&level=${chance.level}&mode=${chance.mode}&merchantName=${encodeURIComponent(chance.merchantName)}`,
    })
  }

  const loadRecords = async (uid: string, silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await Network.request({
        url: `/api/lottery/user/${uid}`,
      })
      console.log('抽奖记录:', res.data)
      const envelope = res.data as any
      setRecords(Array.isArray(envelope?.data) ? envelope.data : [])
    } catch (err) {
      console.error('加载抽奖记录失败:', err)
    } finally {
      if (!silent) setLoading(false)
    }
  }

  // 组队状态实时更新：还有「组队中」的队伍时轮询，到点自动切成组队失败/组队成功
  const hasActiveTeam = records.some(r => r.lottery_type === 'team' && r.team_status === 'active')
  useEffect(() => {
    if (!hasActiveTeam) return
    const timer = setInterval(() => {
      if (uidRef.current) loadRecords(uidRef.current, true)
    }, 8000)
    return () => clearInterval(timer)
  }, [hasActiveTeam])

  const loadUnparticipated = async (uid: string) => {
    try {
      const res = await Network.request({
        url: `/api/orders/user/${uid}/unparticipated`,
      })
      console.log('未参与抽奖订单:', res.data)
      const envelope = res.data as any
      setUnparticipated(Array.isArray(envelope?.data) ? envelope.data : [])
    } catch (err) {
      console.error('加载未参与抽奖订单失败:', err)
    }
  }

  // 打开核销码弹窗并加载二维码
  const handleViewQRCode = async (record: LotteryRecord) => {
    if (record.refund_status === 'voided' || record.leader_refunded) {
      Taro.showToast({ title: '团长已发起返现，本队奖品已作废', icon: 'none' })
      return
    }
    if (hidesPrizeRedemption(record)) {
      Taro.showToast({ title: '霸王餐中奖已返现，无需核销', icon: 'none' })
      return
    }
    setCurrentRecord(record)
    setQrCodeUrl('')
    setQrDialogOpen(true)
    setQrLoading(true)
    try {
      console.log('[Records] 获取核销二维码', { url: `/api/lottery/qrcode/${record.id}`, method: 'GET' })
      const res = await Network.request({ url: `/api/lottery/qrcode/${record.id}`, method: 'GET' })
      console.log('[Records] 核销二维码响应', res.data)
      const data = (res.data as any)?.data
      if (data?.qrcode) {
        setQrCodeUrl(data.qrcode)
        // 用后端的实时过期状态更新当前记录
        setCurrentRecord(prev => prev ? {
          ...prev,
          expired: !!data.expired,
          expiry_date: data.expiry_date || prev.expiry_date,
          expiry_hours: data.expiry_hours ?? prev.expiry_hours,
        } : prev)
      }
    } catch (err) {
      console.error('[Records] 获取核销二维码失败', err)
      Taro.showToast({ title: '二维码加载失败', icon: 'none' })
    } finally {
      setQrLoading(false)
    }
  }

  // 一键导航到门店
  const handleNavigateToShop = () => {
    if (!currentRecord?.shop_latitude || !currentRecord?.shop_longitude) {
      Taro.showToast({ title: '暂无门店位置信息', icon: 'none' })
      return
    }
    Taro.openLocation({
      latitude: Number(currentRecord.shop_latitude),
      longitude: Number(currentRecord.shop_longitude),
      name: currentRecord.shop_name || '门店',
      address: currentRecord.shop_address || '',
    })
  }

  const getPrizeTypeLabel = (type: string) => {
    const map: Record<string, string> = {
      coupon: '优惠券',
      product: '商品',
      free_meal: '霸王餐',
    }
    return map[type] || type
  }

  const getPrizeTypeColor = (type: string) => {
    const map: Record<string, string> = {
      coupon: 'bg-red-100 text-red-700',
      product: 'bg-purple-100 text-purple-700',
      free_meal: 'bg-green-100 text-green-700',
    }
    return map[type] || 'bg-gray-100 text-gray-700'
  }

  const isRedeemed = (record?: LotteryRecord | null) =>
    !!record && (record.refund_status === 'redeemed' || record.refund_status === 'completed')

  // 打开「想怎么抽」弹窗前拉取组队玩法情报（团长必得奖品 / 成团人数）
  useEffect(() => {
    const merchantId = choiceOrder?.merchant_id
    if (!merchantId) return
    let cancelled = false
    const loadPerk = async () => {
      try {
        const packageId = choiceOrder?.package_id
        const res = await Network.request({
          url: `/api/team-lottery/merchants/${merchantId}/status${packageId ? `?package_id=${packageId}` : ''}`,
        })
        const data = (res.data as any)?.data
        console.log('[Records] 组队玩法情报', {
          enabled: data?.enabled,
          leaderPrize: data?.leader_prize?.name,
          teamSize: data?.team_size,
        })
        if (cancelled || !data) return
        setTeamPerk({
          enabled: data.enabled === true,
          leaderPrizeName: data.leader_prize?.name || '',
          teamSize: Number(data.team_size) || 2,
        })
      } catch (err) {
        console.error('[Records] 获取组队玩法情报失败', err)
      }
    }
    void loadPerk()
    return () => {
      cancelled = true
    }
  }, [choiceOrder?.merchant_id, choiceOrder?.package_id])

  // 点击"参与抽奖"：先查订单抽奖状态（互斥兜底），未参与时弹出选择弹窗
  // 选择普通抽奖：跳盲盒抽奖页
  const handleParticipate = async (order: Order) => {
    if (checking) return
    setChecking(true)
    try {
      const res = await Network.request({ url: `/api/lottery/order-status/${order.id}` })
      console.log('[Records] 订单抽奖状态', res.data)
      const status = (res.data as any)?.data
      if (status?.participated) {
        Taro.showToast({
          title: status.type === 'team' ? '该订单已参与组队抽奖' : '该订单已参与普通抽奖',
          icon: 'none',
        })
        const uid = Taro.getStorageSync('user_id') || Taro.getStorageSync('userInfo')?.user_id || ''
        if (uid) loadUnparticipated(uid)
        return
      }
      setChoiceOrder(order)
      setChoiceOpen(true)
    } catch (err) {
      console.error('[Records] 查询订单状态失败', err)
      // 查询失败不拦截，直接弹选择弹窗（后端抽奖/开团时仍有互斥校验兜底）
      setChoiceOrder(order)
      setChoiceOpen(true)
    } finally {
      setChecking(false)
    }
  }

  // 选择组队抽奖：跳组队页（携带商家/套餐参数）
  const goTeamLottery = () => {
    if (!choiceOrder) return
    setChoiceOpen(false)
    Taro.navigateTo({
      url: `/pages/team-lottery/index?merchant_id=${choiceOrder.merchant_id || ''}&package_id=${choiceOrder.package_id || ''}&order_id=${choiceOrder.id || ''}`,
    })
  }

  // 选择普通抽奖：跳盲盒抽奖页
  const goNormalLottery = () => {
    if (!choiceOrder) return
    setChoiceOpen(false)
    Taro.navigateTo({ url: `/pages/lottery/index?orderId=${choiceOrder.id}` })
  }

  // 组队状态判断
  const isTeamFailed = (record: LotteryRecord) =>
    record.lottery_type === 'team' && (record.leader_refunded || record.team_status === 'expired')
  // 团长退款导致整队奖品作废（区别"未中奖/未开奖"的组队失败）：不论奖品类型，全部不可核销
  const isVoidedByLeader = (record: LotteryRecord) =>
    record.lottery_type === 'team' && (record.leader_refunded || record.refund_status === 'voided')
  // 组队未开奖（组队中/已成团待开奖）：显示"未开奖"而非"未中奖"
  // 已经有奖品 或 团长本人（团长奖满员即发放、本人不能再抽）都不算"没开盒"
  const isTeamPendingDraw = (record: LotteryRecord) =>
    record.lottery_type === 'team' &&
    !record.prize_name &&
    !record.prize_id &&
    (record.team_status === 'active' || (record.team_status === 'full' && record.team_role !== 'leader'))
  // 组队已开奖（有奖品信息）：展示奖品而非组队状态
  const isTeamDrawed = (record: LotteryRecord) =>
    record.lottery_type === 'team' && (record.team_status === 'drawed' || !!record.prize_id)

  // 团长/普通抽奖霸王餐已直接返现，不展示核销码；团长退款后整队奖品同样不展示
  const hidesPrizeRedemption = (record?: LotteryRecord | null) =>
    !!record &&
    (record.lottery_type === 'team' && (record.leader_refunded || record.refund_status === 'voided')
      ? true
      : record.prize_type === 'free_meal' && !(record.lottery_type === 'team' && record.team_role === 'member'))

  const getRecordBadge = (record: LotteryRecord) => {
    // 组队抽奖：右上角标签只跟随队伍实时状态
    // 组队成功 / 组队失败 / 队长退款奖品回收（组队中单独表示招募期，避免误报成败）
    if (record.lottery_type === 'team') {
      if (record.leader_refunded || record.refund_status === 'voided') {
        return { label: '队长退款奖品回收', className: 'bg-rose-100 text-rose-600' }
      }
      if (record.team_status === 'expired' || record.team_status === 'failed') {
        return { label: '组队失败', className: 'bg-zinc-100 text-zinc-500' }
      }
      // 已成团且奖品已到店核销：优先展示核销状态，避免仍显示「组队成功」
      if ((record.team_status === 'full' || record.team_status === 'drawed') && record.is_winner && isRedeemed(record)) {
        return { label: '已核销', className: 'bg-emerald-100 text-emerald-700' }
      }
      if (record.team_status === 'full' || record.team_status === 'drawed') {
        return { label: '组队成功', className: 'bg-emerald-100 text-emerald-700' }
      }
      return { label: '组队中', className: 'bg-amber-100 text-amber-700' }
    }
    if (isVoidedByLeader(record)) {
      return { label: '队长退款后失效', className: 'bg-rose-100 text-rose-600' }
    }
    if (isTeamFailed(record)) {
      return { label: '活动结束', className: 'bg-zinc-200 text-zinc-600' }
    }
    if (!record.is_winner || !record.prize_id) {
      if (isTeamPendingDraw(record)) {
        return { label: '还没开盒', className: 'bg-amber-100 text-amber-700' }
      }
      return { label: '差一点点', className: 'bg-zinc-100 text-zinc-500' }
    }
    if (record.refund_status === 'voided') {
      return { label: '已失效', className: 'bg-zinc-100 text-zinc-500' }
    }
    if (record.redemption_code && record.expired && !isRedeemed(record)) {
      return { label: '已过期', className: 'bg-zinc-100 text-zinc-500' }
    }
    if (record.prize_type === 'free_meal') {
      // 走到这里说明是普通抽奖（组队抽奖已在上方按队伍状态提前返回）
      // 已到店核销优先展示核销状态，避免「已核销」被误显示成「已返现」
      if (isRedeemed(record)) {
        return { label: '已核销', className: 'bg-emerald-100 text-emerald-700' }
      }
      if (record.refund_status === 'refunded') {
        return { label: '已返现', className: 'bg-emerald-100 text-emerald-700' }
      }
      if (record.refund_status === 'refund_failed') {
        return { label: '返现失败，找客服', className: 'bg-rose-100 text-rose-600' }
      }
      return { label: '返现中', className: 'bg-amber-100 text-amber-700' }
    }
    if (record.prize_type === 'coupon') {
      // 优惠券：中奖即按折扣差额原路返现到支付账户，无需到店核销
      return { label: '已返现', className: 'bg-emerald-100 text-emerald-700' }
    }
    if (record.prize_type === 'product') {
      return isRedeemed(record)
        ? { label: '已核销', className: 'bg-emerald-100 text-emerald-700' }
        : { label: '待核销', className: 'bg-amber-100 text-amber-700' }
    }
    return { label: '待使用', className: 'bg-amber-100 text-amber-700' }
  }

  // 跳转盲盒抽奖页（含分享引导与开奖动画，与支付成功后的抽奖体验一致）
  const formatExpiryDate = (dateStr?: string) => formatShortDateTime(dateStr)

  return (
    <View className="min-h-screen page-canvas">
      {/* 顶部品牌头图 */}
      <View className="brand-head px-6 pt-6 pb-10">
        <Text className="brand-title block text-center">我的盲盒记录</Text>
        <Text className="brand-subtitle block mt-2 text-center">
          中没中、返没返，都在这儿摆着呢
        </Text>
      </View>

      {/* Tabs */}
      <View className="brand-body px-4 -mt-6">
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v)}>
          <TabsList className="w-full bg-white rounded-2xl p-1 shadow-[0_6rpx_20rpx_rgba(255,71,87,0.12)] border border-rose-100">
            <TabsTrigger value="records" className="flex-1 rounded-xl data-[state=active]:bg-rose-50">
              <Text className="block text-sm font-bold">抽奖记录 ({records.length})</Text>
            </TabsTrigger>
            <TabsTrigger value="unparticipated" className="flex-1 rounded-xl data-[state=active]:bg-rose-50">
              <Text className="block text-sm font-bold">
                还没抽 ({unparticipated.length + gameChances.length})
              </Text>
            </TabsTrigger>
          </TabsList>

          {/* 抽奖记录 */}
          <TabsContent value="records" className="mt-4">
            {loading ? (
              <View className="flex items-center justify-center py-12">
                <Text className="text-[#a08a8d] text-sm">正在翻你的记录…</Text>
              </View>
            ) : records.length === 0 ? (
              <View className="flex flex-col items-center justify-center py-16">
                <Trophy size={48} color="#ffc4cb" />
                <Text className="block text-[#a08a8d] text-sm mt-4 font-bold">还没抽过盲盒</Text>
                <Text className="block text-[#c4aeb1] text-xs mt-2">去下单个套餐，马上就能开盒</Text>
              </View>
            ) : (
              <View className="space-y-3 pb-4">
                {records.map((record) => {
                  const statusBadge = getRecordBadge(record)
                  return (
                    <View key={record.id} className="pop-card p-4">
                        <View className="flex items-start justify-between">
                          <View className="flex-1 min-w-0">
                            <View className="flex items-center gap-2 mb-2 overflow-hidden">
                              <Text className="text-base font-black text-[#2b1417] truncate">
                                {isTeamFailed(record) && !isVoidedByLeader(record)
                                  ? '这轮没成'
                                  : record.prize_name
                                  ? record.prize_name
                                  : isTeamPendingDraw(record)
                                  ? '还没开盒'
                                  : isTeamDrawed(record)
                                  ? '已开盒'
                                  : '差一点点'}
                              </Text>
                              {record.source === 'match_game' ? (
                                <Badge className="bg-emerald-100 text-emerald-700 text-xs shrink-0">
                                  <Text>游戏盲盒</Text>
                                </Badge>
                              ) : record.lottery_type === 'team' ? (
                                <Badge className="bg-purple-100 text-purple-700 text-xs shrink-0">
                                  <Text>组队盲盒</Text>
                                </Badge>
                              ) : (
                                <Badge className="bg-sky-100 text-sky-700 text-xs shrink-0">
                                  <Text>单人盲盒</Text>
                                </Badge>
                              )}
                              {record.prize_type && !isTeamFailed(record) ? (
                                <Badge className={`${getPrizeTypeColor(record.prize_type)} text-xs`}>
                                  <Text>{getPrizeTypeLabel(record.prize_type)}</Text>
                                </Badge>
                              ) : null}
                            </View>
                            {/* 组队抽奖实时状态 */}
                            {record.lottery_type === 'team' && !isTeamDrawed(record) && !isTeamFailed(record) && (
                              <View className="mt-1 mb-1 flex flex-wrap items-center gap-2">
                                <Badge className={record.team_role === 'leader' ? 'bg-amber-100 text-amber-700 text-xs' : 'bg-sky-100 text-sky-700 text-xs'}>
                                  <Text>{record.team_role === 'leader' ? '我是队长' : '我是队员'}</Text>
                                </Badge>
                                {record.team_status === 'active' && record.team_invite_code ? (
                                  <Button
                                    size="sm"
                                    className="h-7 px-3 rounded-full bg-[#FF4757] text-white text-xs"
                                    onClick={() => {
                                      // 跳转到专用转发页，由该页完成转发（带 invite_code），
                                      // 避免在本页/组队页内循环跳转导致分享不出去
                                      if (!record.team_invite_code) return
                                      const qs = [`merchant_id=${record.merchant_id ?? ''}`]
                                      if (record.package_id) qs.push(`package_id=${record.package_id}`)
                                      qs.push(`invite_code=${record.team_invite_code}`)
                                      Taro.navigateTo({ url: `/pages/team-invite-share/index?${qs.join('&')}` })
                                    }}
                                  >
                                    <View className="flex items-center gap-1">
                                      <Share2 size={12} color="#ffffff" />
                                      <Text className="text-xs text-white font-bold">喊人来组队</Text>
                                    </View>
                                  </Button>
                                ) : null}
                                {record.team_status_text ? (
                                  <Text className="text-xs text-[#FF4757] font-bold">{record.team_status_text}</Text>
                                ) : null}
                              </View>
                            )}
                            {/* 组队失败提示 */}
                            {record.lottery_type === 'team' && isTeamFailed(record) && (
                              <Text className={`block text-xs mb-1 leading-5 ${isVoidedByLeader(record) ? 'text-rose-500 font-bold' : 'text-[#a08a8d]'}`}>
                                {isVoidedByLeader(record)
                                  ? '队长已经返现，这轮奖品都失效啦，不能核销咯'
                                  : record.leader_refunded
                                    ? '队长已经返现，这轮先散啦'
                                    : '这轮没凑齐人，下次一定行'}
                              </Text>
                            )}
                            {record.prize_type === 'coupon' && record.discount_rate ? (
                              <Text className="block text-sm text-[#FF4757] font-bold">
                                {record.discount_rate}折 · 已返还 ¥{record.refund_amount}
                                {record.discount_cap ? `（单笔最高优惠¥${record.discount_cap}）` : ''}
                              </Text>
                            ) : null}
                            {record.prize_type === 'product' && record.product_name && (
                              <View>
                                <Text className="block text-sm text-[#5b3a3d]">商品：{record.product_name}</Text>
                                {record.product_value && (
                                  <Text className="block text-sm text-[#8a6a6e]">价值：¥{record.product_value}</Text>
                                )}
                              </View>
                            )}
                            {record.prize_type === 'free_meal' && record.product_name && (
                              <Text className="block text-sm text-[#5b3a3d]">霸王餐商品：{record.product_name}</Text>
                            )}
                            {(record.prize_type === 'free_meal' || record.prize_type === 'coupon') && Number(record.refund_amount) > 0 && (
                              <Text className="block text-sm text-emerald-500 font-bold">
                                返现金额：¥{record.refund_amount}{record.prize_type === 'coupon' ? '（已回到你的支付账户）' : ''}
                              </Text>
                            )}
                            {/* 队长退款：奖品失效提示 */}
                            {isVoidedByLeader(record) && (
                              <View className="mt-1">
                                <Text className="block text-sm text-rose-500 font-bold">队长退款后失效</Text>
                              </View>
                            )}
                            {/* 兑换码与有效期（已失效奖品不展示） */}
                            {record.redemption_code && !isVoidedByLeader(record) && !(record.prize_type === 'free_meal' && !(record.lottery_type === 'team' && record.team_role === 'member')) && (
                              <View className="mt-1">
                                <Text className="block text-sm text-[#FF4757] font-mono font-bold">兑换码：{record.redemption_code}</Text>
                                {(record.expiry_hours ?? 0) > 0 && (
                                  <Text className={`block text-xs mt-1 ${record.expired && !isRedeemed(record) ? 'text-rose-500' : 'text-[#b09a9d]'}`}>
                                    {record.expired && !isRedeemed(record)
                                      ? `已过期（有效期${record.expiry_hours}小时，${formatExpiryDate(record.expiry_date)}到期）`
                                      : `有效期至 ${formatExpiryDate(record.expiry_date)}`}
                                  </Text>
                                )}
                                {!isRedeemed(record) && (
                                  <Button
                                    className="mt-2 pop-btn h-9 px-4 border-0"
                                    size="sm"
                                    onClick={() => handleViewQRCode(record)}
                                  >
                                    <QrCode size={14} color="#ffffff" />
                                    <Text className="ml-1 text-xs font-bold text-white">亮出核销码</Text>
                                  </Button>
                                )}
                              </View>
                            )}
                            <View className="flex items-center gap-1 mt-2">
                              <Clock size={12} color="#c4aeb1" />
                              <Text className="text-xs text-[#b09a9d]">{formatDateTime(record.created_at)}</Text>
                            </View>
                          </View>
                          <Badge className={statusBadge.className}>
                            <Text className="text-xs font-bold">{statusBadge.label}</Text>
                          </Badge>
                        </View>
                    </View>
                  )
                })}
              </View>
            )}
          </TabsContent>

          {/* 未参与抽奖 */}
          <TabsContent value="unparticipated" className="mt-4">
            {/* 消消乐抽奖机会：已与系统抽奖打通，等价于一条待抽奖记录 */}
            {gameChances.map((chance) => (
              <View key={chance.sessionId} className="pop-card p-4 mb-3">
                <View className="flex items-start gap-3">
                  <View
                    className="flex items-center justify-center flex-shrink-0"
                    style={{ width: 56, height: 56, borderRadius: 16, background: '#FFF1F2' }}
                  >
                    <Gamepad2 size={26} color="#FF4757" />
                  </View>
                  <View className="flex-1 min-w-0">
                    <View className="flex flex-row items-center overflow-hidden">
                      <Badge className="bg-emerald-100 text-emerald-700 text-xs shrink-0">
                        <Text>游戏</Text>
                      </Badge>
                      <Text className="text-base font-black text-[#2b1417] ml-2 truncate">
                        {chance.merchantName}
                      </Text>
                    </View>
                    <Text className="block text-xs text-[#8a6a6e] mt-1">{chance.title}</Text>
                    <Text className="block text-xs text-[#b09a9d] mt-1">{chance.subtitle}</Text>
                  </View>
                </View>
                <View className="mt-3 pt-3 border-t border-rose-50">
                  <Button className="w-full pop-btn h-11 border-0" onClick={() => goGameDraw(chance)}>
                    <Gift size={16} color="#ffffff" />
                    <Text className="ml-2 font-black text-white">去开盲盒</Text>
                  </Button>
                </View>
              </View>
            ))}

            {unparticipated.length === 0 && gameChances.length === 0 ? (
              <View className="flex flex-col items-center justify-center py-16">
                <Package size={48} color="#ffc4cb" />
                <Text className="block text-[#a08a8d] text-sm mt-4 font-bold">没有待抽的奖励</Text>
                <Text className="block text-[#c4aeb1] text-xs mt-2">买个套餐，或去消消乐闯关都能解锁抽奖</Text>
              </View>
            ) : null}

            {unparticipated.length > 0 ? (
              <View className="space-y-3 pb-4">
                {unparticipated.map((order) => (
                  <View key={order.id} className="pop-card p-4">
                      <View className="flex items-start gap-3">
                        {order.package_cover && (
                          <Image
                            src={order.package_cover}
                            className="w-16 h-16 rounded-2xl flex-shrink-0"
                            mode="aspectFill"
                          />
                        )}
                        <View className="flex-1 min-w-0">
                          <Text className="text-base font-black text-[#2b1417] block truncate">
                            {order.package_name || order.shop_name}
                          </Text>
                          <View className="flex items-center gap-2 mt-1">
                            <Text className="text-sm text-[#8a6a6e]">×{order.quantity}</Text>
                            <Text className="text-sm font-black text-[#FF4757]">¥{order.total_amount}</Text>
                          </View>
                          <View className="flex items-center gap-1 mt-1">
                            <Clock size={12} color="#c4aeb1" />
                            <Text className="text-xs text-[#b09a9d]">{formatDateTime(order.created_at)}</Text>
                          </View>
                        </View>
                      </View>
                      <View className="mt-3 pt-3 border-t border-rose-50">
                        <Button
                          className="w-full pop-btn h-11 border-0"
                          onClick={() => handleParticipate(order)}
                        >
                          <Gift size={16} color="#ffffff" />
                          <Text className="ml-2 font-black text-white">去抽一把</Text>
                        </Button>
                      </View>
                  </View>
                ))}
              </View>
            ) : null}
          </TabsContent>
        </Tabs>
      </View>

      {/* 核销码弹窗 */}
      <Dialog open={qrDialogOpen} onOpenChange={setQrDialogOpen}>
        <DialogContent className="bg-white rounded-3xl p-6 mx-auto items-center">
          <DialogHeader className="w-full items-center">
            <DialogTitle className="text-center text-base font-black text-[#2b1417]">
              {currentRecord?.prize_name ? `奖品：${currentRecord.prize_name}` : '核销码'}
            </DialogTitle>
          </DialogHeader>
          <View className="w-full flex flex-col items-center mt-2">
            {/* 商家信息卡片：店名 + 地址 + 导航 */}
            {currentRecord?.shop_name && (
              <View
                className="w-full pop-card-soft p-4 mb-3 flex flex-col items-center text-center"
                onClick={() => handleNavigateToShop()}
              >
                <Text className="block text-sm font-black text-[#2b1417] text-center">
                  {currentRecord.shop_name}
                </Text>
                {currentRecord.shop_address && (
                  <View className="flex flex-row items-center justify-center mt-1">
                    <MapPin size={12} color="#b09a9d" />
                    <Text className="block text-xs text-[#8a6a6e] ml-1 text-center line-clamp-2">
                      {currentRecord.shop_address}
                    </Text>
                  </View>
                )}
                {(currentRecord.shop_latitude && currentRecord.shop_longitude) || currentRecord.shop_address ? (
                  <View className="flex items-center justify-center bg-[#FF4757] rounded-full px-3 py-2 mt-2">
                    <Navigation size={12} color="#ffffff" />
                    <Text className="text-xs text-white ml-1 font-bold">导航过去</Text>
                  </View>
                ) : null}
              </View>
            )}
            {/* 过期提示 */}
            {currentRecord?.expired && !isRedeemed(currentRecord) ? (
              <View className="flex flex-col items-center py-6">
                <Text className="block text-lg font-black text-rose-600 text-center">这个码过期啦</Text>
                <Text className="block text-xs text-[#b09a9d] mt-2 text-center">
                  兑奖有效期 {currentRecord.expiry_hours} 小时，已于 {formatExpiryDate(currentRecord.expiry_date)} 到期
                </Text>
                <Text className="block text-xs text-[#b09a9d] mt-1 text-center">有疑问可以直接问商家</Text>
              </View>
            ) : isRedeemed(currentRecord) ? (
              <>
                <View className="bg-emerald-50 rounded-2xl py-8 px-4 flex flex-col items-center justify-center">
                  <Text className="block text-base font-black text-emerald-600">该奖品已核销</Text>
                  <Text className="block text-xs text-emerald-700 mt-2 text-center">
                    {currentRecord?.redeemed_at
                      ? `核销时间 ${formatExpiryDate(currentRecord.redeemed_at)}`
                      : '同一张券无法重复核销'}
                  </Text>
                </View>
              </>
            ) : (
              <>
                {/* 二维码 */}
                <View className="bg-white rounded-2xl p-3 border border-rose-50 flex items-center justify-center">
                  {qrLoading ? (
                    <View style={{ width: '200px', height: '200px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Text className="block text-sm text-[#b09a9d] text-center">二维码马上就好…</Text>
                    </View>
                  ) : qrCodeUrl ? (
                    <Image
                      src={qrCodeUrl}
                      mode="aspectFit"
                      style={{ width: '200px', height: '200px' }}
                    />
                  ) : (
                    <View style={{ width: '200px', height: '200px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Text className="block text-sm text-[#b09a9d] text-center">二维码没加载出来，稍后再试</Text>
                    </View>
                  )}
                </View>
                <Text className="block text-xs text-[#b09a9d] mt-3 text-center">给店员扫一下就能核销</Text>
                {/* 兑换码 */}
                {currentRecord?.redemption_code && !hidesPrizeRedemption(currentRecord) && (
                  <View className="bg-amber-50 rounded-full px-4 py-2 mt-3 flex flex-row items-center justify-center gap-2">
                    <Text className="block text-xs text-amber-500 font-bold">兑换码</Text>
                    <Text className="block text-sm font-black text-amber-800 tracking-wider">
                      {currentRecord.redemption_code}
                    </Text>
                  </View>
                )}
                {/* 有效期 */}
                {(currentRecord?.expiry_hours ?? 0) > 0 && (
                  <Text className="block text-xs text-[#b09a9d] mt-2 text-center">
                    有效期至 {formatExpiryDate(currentRecord?.expiry_date)}
                  </Text>
                )}
              </>
            )}
          </View>
        </DialogContent>
      </Dialog>

      {/* 选择抽奖方式弹窗 */}
      <Dialog open={choiceOpen} onOpenChange={setChoiceOpen}>
        <DialogContent className="bg-white rounded-3xl p-6 sm:max-w-[340px] mx-auto items-center">
          <DialogHeader className="w-full items-center">
            <DialogTitle className="text-center text-base font-black text-[#2b1417]">想怎么抽？</DialogTitle>
          </DialogHeader>
          <Text className="block text-sm text-[#8a6a6e] text-center mt-1 leading-6">
            「{choiceOrder?.package_name || choiceOrder?.shop_name || '该订单'}」两种玩法二选一，选好就不能反悔咯
          </Text>
          {/* 诱惑点：团长必得奖品 */}
          {teamPerk.enabled && teamPerk.leaderPrizeName && (
            <View className="w-full mt-3 rounded-2xl px-3 py-2 flex flex-row items-center bg-[#FFF7EA] border border-[#FFE0A3]">
              <Gift size={16} color="#D97706" />
              <View className="flex flex-col ml-2">
                <Text className="block text-xs font-black text-[#B45309]">
                  当团长 100% 必得：{teamPerk.leaderPrizeName}
                </Text>
                <Text className="block text-xs text-[#b98a4e] mt-1">
                  凑满 {teamPerk.teamSize} 人立刻开盒，队员随机抽、人人有奖
                </Text>
              </View>
            </View>
          )}
          <View className="w-full flex flex-col gap-3 mt-4">
            <Button
              className="w-full pop-btn h-auto py-3 rounded-2xl border-0 whitespace-normal"
              onClick={goTeamLottery}
            >
              <View className="w-full flex flex-row items-center px-1">
                <View className="mr-3 flex h-9 w-9 items-center justify-center rounded-full" style={{ backgroundColor: 'rgba(255,255,255,0.2)' }}>
                  <Users size={18} color="#ffffff" />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="block text-sm font-black text-white">组队抽 · 团长必得</Text>
                  <Text className="block text-xs mt-1 leading-5" style={{ color: 'rgba(255,255,255,0.86)' }}>
                    {teamPerk.leaderPrizeName
                      ? `当团长必得「${teamPerk.leaderPrizeName}」，队友进队人人有奖`
                      : '当团长必得专属团长奖，队友进队人人有奖'}
                  </Text>
                </View>
              </View>
            </Button>
            <Button
              className="w-full bg-[#2b1417] text-white rounded-2xl h-auto py-3 whitespace-normal"
              onClick={goNormalLottery}
            >
              <View className="w-full flex flex-row items-center px-1">
                <View className="mr-3 flex h-9 w-9 items-center justify-center rounded-full" style={{ backgroundColor: 'rgba(255,255,255,0.15)' }}>
                  <Gift size={18} color="#ffffff" />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="block text-sm font-black text-white">自己抽 · 秒开奖</Text>
                  <Text className="block text-xs mt-1 leading-5" style={{ color: 'rgba(255,255,255,0.72)' }}>不用等人，付完立刻开盒，结果马上揭晓</Text>
                </View>
              </View>
            </Button>
          </View>
        </DialogContent>
      </Dialog>
    </View>
  )
}
