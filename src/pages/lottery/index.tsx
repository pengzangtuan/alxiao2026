import { useState, useEffect, useMemo, useRef } from 'react'
import Taro, { useRouter, useDidShow, useShareAppMessage, useShareTimeline } from '@tarojs/taro'
import { View, Text, Image } from '@tarojs/components'
import { Network } from '@/network'
import { preloadSubscribeTemplates, requestSubscribeByScene } from '@/utils/subscribe-message'
import { navigateToTabBar } from '@/utils/navigate'
import { Button } from '@/components/ui/button'
import AppTabBar from '@/components/app-tab-bar'
import { TuantuanLoader } from '@/components/tuantuan-loader'
import {
  Gift,
  Ticket,
  Coffee,
  UtensilsCrossed,
  House,
  Share2,
  PartyPopper,
  Sparkles,
} from 'lucide-react-taro'
import { formatDateTime } from '@/lib/utils'
import { goLoginPage } from '@/utils/login-redirect'
import { buildBoostShare, buildWinShare, fetchShareCoverUrl, trackShare } from '@/lib/share'
import './index.css'

type Stage = 'loading' | 'select' | 'opening' | 'result'

interface DrawResultData {
  is_winner: boolean
  prize_name: string
  prize_type?: string
  image_url?: string
  redemption_code?: string
  refund_amount?: string
  coupon_code?: string
  coupon_amount?: string
  coupon_min_spend?: string
  discount_rate?: number
  discount_cap?: number
  discount_capped?: boolean
  product_name?: string
  record_id?: string
  refund_status?: string
  expired?: boolean
  expiry_hours?: number
  expiry_date?: string
  /** 奖品图（record/draw 返回，用于 win 场景分享封面） */
  prize_image?: string
}

interface PrizePoolItem {
  id: string
  name: string
  prize_type?: string
  image_url?: string | null
}

const LOGO_URL =
  'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/popup_mascot_box_v3_7348436c_cd186a3a.png?sign=2102468949-167c99c778-0-ee299d9fb5b1b984bc8995b3ca408bb0555e8af4bc2e341103b3fcf05a721952'

// 顶部标题区右侧 3D 礼盒插画（从设计稿中单独裁出，边缘做了羽化，可直接融进页面暖色背景）
const GIFT_BOX_URL = 'https://pzt.pzt2026.top/qiniu/202611/82986a359667bba394a0.png'

// 主标题「膨胀盲盒」逐字拆开做潮玩贴纸效果：每个字的旋转角度与下沉量
const HERO_TITLE_CHARS = [
  { ch: '膨', rotate: '-6deg', translateY: '2px' },
  { ch: '胀', rotate: '4deg', translateY: '-1px' },
  { ch: '盲', rotate: '-4deg', translateY: '1px' },
  { ch: '盒', rotate: '5deg', translateY: '-2px' },
]

// 白字 + 橙色描边 + 底部立体投影，模拟潮玩贴纸的厚重质感（小程序端靠多层 text-shadow 实现描边）
const HERO_TITLE_SHADOW = [
  '3px 0 0 #FF7A33',
  '-3px 0 0 #FF7A33',
  '0 3px 0 #FF7A33',
  '0 -3px 0 #FF7A33',
  '2px 2px 0 #FF7A33',
  '-2px 2px 0 #FF7A33',
  '2px -2px 0 #FF7A33',
  '-2px -2px 0 #FF7A33',
  '0 6px 0 #F26522',
  '0 8px 0 #E4551A',
  '0 12px 14px rgba(196, 74, 12, 0.35)',
].join(', ')

// 9 个盲盒图片（用户提供的 3D 黏土风 07/08/09，不裁切原始比例，七牛云存储）
const BOX_IMAGES = [
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9201.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9202.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9203.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9204.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9205.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9206.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9207.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9208.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9209.png',
]


const CONFETTI_COLORS = ['#FF6B9D', '#FFA502', '#F7B731', '#45AAF2', '#A55EEA', '#FF8A5C', '#2ED573', '#FFFFFF']

// 中奖弹窗吉祥物盒子图（设计稿切图，底色已羽化为奶油色，TOS 存储）
const MASCOT_POPUP_URL =
  'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/popup_mascot_box_v3_7348436c_cd186a3a.png?sign=2102468949-167c99c778-0-ee299d9fb5b1b984bc8995b3ca408bb0555e8af4bc2e341103b3fcf05a721952'

const POOL_ICON_COLORS = ['#FF6B9D', '#A55EEA', '#45AAF2', '#2ED573']

export default function Lottery() {
  const router = useRouter()
  const orderId = router.params?.orderId || ''
  const recordId = router.params?.recordId || ''
  // 组队抽奖模式：从 team-lottery 页跳转时带 team_group_id 参数
  const teamGroupId = router.params?.team_group_id || ''
  const isTeamDraw = Boolean(teamGroupId)
  // 游戏抽奖模式：消消乐等玩法统一复用本页盲盒引擎，通过 sessionId 指定对局
  const gameSessionId = router.params?.sessionId || ''
  const gameMode: 'guaranteed' | 'blindbox' = router.params?.mode === 'guaranteed' ? 'guaranteed' : 'blindbox'
  const gameSourceName = router.params?.merchantName ? decodeURIComponent(router.params.merchantName) : ''
  const isGameDraw = Boolean(gameSessionId)

  const [stage, setStage] = useState<Stage>('loading')
  const [userId, setUserId] = useState('')
  const [selectedBox, setSelectedBox] = useState<number | null>(null)
  const [needShare, setNeedShare] = useState(false)
  const [sharePending, setSharePending] = useState(false)
  const [drawResult, setDrawResult] = useState<DrawResultData | null>(null)
  // win 场景分享封面（TOS 签名直链预取，分享回调时直接可用，避免运行时代理抖动）
  const [winCoverUrl, setWinCoverUrl] = useState('')
  const [exploding, setExploding] = useState(false)
  const [drawing, setDrawing] = useState(false)
  const [prizePool, setPrizePool] = useState<PrizePoolItem[]>([])
  const [qrCodeUrl, setQrCodeUrl] = useState<string>('')
  const [qrError, setQrError] = useState<string>('')
  const [showQrView, setShowQrView] = useState(false)

  const stateRef = useRef({
    sharePending,
    orderId,
    selectedBox,
    stage,
    isTeamDraw,
    teamGroupId,
    userId,
    isGameDraw,
    gameSessionId,
    gameMode,
  })
  stateRef.current = {
    sharePending,
    orderId,
    selectedBox,
    stage,
    isTeamDraw,
    teamGroupId,
    userId,
    isGameDraw,
    gameSessionId,
    gameMode,
  }

  const env = Taro.getEnv()
  const isMiniApp = env === Taro.ENV_TYPE.WEAPP || env === Taro.ENV_TYPE.TT

  // 中奖彩带粒子
  const confetti = useMemo(
    () =>
      Array.from({ length: 26 }, (_, i) => ({
        id: i,
        left: `${(i * 37) % 100}%`,
        delay: `${(i % 8) * 0.25}s`,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        size: i % 3 === 0 ? 10 : 7,
        round: i % 2 === 0,
      })),
    []
  )

  // 开盒金光粒子
  const sparkles = useMemo(
    () =>
      Array.from({ length: 10 }, (_, i) => ({
        id: i,
        left: `${8 + ((i * 23) % 84)}%`,
        delay: `${(i % 5) * 0.12}s`,
        size: 6 + (i % 4) * 3,
        color: ['#FFD700', '#FFF3B0', '#FFB340', '#FFFFFF'][i % 4],
        round: i % 2 === 0,
      })),
    []
  )

  // 转发给朋友：点「炫耀一下」时走 win 场景（奖品名+庆祝底图），其余走 boost 助力场景（权重+0.5 钩子）
  // 微信分享回调是页面级单例，用同步 storage 标志区分触发来源（按钮 onClick 先于回调执行）
  useShareAppMessage(() => {
    const winFlag = Taro.getStorageSync('lottery_win_share_flag')
    if (winFlag) {
      Taro.removeStorageSync('lottery_win_share_flag')
      const prizeName = drawResult?.prize_name || ''
      const share = buildWinShare(prizeName, drawResult?.prize_image || drawResult?.image_url || '', 'share', winCoverUrl)
      trackShare('win', recordId || drawResult?.record_id || undefined, { page: 'pages/lottery/index', template: share.title })
      return {
        title: share.title,
        path: `/pages/lottery/index?recordId=${recordId}`,
        imageUrl: share.imageUrl,
      }
    }
    const name = Taro.getStorageSync('nick_name') || '好友'
    const share = buildBoostShare(name, orderId || recordId || 'box', 'share')
    trackShare('boost', orderId || recordId || '', { page: 'pages/lottery/index', template: share.title })
    return {
      title: share.title,
      path: `/pages/lottery/index?recordId=${recordId}`,
      imageUrl: share.imageUrl,
    }
  })

  // 分享到朋友圈：boost 场景文案（朋友圈无法由页面按钮拉起，用户从右上角「···」进入）
  useShareTimeline(() => {
    const name = Taro.getStorageSync('nick_name') || '好友'
    const share = buildBoostShare(name, orderId || recordId || 'box', 'square')
    return {
      title: share.title,
      query: recordId ? `recordId=${recordId}` : '',
      imageUrl: share.imageUrl,
    }
  })

  // 中奖后获取核销二维码（商品/霸王餐等可核销类型）
  useEffect(() => {
    preloadSubscribeTemplates()
  }, [])

  useEffect(() => {
    const redeemableTypes = ['product', 'free_meal', 'refund']
    if (stage === 'result' && drawResult?.prize_type && redeemableTypes.includes(drawResult.prize_type) && drawResult?.record_id && !qrCodeUrl && drawResult?.refund_status !== 'voided') {
      console.log('[Lottery] 获取核销二维码', { record_id: drawResult.record_id, prize_type: drawResult.prize_type })
      Network.request({ url: `/api/lottery/qrcode/${drawResult.record_id}`, method: 'GET' })
        .then((res) => {
          console.log('[Lottery] 核销二维码响应', res.data)
          const data = (res.data as any)?.data
          if (data?.qrcode) {
            setQrCodeUrl(data.qrcode)
            setQrError('')
            // 游戏抽奖不走订单记录接口，有效期从二维码接口补齐
            setDrawResult(prev =>
              prev
                ? {
                    ...prev,
                    expiry_hours: data.expiry_hours ?? prev.expiry_hours,
                    expiry_date: data.expiry_date || prev.expiry_date,
                    expired: !!data.expired,
                  }
                : prev,
            )
          } else {
            setQrError((res.data as any)?.msg || '二维码生成失败，凭核销码到店核销')
          }
        })
        .catch((err) => {
          console.error('[Lottery] 获取核销二维码失败', err)
          setQrError('二维码生成失败，凭核销码到店核销')
        })
    }
  }, [stage, drawResult, qrCodeUrl])

  // 中奖弹窗展示期间隐藏 H5 顶部导航栏，保证弹窗完整覆盖
  useEffect(() => {
    if (Taro.getEnv() !== Taro.ENV_TYPE.WEB) return
    if (stage === 'result' && drawResult?.is_winner) {
      document.body.classList.add('lottery-win-popup-active')
      return () => document.body.classList.remove('lottery-win-popup-active')
    }
  }, [stage, drawResult])

  const fetchOrder = async (uid: string) => {
    console.log('[Lottery] 请求订单信息', { url: `/api/orders/${orderId}`, method: 'GET' })
    const res = await Network.request({ url: `/api/orders/${orderId}`, method: 'GET' })
    console.log('[Lottery] 订单信息响应', res.data)
    const envelope = res.data as any
    const order = envelope?.data
    if (!order) throw new Error('订单不存在')
    if (order.user_id && uid && order.user_id !== uid) {
      Taro.showToast({ title: '订单与当前用户不匹配', icon: 'none' })
    }
    return order
  }

  const fetchRecord = async (autoStage = true): Promise<boolean> => {
    // If we have recordId, use the record-by-id endpoint; otherwise use orderId
    if (recordId) {
      console.log('[Lottery] 查询抽奖记录(by recordId)', { url: `/api/lottery/record-by-id/${recordId}`, method: 'GET' })
      const res = await Network.request({ url: `/api/lottery/record-by-id/${recordId}`, method: 'GET' })
      console.log('[Lottery] 抽奖记录响应', res.data)
      const envelope = res.data as any
      const record = envelope?.data
      if (record && record.id) {
        setDrawResult({
          is_winner: !!record.is_winner,
          prize_name: record.prize_name || '',
          prize_type: record.prize_type,
          product_name: record.product_name || '',
          redemption_code: record.redemption_code || '',
          refund_amount: record.refund_amount || '0',
          record_id: record.id || '',
          refund_status: record.refund_status || 'pending',
          discount_rate: record.discount_rate || 0,
          discount_cap: record.discount_cap || 0,
          discount_capped: !!record.discount_capped,
          expired: !!record.expired,
          expiry_hours: record.expiry_hours || 0,
          expiry_date: record.expiry_date || '',
          prize_image: record.prize_image || record.image_url || '',
        })
        // 预取 win 分享封面直链（奖品图优先，失败自动回退底图，异步不阻塞弹窗）
        fetchShareCoverUrl('win', 'share', record.prize_image || record.image_url || '')
          .then(url => { if (url) setWinCoverUrl(url) })
          .catch(() => {})
        if (autoStage) setStage('result')
        return true
      }
      return false
    }

    if (!orderId) return false
    console.log('[Lottery] 查询抽奖记录', { url: `/api/lottery/record/${orderId}`, method: 'GET' })
    const res = await Network.request({ url: `/api/lottery/record/${orderId}`, method: 'GET' })
    console.log('[Lottery] 抽奖记录响应', res.data)
    const envelope = res.data as any
    const record = envelope?.data
    if (record && record.id) {
      setDrawResult({
        is_winner: !!record.is_winner,
        prize_name: record.prize_name || '',
        prize_type: record.prize_type,
        product_name: record.product_name || '',
        redemption_code: record.redemption_code || '',
        refund_amount: record.refund_amount || '0',
        record_id: record.id || '',
        refund_status: record.refund_status || 'pending',
        discount_rate: record.discount_rate || 0,
        discount_cap: record.discount_cap || 0,
        discount_capped: !!record.discount_capped,
        expired: !!record.expired,
        expiry_hours: record.expiry_hours || 0,
        expiry_date: record.expiry_date || '',
        prize_image: record.prize_image || record.image_url || '',
      })
      // 预取 win 分享封面直链（奖品图优先，失败自动回退底图，异步不阻塞弹窗）
      fetchShareCoverUrl('win', 'share', record.prize_image || record.image_url || '')
        .then(url => { if (url) setWinCoverUrl(url) })
        .catch(() => {})
      if (autoStage) setStage('result')
      return true
    }
    return false
  }

  // 今日奖池
  const fetchPrizePool = async () => {
    try {
      const url = orderId ? `/api/prizes/active?order_id=${orderId}` : '/api/prizes/active'
      console.log('[Lottery] 请求奖池', { url, method: 'GET' })
      const res = await Network.request({ url, method: 'GET' })
      // 接口直接返回数组（无信封结构），兼容两种返回格式
      const raw = res.data as any
      const list = Array.isArray(raw) ? raw : (raw?.data || [])
      console.log('[Lottery] 奖池响应', list)
      if (Array.isArray(list)) setPrizePool(list.slice(0, 4))
    } catch (err) {
      console.error('[Lottery] 获取奖池失败:', err)
    }
  }

  useEffect(() => {
    const init = async () => {
      const uid = Taro.getStorageSync('user_id') || ''
      setUserId(uid)
      void fetchPrizePool()
      // 组队抽奖模式：不需要订单/记录校验，直接进入选盒阶段
      if (isTeamDraw) {
        if (!uid) {
          Taro.showToast({ title: '请先登录', icon: 'none' })
          setTimeout(() => goLoginPage(), 1200)
          return
        }
        setStage('select')
        return
      }
      // 游戏抽奖模式：不做订单/记录校验，直接进入选盒阶段
      if (isGameDraw) {
        if (!uid) {
          Taro.showToast({ title: '请先登录', icon: 'none' })
          setTimeout(() => goLoginPage(), 1200)
          return
        }
        setStage('select')
        return
      }
      if (!orderId && !recordId) {
        Taro.showToast({ title: '缺少订单参数', icon: 'none' })
        setTimeout(() => Taro.navigateBack(), 1200)
        return
      }
      if (!uid) {
        Taro.showToast({ title: '请先登录', icon: 'none' })
        setTimeout(() => goLoginPage(), 1200)
        return
      }
      try {
        const hasRecord = await fetchRecord()
        if (!hasRecord) {
          if (!orderId) {
            Taro.showToast({ title: '记录不存在', icon: 'none' })
            setTimeout(() => Taro.navigateBack(), 1200)
            return
          }
          await fetchOrder(uid)
          setStage('select')
        }
      } catch (err) {
        console.error('[Lottery] 初始化失败:', err)
        Taro.showToast({ title: '加载失败，请重试', icon: 'none' })
        setTimeout(() => Taro.navigateBack(), 1200)
      }
    }
    init()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 小程序分享后返回页面：标记分享并继续开奖
  useDidShow(() => {
    const s = stateRef.current
    if (s.sharePending) {
      setSharePending(false)
      void handleShareDone()
    }
  })

  const markOrderShared = async () => {
    console.log('[Lottery] 标记订单已分享', { url: `/api/orders/${orderId}/share`, method: 'POST' })
    let firstShared = false
    try {
      const res = await Network.request({ url: `/api/orders/${orderId}/share`, method: 'POST' })
      console.log('[Lottery] 标记分享响应', res.statusCode, res.data)
      firstShared = res.statusCode === 200
    } catch (err: any) {
      // 已分享过会报 400，不重复累计分享次数
      console.log('[Lottery] 标记分享异常（可能已分享过）:', err?.message)
    }
    // 首次分享成功 → 分享次数+1（每位霸王餐权重+0.5，最多计入10位）
    if (firstShared && userId) {
      try {
        const shareRes = await Network.request({ url: `/api/lottery/share/${userId}`, method: 'POST' })
        console.log('[Lottery] 分享次数+1 响应', shareRes.statusCode, shareRes.data)
      } catch (err: any) {
        console.log('[Lottery] 分享次数累加失败:', err?.message)
      }
    }
  }

  const handleShareDone = async () => {
    setNeedShare(false)
    await markOrderShared()
    Taro.showToast({ title: '分享成功，霸王餐概率提升', icon: 'none' })
  }

  // H5 端：点击按钮直接完成"分享"
  const handleH5Share = async () => {
    Taro.showLoading({ title: '分享中...' })
    await markOrderShared()
    Taro.hideLoading()
    setNeedShare(false)
    Taro.showToast({ title: '分享成功，霸王餐概率提升', icon: 'none' })
  }

  // 点击盲盒直接开奖（分享仅用于提升霸王餐概率，不再强制）
  const handleBoxClick = (index: number) => {
    if (drawing || stage !== 'select') return
    // 点击抽奖瞬间同步请求订阅授权（中奖/奖品核销/优惠券到期通知），不阻断抽奖流程
    requestSubscribeByScene('lottery')
    setSelectedBox(index)
    void startDraw(index)
  }

  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  const startDraw = async (boxIndex?: number) => {
    const idx = boxIndex ?? stateRef.current.selectedBox
    if (idx === null || idx === undefined) return
    setSelectedBox(idx)
    setDrawing(true)
    setStage('opening')

    try {
      const isTeam = stateRef.current.isTeamDraw
      const isGame = stateRef.current.isGameDraw
      const url = isTeam
        ? `/api/team-lottery/groups/${stateRef.current.teamGroupId}/draw`
        : isGame
          ? `/api/match-game/sessions/${stateRef.current.gameSessionId}/draw`
          : '/api/lottery/draw'
      const data = isTeam
        ? { user_id: stateRef.current.userId }
        : isGame
          ? { user_id: stateRef.current.userId, mode: stateRef.current.gameMode }
          : { order_id: stateRef.current.orderId, user_id: stateRef.current.userId }
      console.log('[Lottery] 发起抽奖', { url, method: 'POST', data })
      const [res] = await Promise.all([
        Network.request({ url, method: 'POST', data }),
        delay(isTeam ? 2400 : 2400), // 保证开奖动画完整播放
      ])
      console.log('[Lottery] 抽奖响应', res.data)
      const envelope = res.data as any
      if (envelope?.code === 200 && envelope?.data) {
        if (isTeam || isGame) {
          // 组队抽奖 / 游戏抽奖：直接把后端返回作为 drawResult 使用，不走 record 接口
          const d = envelope.data
          const result: DrawResultData = {
            record_id: isGame ? `mg_${stateRef.current.gameSessionId}` : d.record_id || '',
            prize_type: d.prize_type || 'coupon',
            prize_name: d.prize_name || '谢谢参与',
            is_winner: d.is_winner !== false,
            redemption_code: d.redemption_code || '',
            coupon_code: d.coupon_code || '',
            refund_amount: d.refund_amount != null ? String(Number(d.refund_amount).toFixed(2)) : '0',
            refund_status: d.refund_status || null,
            discount_rate: d.discount_rate,
            discount_cap: d.discount_cap,
            discount_capped: d.discount_capped,
            coupon_amount: d.coupon_amount != null ? String(Number(d.coupon_amount).toFixed(2)) : '',
            coupon_min_spend: d.coupon_min_spend != null ? String(d.coupon_min_spend) : '',
            product_name: d.product_name,
            image_url: d.prize_image || d.image_url || '',
            expiry_date: d.expiry_date || null,
            prize_image: d.prize_image || d.image_url || '',
          }
          setDrawResult(result)
          // 预取二维码
          if (result.redemption_code) {
            try {
              const qrRes = await Network.request({ url: `/api/lottery/qrcode/${result.record_id}`, method: 'GET' })
              const qrEnvelope = qrRes.data as any
              const qrUrl = qrEnvelope?.data?.qrcode || qrEnvelope?.data?.qrcode_url
              if (qrEnvelope?.code === 200 && qrUrl) {
                setQrCodeUrl(qrUrl)
              }
            } catch (e) {
              console.warn('[Lottery] 二维码预取失败', e)
            }
          }
          Taro.vibrateShort?.({ type: 'heavy' })
        } else {
          // 普通抽奖：统一走记录接口拉取富化数据
          await fetchRecord(false)
        }
      } else {
        throw new Error(envelope?.msg || '抽奖失败')
      }
    } catch (err: any) {
      console.error('[Lottery] 抽奖失败:', err)
      const msg = err?.data?.msg || err?.message || '抽奖失败，请重试'
      // 已抽过奖：普通抽奖拉记录；组队抽奖也尝试刷新队伍详情展示团长奖/已有结果
      if (String(msg).includes('已抽过奖') || String(msg).includes('无需再抽')) {
        try {
          if (stateRef.current.isTeamDraw) {
            // 返回组队页展示奖品结果
            Taro.showToast({ title: '你已抽过奖', icon: 'none' })
            setTimeout(() => Taro.navigateBack(), 800)
          } else {
            await fetchRecord()
          }
          setDrawing(false)
          return
        } catch (e) {
          console.error('[Lottery] 拉取已有记录失败:', e)
        }
      }
      Taro.showToast({ title: String(msg).slice(0, 30), icon: 'none' })
      setStage('select')
      setSelectedBox(null)
      setDrawing(false)
      return
    }

    // 爆开动画后展示结果
    setExploding(true)
    setTimeout(() => {
      setStage('result')
      setExploding(false)
      setDrawing(false)
    }, 900)
  }

  const goHome = () => {
    navigateToTabBar('/pages/index/index')
  }

  const goRecords = () => {
    Taro.navigateTo({ url: '/pages/lottery-records/index' })
  }

  const renderPoolIcon = (item: PrizePoolItem, index: number) => {
    const color = POOL_ICON_COLORS[index % POOL_ICON_COLORS.length]
    const name = item.name || ''
    if (item.prize_type === 'coupon') return <Ticket size={22} color={color} />
    if (name.includes('霸王餐') || name.includes('免单')) return <UtensilsCrossed size={22} color={color} />
    if (name.includes('饮') || name.includes('茶') || name.includes('咖啡')) return <Coffee size={22} color={color} />
    if (name.includes('券')) return <Ticket size={22} color={color} />
    return <Gift size={22} color={color} />
  }

  const renderPrizeExtra = () => {
    if (!drawResult?.is_winner) return null
    const type = drawResult.prize_type
    if (type === 'coupon' && drawResult.discount_rate) {
      return (
        <View className="mt-2">
          <Text className="block text-sm text-amber-700 text-center">
            消费券金额随后返还原账户
          </Text>
          {drawResult.discount_capped ? (
            <Text className="block text-xs text-amber-500 mt-1 text-center">
              单笔最高优惠 ¥{drawResult.discount_cap}，已按上限返还 ¥{drawResult.refund_amount}
            </Text>
          ) : null}
        </View>
      )
    }
    if (type === 'product' || type === 'free_meal') {
      const isFreeMeal = type === 'free_meal'
      return (
        <View className="mt-3 w-full">
          {drawResult.product_name ? (
            <Text className={`block text-sm text-amber-700 mb-1 text-center ${isFreeMeal ? 'font-bold' : ''}`}>
              {isFreeMeal ? `霸王餐商品：${drawResult.product_name}` : `奖品：${drawResult.product_name}`}
            </Text>
          ) : null}
          {isFreeMeal && (
            <Text className="block text-sm text-amber-700 mb-2 text-center">
              本单免单 ¥{drawResult.refund_amount}，退款将原路返回
            </Text>
          )}
          {drawResult.redemption_code ? (
            <View className="w-full flex flex-col items-center gap-3 mt-1">
              {/* 过期提示 */}
              {drawResult.expired && (
                <View className="bg-red-50 rounded-xl px-4 py-3 w-full flex flex-col items-center gap-1">
                  <Text className="block text-base font-bold text-red-600 text-center">兑奖已过期</Text>
                  <Text className="block text-xs text-red-400 text-center">
                    兑奖有效期为 {drawResult.expiry_hours} 小时，已于 {drawResult.expiry_date ? formatDateTime(drawResult.expiry_date) : ''} 过期
                  </Text>
                  <Text className="block text-xs text-gray-400 text-center">请联系商家处理</Text>
                </View>
              )}
              {/* 核销二维码（未过期且未核销时显示） */}
              {!drawResult.expired && (
                <>
                  {drawResult.refund_status === 'voided' ? (
                    <View className="bg-gray-50 rounded-2xl p-4 flex flex-col items-center" style={{ width: '180px', height: '180px', justifyContent: 'center' }}>
                      <Text className="block text-base text-gray-500 font-bold">已作废</Text>
                      <Text className="block text-xs text-gray-400 mt-1">关联订单已退款</Text>
                    </View>
                  ) : drawResult.refund_status === 'redeemed' ? (
                    <View className="bg-gray-50 rounded-2xl p-4 flex flex-col items-center" style={{ width: '180px', height: '180px', justifyContent: 'center' }}>
                      <Text className="block text-base text-green-600 font-bold">{drawResult.prize_type === 'coupon' ? '✓ 已返现' : '✓ 已核销'}</Text>
                      <Text className="block text-xs text-gray-400 mt-1">{drawResult.prize_type === 'coupon' ? '返现金额已原路退回' : '奖品已领取'}</Text>
                    </View>
                  ) : (
                    <View className="bg-white rounded-2xl p-4 flex flex-col items-center" style={{ boxShadow: '0 4rpx 16rpx rgba(0,0,0,0.08)' }}>
                      {qrCodeUrl ? (
                        <Image
                          src={qrCodeUrl}
                          mode="aspectFit"
                          style={{ width: '180px', height: '180px' }}
                        />
                      ) : (
                        <View style={{ width: '180px', height: '180px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column' }}>
                          <Text className="block text-xs text-gray-400 text-center">
                            {qrError ? '二维码暂不可用' : '二维码加载中...'}
                          </Text>
                          {qrError ? (
                            <Text className="block text-xs text-gray-400 text-center mt-1" style={{ paddingLeft: 12, paddingRight: 12 }}>
                              凭下方核销码到店核销
                            </Text>
                          ) : null}
                        </View>
                      )}
                      <Text className="block text-xs text-gray-400 mt-2">商家扫一扫核销奖品</Text>
                    </View>
                  )}
                </>
              )}
              {/* 核销码 */}
              {drawResult.refund_status === 'voided' ? (
                <View className="bg-gray-100 rounded-xl px-4 py-2 flex flex-row items-center justify-center gap-2">
                  <Text className="block text-xs text-gray-400">订单已退款，该奖品无法核销</Text>
                </View>
              ) : (
                <View className="bg-amber-50 rounded-xl px-4 py-2 flex flex-row items-center justify-center gap-2">
                  <Text className="block text-xs text-amber-500">核销码</Text>
                  <Text className="block text-base font-bold text-amber-800 tracking-wider">
                    {drawResult.redemption_code}
                  </Text>
                </View>
              )}
              {/* 有效期提示 */}
              {drawResult.refund_status !== 'voided' && !drawResult.expired && (drawResult.expiry_hours ?? 0) > 0 && (
                <Text className="block text-xs text-gray-400 text-center">
                  兑奖有效期 {drawResult.expiry_hours} 小时
                  {drawResult.expiry_date ? `，请于 ${formatDateTime(drawResult.expiry_date)} 前使用` : ''}
                </Text>
              )}
              {/* 核销状态 */}
              {drawResult.refund_status === 'redeemed' && !drawResult.expired && (
                <View className="flex flex-row items-center gap-1">
                  <View className="w-4 h-4 rounded-full bg-green-500 flex items-center justify-center">
                    <Text className="text-white text-xs">✓</Text>
                  </View>
                  <Text className="block text-sm text-green-600 font-medium">{drawResult.prize_type === 'coupon' ? '已返现' : '已核销'}</Text>
                </View>
              )}
            </View>
          ) : null}
        </View>
      )
    }
    // 兼容已抽记录（无 prize_type）
    if (drawResult.redemption_code) {
      return (
        <View className="bg-amber-50 rounded-xl px-4 py-3 mt-3 w-full">
          <Text className="block text-xs text-amber-500 mb-1 text-center">兑换码（到店出示）</Text>
          <Text className="block text-base font-bold text-amber-800 tracking-wider text-center">
            {drawResult.redemption_code}
          </Text>
        </View>
      )
    }
    if (drawResult.refund_amount && parseFloat(drawResult.refund_amount) > 0) {
      return (
        <Text className="block text-sm text-amber-700 mt-2 text-center">
          返现 ¥{drawResult.refund_amount} 将原路返回
        </Text>
      )
    }
    return null
  }

  // ===== 顶部标题区：真实文本重排版（潮玩贴纸风），暖色背景直接透出 =====
  const renderTitleCard = () => (
    <View style={{ position: 'relative', zIndex: 2 }}>
      <View
        className="w-full"
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          paddingTop: '6px',
          paddingBottom: '10px',
          paddingLeft: '20px',
          minHeight: '150px',
          overflow: 'hidden',
        }}
      >
        {/* 右侧柔光：提升画面质感，让礼盒与背景之间形成体积感 */}
        <View
          style={{
            position: 'absolute',
            right: '-20px',
            top: '50%',
            width: '230px',
            height: '150px',
            marginTop: '-75px',
            borderRadius: '999px',
            background: 'radial-gradient(circle at 50% 50%, rgba(255, 238, 200, 0.85) 0%, rgba(255, 214, 150, 0.35) 55%, rgba(255, 200, 130, 0) 100%)',
            pointerEvents: 'none',
          }}
        />

        {/* 右侧 3D 礼盒插画 */}
        <Image
          src={GIFT_BOX_URL}
          mode="aspectFit"
          style={{
            position: 'absolute',
            right: '-6px',
            top: '50%',
            width: '52%',
            height: '132px',
            marginTop: '-66px',
          }}
        />

        {/* 点缀星点：潮玩贴纸常见的细碎亮点 */}
        <View
          style={{
            position: 'absolute',
            left: '47%',
            top: '18px',
            width: '8px',
            height: '8px',
            borderRadius: '999px',
            backgroundColor: 'rgba(255, 255, 255, 0.95)',
            pointerEvents: 'none',
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: '58%',
            bottom: '30px',
            width: '6px',
            height: '6px',
            borderRadius: '999px',
            backgroundColor: 'rgba(255, 246, 210, 0.95)',
            pointerEvents: 'none',
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: '5%',
            bottom: '14px',
            width: '5px',
            height: '5px',
            borderRadius: '999px',
            backgroundColor: 'rgba(255, 255, 255, 0.7)',
            pointerEvents: 'none',
          }}
        />

        {/* 左侧文字区 */}
        <View style={{ position: 'relative', zIndex: 2, display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
          {/* 品牌标签：糖果渐变胶囊 + 轻微倾斜，营造贴纸感 */}
          <View
            style={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: '#FF5A3C',
              borderRadius: '999px',
              paddingTop: '3px',
              paddingBottom: '3px',
              paddingLeft: '14px',
              paddingRight: '14px',
              transform: 'rotate(-3deg)',
              boxShadow: '0 4px 8px rgba(255, 90, 60, 0.32)',
              border: '2px solid #FFFFFF',
            }}
          >
            <Text style={{ color: '#FFFFFF', fontSize: '15px', fontWeight: '900', letterSpacing: '1px' }}>
              膨胀团
            </Text>
          </View>

          {/* 主标题：逐字旋转 + 描边 + 立体投影 */}
          <View
            style={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'flex-end',
              marginTop: '4px',
              marginLeft: '-2px',
            }}
          >
            {HERO_TITLE_CHARS.map((item) => (
              <Text
                key={item.ch}
                style={{
                  display: 'block',
                  fontSize: '38px',
                  lineHeight: '46px',
                  fontWeight: '900',
                  color: '#FFFFFF',
                  textShadow: HERO_TITLE_SHADOW,
                  transform: `rotate(${item.rotate}) translateY(${item.translateY})`,
                  marginRight: '2px',
                }}
              >
                {item.ch}
              </Text>
            ))}
          </View>

          {/* 利益点：奶白胶囊 + 橙色字，收口更精致 */}
          <View
            style={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              marginTop: '8px',
              backgroundColor: 'rgba(255, 252, 246, 0.96)',
              borderRadius: '999px',
              paddingTop: '5px',
              paddingBottom: '5px',
              paddingLeft: '12px',
              paddingRight: '12px',
              boxShadow: '0 3px 8px rgba(214, 112, 40, 0.16)',
            }}
          >
            <View
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '999px',
                backgroundColor: '#FF6B35',
                marginRight: '6px',
              }}
            />
            <Text style={{ color: '#E9581F', fontSize: '13px', fontWeight: '800', letterSpacing: '0.5px' }}>
              下单获得一次盲盒机会
            </Text>
          </View>
        </View>
      </View>
      {/* 游戏抽奖（消消乐等）来源提示：统一复用本页盲盒引擎，仅补充来源信息 */}
      {stage === 'select' && isGameDraw && (
        <View className="flex flex-col items-center mt-2">
          <Text
            className="block text-base font-black text-white"
            style={{ textShadow: '0 2px 4px rgba(180, 80, 10, 0.35)' }}
          >
            {gameSourceName ? `${gameSourceName} · 闯关奖励` : '闯关奖励'}
          </Text>
          <Text
            className="block text-xs font-bold text-white mt-1"
            style={{ textShadow: '0 1px 3px rgba(180, 80, 10, 0.3)' }}
          >
            点一个盲盒，把奖励带回家
          </Text>
        </View>
      )}
      {/* 开盒 / 结果阶段的动态文案 */}
      {stage !== 'select' && stage !== 'loading' && (
        <View className="flex flex-col items-center mt-2">
          <Text
            className="block text-lg font-black text-white"
            style={{ textShadow: '0 2px 4px rgba(180, 80, 10, 0.35)' }}
          >
            {stage === 'opening' ? '正在打开惊喜' : drawResult?.is_winner ? '恭喜中奖！' : '差一点点'}
          </Text>
          <Text
            className="block text-xs font-bold text-white mt-1"
            style={{ textShadow: '0 1px 3px rgba(180, 80, 10, 0.3)' }}
          >
            {stage === 'opening' ? '膨胀团为你准备了好运' : drawResult?.is_winner ? '膨胀团为你送上惊喜福利' : '好运正在路上'}
          </Text>
        </View>
      )}
    </View>
  )

  // ===== 盲盒玩法区：白卡 + 顶部胶囊标签 =====
  const renderBoxes = () => (
    <View className="clay-card mx-4 mt-12 px-3 pt-5 pb-4" style={{ position: 'relative', zIndex: 2 }}>
      {/* 玩法标签胶囊（压在卡片上边缘） */}
      <View
        style={{
          position: 'absolute',
          top: '-18px',
          left: 0,
          right: 0,
          display: 'flex',
          flexDirection: 'row',
          justifyContent: 'center',
          zIndex: 3,
        }}
      >
        <View
          className="clay-tag px-6 flex flex-row items-center"
          style={{ gap: '4px', paddingTop: '6px', paddingBottom: '6px' }}
        >
          <Sparkles size={14} color="#FFF3B0" />
          <Text className="block text-white text-sm font-black" style={{ letterSpacing: '1px', textShadow: '0 1px 2px rgba(160, 50, 5, 0.3)' }}>
            盲盒玩法
          </Text>
        </View>
      </View>
      <View className="grid grid-cols-3 gap-x-1 gap-y-2 px-3 mt-1">
        {BOX_IMAGES.map((img, index) => {
          const isSelected = selectedBox === index
          const isOpening = stage === 'opening'
          const dimmed = isOpening && !isSelected
          const openingThis = isOpening && isSelected
          return (
            <View
              key={index}
              style={{ opacity: dimmed ? 0.25 : 1, transition: 'opacity 0.4s', transform: 'scale(0.85)' }}
              onClick={() => handleBoxClick(index)}
            >
              <View
                className={`w-full ${
                  openingThis && !exploding ? 'clay-box-shake' : openingThis ? 'clay-box-burst' : 'clay-box-float'
                }`}
                style={{ position: 'relative', animationDelay: `${index * 0.3}s` }}
              >
                {/* 盲盒图片（不裁切，保持原始比例，圆角，透明背景镂空） */}
                <View className="rounded-xl overflow-hidden">
                  <Image src={img} className="w-full h-auto" style={{ display: 'block' }} mode="widthFix" />
                </View>
                {/* 开盒金光粒子 */}
                {openingThis && exploding &&
                  sparkles.map((s) => (
                    <View
                      key={s.id}
                      className="clay-sparkle"
                      style={{
                        position: 'absolute',
                        left: s.left,
                        top: '20%',
                        width: `${s.size}px`,
                        height: `${s.size}px`,
                        borderRadius: s.round ? '50%' : '2px',
                        backgroundColor: s.color,
                        animationDelay: s.delay,
                        zIndex: 6,
                      }}
                    />
                  ))}

                {/* “惊喜即将出现”气泡 */}
                {openingThis && (
                  <View
                    className="clay-bubble bg-white rounded-full px-3 py-1"
                    style={{
                      position: 'absolute',
                      top: '-10%',
                      right: '-8%',
                      zIndex: 7,
                      boxShadow: '0 3px 8px rgba(180,100,40,0.25)',
                    }}
                  >
                    <Text className="text-xs font-bold text-amber-800">惊喜即将出现</Text>
                  </View>
                )}
              </View>
            </View>
          )
        })}
      </View>
      {/* 提示文字 */}
      <View className="flex flex-row justify-center items-center mt-2" style={{ gap: '4px' }}>
        <Gift size={12} color="#E8A33D" />
        <Text className="block text-xs text-amber-500 font-bold">点击盲盒，开启你的惊喜</Text>
      </View>
    </View>
  )

  // ===== 今日奖品区：白卡 + 胶囊标签 + 4列浅橙格位 =====
  const renderPrizePool = () => {
    // 不足 4 个奖品时用占位格补齐，保持 4 列布局与参考图一致
    const slots = [0, 1, 2, 3].map((i) => prizePool[i] || null)
    return (
      <View className="clay-card mx-4 mt-8 mb-4 px-3 pt-7 pb-3" style={{ position: 'relative', zIndex: 2 }}>
        {/* 奖品标签胶囊（压在卡片上边缘） */}
        <View
          style={{
            position: 'absolute',
            top: '-18px',
            left: 0,
            right: 0,
            display: 'flex',
            flexDirection: 'row',
            justifyContent: 'center',
            zIndex: 3,
          }}
        >
          <View
            className="clay-tag px-6 flex flex-row items-center"
            style={{ gap: '4px', paddingTop: '6px', paddingBottom: '6px' }}
          >
            <Sparkles size={14} color="#FFF3B0" />
            <Text className="block text-white text-sm font-black" style={{ letterSpacing: '2px', textShadow: '0 1px 2px rgba(160, 50, 5, 0.3)' }}>
              今日奖品
            </Text>
          </View>
        </View>

        <View className="grid grid-cols-4 gap-2">
          {slots.map((item, index) =>
            item ? (
              <View key={item.id} className="flex flex-col items-center">
                <View
                  className="w-full aspect-square rounded-2xl flex items-center justify-center overflow-hidden"
                  style={{
                    background: 'linear-gradient(160deg, #FFF6EE 0%, #FFE9DC 100%)',
                    border: '1.5px solid #FFD98E',
                  }}
                >
                  {item.image_url ? (
                    <Image src={item.image_url} className="w-full h-full" mode="aspectFill" />
                  ) : (
                    renderPoolIcon(item, index)
                  )}
                </View>
                <View className="h-8 flex items-center justify-center mt-1">
                  <Text className="block text-xs font-bold text-amber-900 text-center line-clamp-2">
                    {item.prize_type === 'coupon' ? '随机立减' : item.name}
                  </Text>
                </View>
              </View>
            ) : (
              <View key={`empty-${index}`} className="flex flex-col items-center">
                <View
                  className="w-full aspect-square rounded-2xl flex items-center justify-center"
                  style={{
                    background: 'linear-gradient(160deg, #FFF8F0 0%, #FFEDE0 100%)',
                    border: '1.5px dashed #FFD98E',
                  }}
                >
                  <Gift size={28} color="#E8B45A" />
                </View>
                <Text className="block text-xs font-bold text-amber-300 mt-1 text-center">敬请期待</Text>
              </View>
            )
          )}
        </View>
        <View className="flex flex-row justify-center mt-2">
          <Text className="block text-xs text-amber-500 font-bold">每日0点刷新库存</Text>
        </View>
      </View>
    )
  }

  // ===== 中奖结果页 =====
  const renderResult = () => {
    if (!drawResult) return null
    const win = drawResult.is_winner

    // 中奖：设计稿同款弹窗（90% 宽 / 600rpx 上限 / 透明背景 / 高度自适应）
    if (win) {
      const isCoupon = drawResult.prize_type === 'coupon'
      return (
        <View className="win-popup-overlay">
          {/* 彩带层 */}
          <View className="win-popup-confetti">
            {confetti.map((c) => (
              <View
                key={c.id}
                className="clay-confetti"
                style={{
                  position: 'absolute',
                  top: '-4%',
                  left: c.left,
                  width: `${c.size}px`,
                  height: `${c.size}px`,
                  backgroundColor: c.color,
                  borderRadius: c.round ? '50%' : '2px',
                  animationDelay: c.delay,
                }}
              />
            ))}
          </View>

          {/* 弹窗容器：90% 宽 / 600rpx 上限 / 居中 / 背景透明 */}
          <View className="win-popup-wrap">
            {!showQrView ? (
              <>
                {/* 标题组（透明背景上） */}
                <View className="win-popup-header">
                  <Text className="win-popup-title">恭喜中奖</Text>
                  <Text className="block win-popup-subtitle">膨胀团为你送上惊喜福利</Text>
                  <Text className="block win-popup-freemeal">— 抢免单 —</Text>
                </View>

                {/* 奶油卡片 */}
                <View className="win-popup-card">
                  {/* 奖品名胶囊卡片（右移叠到吉祥物左手位置） */}
                  <View
                    className="mt-4 mr-10 -mb-5 px-6 py-3 rounded-2xl self-end z-10"
                    style={{
                      position: 'relative',
                      background: '#FFF3CC',
                      boxShadow: '0 4px 10px rgba(200, 120, 30, 0.2), inset 0 2px 0 rgba(255,255,255,0.8)',
                    }}
                  >
                    <Text className="block text-xl font-black text-amber-800 text-center">{drawResult.prize_name}</Text>
                    <View
                      className="rounded-full px-2 py-1"
                      style={{
                        position: 'absolute',
                        top: '-12px',
                        right: '-14px',
                        background: 'linear-gradient(180deg, #FF6C8A 0%, #FF8F4D 100%)',
                        transform: 'rotate(8deg)',
                        boxShadow: '0 3px 6px rgba(247,78,22,0.35)',
                      }}
                    >
                      <Text className="font-bold text-white" style={{ fontSize: '10px' }}>
                        限量惊喜
                      </Text>
                    </View>
                  </View>

                  {/* 吉祥物破盒而出 */}
                  <Image src={MASCOT_POPUP_URL} mode="widthFix" className="win-popup-mascot" />

                  {/* 立即领取 → 跳转兑换二维码 */}
                  <Button
                    className="win-popup-cta border-none"
                    onClick={() => {
                      if (isCoupon) {
                        goRecords()
                      } else {
                        setShowQrView(true)
                      }
                    }}
                  >
                    <Text className="win-popup-cta-text">立即领取</Text>
                  </Button>

                  {/* 炫耀一下：openType=share 真实触发转发，回调按 win_share_flag 走 win 场景文案 */}
                  <Button className="win-popup-brag border-none" openType="share" onClick={() => Taro.setStorageSync('lottery_win_share_flag', 1)}>
                    <Share2 size={13} color="#B3541E" strokeWidth={2.5} />
                    <Text className="win-popup-brag-text">炫耀一下</Text>
                  </Button>
                  <Text className="win-popup-friends-tip">想发朋友圈？点右上角「···」就能分享</Text>
                </View>

                <Text className="block win-popup-back" onClick={goHome}>
                  返回首页
                </Text>
              </>
            ) : (
              /* 兑换二维码视图 */
              <View className="win-popup-card win-popup-qr">
                <Text className="win-popup-qr-title">扫码核销领奖品</Text>
                <Text className="block win-popup-qr-sub">到店出示二维码，商家扫一扫核销</Text>
                {renderPrizeExtra()}
                <View className="win-popup-qr-actions">
                  <Button className="win-popup-qr-btn border-none" onClick={goRecords}>
                    <Text className="win-popup-qr-btn-text">查看抽奖记录</Text>
                  </Button>
                  <Text className="block win-popup-qr-back" onClick={() => setShowQrView(false)}>
                    返回结果
                  </Text>
                </View>
              </View>
            )}
          </View>
        </View>
      )
    }

    // 未中奖：保留原有整页结果
    return (
      <View className="flex-1 flex flex-col" style={{ position: 'relative', zIndex: 2 }}>
        <View className="clay-card mx-5 px-6 pt-6 pb-8 flex flex-col items-center" style={{ position: 'relative' }}>
          <View
            className="w-20 h-20 rounded-full flex items-center justify-center mt-6"
            style={{ background: 'linear-gradient(135deg, #FFF6EE 0%, #FFE9DC 100%)' }}
          >
            <PartyPopper size={40} color="#E8A33D" />
          </View>
          <Text className="block text-lg font-black text-amber-800 mt-4 text-center">
            好运正在路上{'\n'}下次一定能中大奖
          </Text>
        </View>
        <View className="mx-6 mt-6 flex flex-col gap-3">
          <Button className="w-full h-12 border-none clay-btn" onClick={goHome}>
            <View className="flex flex-row items-center gap-2">
              <House size={18} color="#fff" />
              <Text className="text-base font-black text-white">返回首页</Text>
            </View>
          </Button>
        </View>
      </View>
    )
  }

  return (
    <View
      className="min-h-screen flex flex-col"
      style={{
        background: 'linear-gradient(180deg, #FDCF96 0%, #FED2A0 9%, #FECB9E 15%, #FEC69B 22%, #FFC49A 32%, #FFD6B4 52%, #FFF3E6 72%, #FFE9DC 100%)',
      }}
    >
      {renderTitleCard()}

      {/* 选盒 / 开盒阶段 */}
      {(stage === 'select' || stage === 'opening') && (
        <>
          {renderBoxes()}
          {stage === 'select' && (
            <View className="clay-card mx-4 mb-3 px-4 py-3 flex flex-row items-center gap-3">
              <View style={{ flex: 1 }}>
                <Text className="block text-sm font-black text-amber-900">分享提升霸王餐中奖概率</Text>
                <Text className="block text-xs text-amber-700 mt-1">分享一位好友，霸王餐权重 +0.5，最高可分享 10 位</Text>
              </View>
              {/* openType=share 直接拉起转发面板（useShareAppMessage 回调走 boost 助力场景文案） */}
              <Button className="border-none clay-btn h-10 px-5" openType="share" onClick={() => setSharePending(true)}>
                <Text className="text-sm font-black text-white">去分享</Text>
              </Button>
            </View>
          )}
          {stage === 'select' && renderPrizePool()}
          <View style={{ height: '120px' }} />
          <AppTabBar current="/pages/lottery/index" />
        </>
      )}

      {/* 结果阶段 */}
      {stage === 'result' && renderResult()}

      {/* 加载态 */}
      {stage === 'loading' && (
        <View className="flex-1 flex flex-col items-center justify-center" style={{ position: 'relative', zIndex: 2 }}>
          <TuantuanLoader size={120} text="团团正在摇奖池里扑腾…" />
        </View>
      )}

      {/* 分享引导弹层 */}
      {needShare && (
        <View
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(120, 70, 10, 0.5)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View className="clay-card px-8 py-8 mx-8 w-full max-w-sm flex flex-col items-center">
            <View className="bg-white rounded-full p-2" style={{ boxShadow: '0 6px 14px rgba(200, 100, 30, 0.25)' }}>
              <Image src={LOGO_URL} className="w-16 h-16 rounded-full" mode="aspectFill" />
            </View>
            <Text className="block text-xl font-black text-amber-900 mt-4">分享提升霸王餐中奖概率</Text>
            <Text className="block text-sm text-amber-700 mt-2 text-center">
              不分享也可以直接点击盲盒开奖{'\n'}分享给好友可提升霸王餐的中奖概率
            </Text>
            <View className="bg-amber-50 rounded-xl px-4 py-3 mt-3 w-full">
              <Text className="block text-xs text-amber-700 text-center">规则：分享一位好友，霸王餐权重 +0.5{'\n'}最高可分享 10 位（+5.0）</Text>
            </View>
            <View className="flex flex-col gap-3 w-full mt-6">
              {isMiniApp ? (
                <Button
                  openType="share"
                  className="w-full h-12 border-none clay-btn"
                  onClick={() => setSharePending(true)}
                >
                  <View className="flex flex-row items-center gap-2">
                    <Share2 size={18} color="#fff" />
                    <Text className="text-base font-black text-white">喊好友助力，立即开奖</Text>
                  </View>
                </Button>
              ) : (
                <Button className="w-full h-12 border-none clay-btn" onClick={handleH5Share}>
                  <View className="flex flex-row items-center gap-2">
                    <Share2 size={18} color="#fff" />
                    <Text className="text-base font-black text-white">分享给好友，立即开奖</Text>
                  </View>
                </Button>
              )}
              <Button
                className="w-full rounded-full bg-amber-50 h-12 border-none"
                onClick={() => setNeedShare(false)}
              >
                <Text className="text-base font-bold text-amber-700">暂不分享，直接开奖</Text>
              </Button>
            </View>
          </View>
        </View>
      )}
    </View>
  )
}
