import { useState, useEffect, useRef } from 'react'
import Taro, { useRouter } from '@tarojs/taro'
import { View, Text, ScrollView, Image } from '@tarojs/components'
import { Network } from '@/network'
import { preloadSubscribeTemplates, requestSubscribeByScene } from '@/utils/subscribe-message'
import { formatPrice } from '@/lib/utils'
import { Separator } from '@/components/ui/separator'
import { PopAlert } from '@/components/pop-alert'
import { Button } from '@/components/ui/button'
import { Clock, CircleCheck, Info, ChevronRight, Store, Phone, MapPin, RefreshCw, Wallet, Sparkles, Gift, Sprout, Users, Ticket } from 'lucide-react-taro'
import { orchardApi, type OrchardCoupon } from '@/lib/orchard-api'

interface Order {
  id: string
  order_no: string | null
  user_id: string
  nick_name: string | null
  package_id: string | null
  package_name: string
  /** 订单来源：direct=直接下单，team_coupon=组队摇券中奖 */
  source?: string
  source_label?: string
  coupon_record_id?: string | null
  /** 后端判定：是否不参与系统抽盲盒（组队摇券实物/指定商品折扣券） */
  blind_box_excluded?: boolean
  price: string
  original_price: string | null
  status: string
  verification_code: string | null
  verified_at: string | null
  shop_name: string | null
  quantity: number
  verified_count: number
  refunded_quantity?: number
  created_at: string
  pay_amount?: string | null
  original_amount?: string | null
  discount_amount?: string | null
  paid_at?: string | null
  pay_expire_at?: string | null
  merchant_id?: number | null
}

interface PackageInfo {
  id: string
  title: string
  cover_image: string | null
  shop_name: string | null
  shop_address: string | null
  shop_phone: string | null
  price: string
  original_price: string
  merchant_id?: string | number | null
}

interface CommunityConfig {
  community_enabled: boolean
  community_title: string
  community_subtitle: string
  community_button_text: string
  community_qrcode_url: string | null
}

interface PrepayInfo {
  prepay_id: string
  channel: string
  original_amount: number
  discount_amount: number
  pay_amount: number
  discount_name: string | null
  pay_expire_at: string | null
  /** 果园满减券抵扣（叠加在抽奖折扣之后） */
  orchard_discount_amount?: number | null
  orchard_discount_name?: string | null
  orchard_coupon_code?: string | null
  /** 组队优惠券抵扣（叠加在果园券之后） */
  discount_coupon_amount?: number | null
  discount_coupon_name?: string | null
  discount_coupon_code?: string | null
  /** 本单适用的组队优惠券清单：由后端随预下单一起返回，前端无需二次请求 */
  discount_coupons?: PrepayCouponOption[]
  /** 微信通道：小程序调起支付参数（后端二次签名） */
  wechat_pay?: {
    timeStamp: string
    nonceStr: string
    package: string
    signType: 'RSA'
    paySign: string
  }
}

/** 预下单返回的券选项（后端已按门店 + 门槛过滤） */
interface PrepayCouponOption {
  code: string
  title: string
  merchant_id: number
  amount?: number
  discount_rate: number
  discount_cap: number
  min_spend: number
  min_spend_gap: number
  usable: boolean
  expire_at: string | null
}

interface DiscountCoupon {
  id: string
  code: string
  user_id: string
  merchant_id: number
  package_id: string | null
  title: string
  discount_rate: string
  discount_cap: string
  min_spend: string
  status: string
  source: string
  group_id: string | null
  used_order_id: string | null
  locked_at: string | null
  used_at: string | null
  expire_at: string | null
  created_at: string
  merchant_name?: string | null
}

/** 券字段可能是字符串也可能是数字，统一安全转成数字（NaN 归零，避免券被两边过滤都漏掉） */
const toCouponNumber = (value: string | number | null | undefined): number => {
  if (value === null || value === undefined || value === '') return 0
  const num = typeof value === 'number' ? value : parseFloat(String(value))
  return Number.isFinite(num) ? num : 0
}

/** 页面展示用的券（兼容 /api/coupons 的完整券 与 prepay 下发的精简券选项） */
type CouponOption = {
  code: string
  title: string
  merchant_id: number
  amount?: string | number
  discount_rate: string | number
  discount_cap: string | number
  min_spend: string | number
  package_id?: string | null
  expire_at?: string | null
  status?: string
}

/** 给请求加超时：网络挂住时必须让 Promise 落地，否则 UI 会永远停在「加载中」 */
const withTimeout = <T,>(task: Promise<T>, ms: number, label: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}超时，请检查网络后重试`)), ms)
    task.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })

// navColor 必须与 bgGradient 的起始色完全一致，导航栏与状态横幅才能无缝融合
const STATUS_CONFIG: Record<string, { label: string; navColor: string; bgGradient: string }> = {
  created: {
    label: '待支付',
    navColor: '#FF4757',
    bgGradient: 'linear-gradient(180deg, #FF4757 0%, #FF6B7A 55%, #FF8A7A 100%)',
  },
  paid: {
    label: '待使用',
    navColor: '#FF4757',
    bgGradient: 'linear-gradient(180deg, #FF4757 0%, #FF4757 100%)',
  },
  used: {
    label: '已使用',
    navColor: '#FF4757',
    bgGradient: 'linear-gradient(180deg, #FF4757 0%, #F0384D 55%, #D92B44 100%)',
  },
  refunded: {
    label: '已退款',
    navColor: '#999999',
    bgGradient: 'linear-gradient(180deg, #999999 0%, #7F7F7F 100%)',
  },
  expired: {
    label: '已过期',
    navColor: '#999999',
    bgGradient: 'linear-gradient(180deg, #999999 0%, #7F7F7F 100%)',
  },
  closed: {
    label: '已关闭',
    navColor: '#999999',
    bgGradient: 'linear-gradient(180deg, #999999 0%, #7F7F7F 100%)',
  },
}

const toAmount = (v: string | number | null | undefined) => parseFloat(String(v || '0')) || 0

export default function OrderDetail() {
  const router = useRouter()
  const { id } = router.params
  const [order, setOrder] = useState<Order | null>(null)
  const [packageInfo, setPackageInfo] = useState<PackageInfo | null>(null)
  const [qrcode, setQrcode] = useState<string>('')
  /** 二维码加载失败态：真机偶发图片拉取失败时给出重试入口，避免白屏 */
  const [qrLoadFailed, setQrLoadFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshingQR, setRefreshingQR] = useState(false)
  const [prepayInfo, setPrepayInfo] = useState<PrepayInfo | null>(null)
  const [paying, setPaying] = useState(false)
  const [orchardCoupons, setOrchardCoupons] = useState<OrchardCoupon[]>([])
  const [selectedOrchardCoupon, setSelectedOrchardCoupon] = useState<string | null>(null)
  const orchardCouponRef = useRef<string | null>(null)
  const [discountCoupons, setDiscountCoupons] = useState<CouponOption[]>([])
  /** 属于本门店但未达门槛的券：不参与选择，仅用于给出准确提示 */
  const [blockedDiscountCoupons, setBlockedDiscountCoupons] = useState<CouponOption[]>([])
  const [discountCouponsLoading, setDiscountCouponsLoading] = useState(false)
  const [selectedDiscountCoupon, setSelectedDiscountCoupon] = useState<string | null>(null)
  const discountCouponRef = useRef<string | null>(null)
  /** 优惠券选择面板（页面内自绘，不依赖全局弹层宿主或原生 API，点击必定有响应） */
  const [discountSheetOpen, setDiscountSheetOpen] = useState(false)
  const [orchardSheetOpen, setOrchardSheetOpen] = useState(false)
  /** 最近一次预下单失败原因（静默预下单时也能透传给用户） */
  const prepayErrorRef = useRef<string>('')
  /** 券请求序号：并发时只认最后一次，避免旧请求把 loading 状态挂死 */
  const couponReqSeqRef = useRef(0)
  /** 自动补拉次数：有上限，避免网络异常时无限重试让界面一直「加载中」 */
  const couponRetryRef = useRef(0)
  /** 券清单是否已由预下单响应下发（下发过就不再单独请求 /api/coupons，规避小程序端该请求挂住） */
  const couponFromPrepayRef = useRef(false)
  const [couponLoadError, setCouponLoadError] = useState('')
  const [countdownText, setCountdownText] = useState('')
  const [showPaySuccess, setShowPaySuccess] = useState(false)
  const [communityConfig, setCommunityConfig] = useState<CommunityConfig | null>(null)
  const [communityLoading, setCommunityLoading] = useState(true)
  const [teamLotteryEnabled, setTeamLotteryEnabled] = useState(false)
  /** 团长奖名称（用于支付成功弹窗讲清组队玩法：团长专享奖） */
  const [leaderPrizeName, setLeaderPrizeName] = useState('')
  /** 团长加码奖概率（>0 时文案提示团长还能抽加码） */
  const [leaderBonusRate, setLeaderBonusRate] = useState(0)
  /** 当前订单的抽奖参与状态：null=未参与, normal=已普通领券, team=已组队 */
  const [orderLotteryStatus, setOrderLotteryStatus] = useState<'normal' | 'team' | null>(null)
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    preloadSubscribeTemplates()
    if (id) {
      loadOrder()
    }
    return () => {
      if (countdownRef.current) clearInterval(countdownRef.current)
    }
  }, [id])

  useEffect(() => {
    if (order?.package_id) {
      loadPackageInfo(order.package_id)
    }
  }, [order?.package_id])

  useEffect(() => {
    const merchantId = packageInfo?.merchant_id || order?.merchant_id
    if (merchantId) {
      loadCommunityConfig(Number(merchantId))
    } else {
      loadCommunityConfig()
    }
  }, [packageInfo?.merchant_id, order?.merchant_id])

  // 已支付后加载核销二维码
  useEffect(() => {
    if (order?.status === 'paid') {
      loadQRCode()
    }
  }, [order?.status])

  // 待支付：加载支付金额明细 + 启动倒计时 + 拉取果园可用券
  useEffect(() => {
    if (order?.status === 'created') {
      loadPrepay(true)
      startCountdown(order.pay_expire_at)
      loadOrchardCoupons()
    }
  }, [order?.status, order?.pay_expire_at])

  // 组队券可能在抽奖完成后异步到账：待支付期间用「预下单」轻量补拉（最多 5 次），
  // 统一走已跑通的 prepay 链路，不再依赖单独的 /api/coupons 请求
  useEffect(() => {
    if (order?.status !== 'created') return
    if (couponFromPrepayRef.current) return
    const timer = setInterval(() => {
      if (couponRetryRef.current >= 5) {
        clearInterval(timer)
        return
      }
      couponRetryRef.current += 1
      void loadPrepay(true)
    }, 8000)
    return () => clearInterval(timer)
  }, [order?.status, packageInfo?.merchant_id, order?.merchant_id])

  /** 果园满减券：按订单金额过滤门槛，仅取未使用的券 */
  const loadOrchardCoupons = async () => {
    try {
      const userId = Taro.getStorageSync('user_id')
      if (!userId || !order) return
      const amount = toAmount(order.original_amount) || toAmount(order.price) * (order.quantity || 1)
      const res = await orchardApi.availableCoupons(userId, amount)
      if (res.code === 200 && Array.isArray(res.data)) {
        setOrchardCoupons(res.data.filter((c) => c.status === 'unused'))
      }
    } catch (e) {
      console.warn('[OrderDetail] 果园券加载失败:', e)
    }
  }

  /** 组队优惠券：按门店过滤 + 门槛校验，只有本单真正能用的才计入「可用」 */
  const loadDiscountCoupons = async (
    force = false
  ): Promise<{ usable: CouponOption[]; blocked: CouponOption[] }> => {
    // 预下单已下发券清单：直接用，不再单独请求（小程序端该请求曾长期挂住导致一直「加载中」）
    // force=true 用于手动刷新/打开面板：预下单没给到券时强制走一次列表兜底，避免「有券却显示暂无」
    if (couponFromPrepayRef.current && !force) {
      setDiscountCouponsLoading(false)
      return { usable: discountCoupons, blocked: blockedDiscountCoupons }
    }
    const userId = Taro.getStorageSync('user_id')
    if (!userId || !order) return { usable: [], blocked: [] }
    const merchantId = Number(packageInfo?.merchant_id || order?.merchant_id || 0)
    if (!merchantId) return { usable: [], blocked: [] }
    const seq = ++couponReqSeqRef.current
    setDiscountCouponsLoading(true)
    try {
      // 6 秒超时兜底：宁可提示「加载失败，点击重试」，也不能一直转圈
      const res = await withTimeout(
        Network.request({ url: `/api/coupons/${userId}` }),
        6000,
        '优惠券列表'
      )
      console.log(
        '[OrderDetail] 优惠券列表 URL:',
        `/api/coupons/${userId}`,
        'Method: GET',
        'Response:',
        res.data
      )
      if (seq !== couponReqSeqRef.current) return { usable: [], blocked: [] }
      const data = (res.data?.data || res.data) as DiscountCoupon[]
      if (!Array.isArray(data)) {
        setCouponLoadError('优惠券数据格式异常')
        return { usable: [], blocked: [] }
      }
      const now = Date.now()
      // 门槛与后端一致：按订单原始金额判断（order.original_amount 优先，其次单价×数量）
      const orderAmount = toAmount(order.original_amount) || toAmount(order.price) * (order.quantity || 1)
      const orderPackageId = order.package_id || null
      const merchantCoupons = data.filter((c) => {
        const availableStatus = c.status === 'unused' || (c.status === 'locked' && c.used_order_id === order.id)
        const belongsToMerchant = Number(c.merchant_id) === merchantId
        const notExpired = !c.expire_at || new Date(c.expire_at).getTime() > now
        // 指定商品券只在本单对应商品上可用，避免兜底列表把不适用的券列出来
        const belongsToPackage = !c.package_id || (!!orderPackageId && c.package_id === orderPackageId)
        return availableStatus && belongsToMerchant && notExpired && belongsToPackage
      })
      // 用 toCouponNumber 兜底：字段若是异常格式也不会出现「两边都不命中」导致券凭空消失
      const usable = merchantCoupons.filter((c) => toCouponNumber(c.min_spend) <= orderAmount)
      const blocked = merchantCoupons.filter((c) => toCouponNumber(c.min_spend) > orderAmount)
      setDiscountCoupons(usable)
      setBlockedDiscountCoupons(blocked)
      setCouponLoadError('')
      couponRetryRef.current = 0
      return { usable, blocked }
    } catch (e) {
      console.warn('[OrderDetail] 优惠券加载失败:', e)
      if (seq === couponReqSeqRef.current) setCouponLoadError('加载失败，点击重试')
      return { usable: [], blocked: [] }
    } finally {
      if (seq === couponReqSeqRef.current) setDiscountCouponsLoading(false)
    }
  }

  /** 本单原始金额（与后端门槛判断口径一致） */
  const orderOriginalAmount = () =>
    (order ? toAmount(order.original_amount) || toAmount(order.price) * (order.quantity || 1) : 0)

  /** 券门槛文案 */
  const formatDiscountCouponLabel = (c: CouponOption) => {
    const min = toCouponNumber(c.min_spend)
    return min > 0 ? `满${min}元可用` : '无门槛'
  }

  /** 粗略估算抵扣金额，用于把更划算的券排前面 */
  const estimateDiscountAmount = (c: CouponOption) => {
    const amount = orderOriginalAmount()
    // 现金券按面额立减：现金券的 discount_rate 默认 10，若按折扣率算会被误估成整单抵扣
    const cashAmount = toCouponNumber(c.amount)
    if (cashAmount > 0) return Math.min(cashAmount, Math.max(amount - 0.01, 0))
    const rate = toCouponNumber(c.discount_rate)
    const cap = toCouponNumber(c.discount_cap)
    let discount = rate > 0 && rate < 10 ? (amount * (10 - rate)) / 10 : 0
    if (cap > 0 && discount > cap) discount = cap
    return Math.min(discount, amount)
  }

  /** 应用组队优惠券（null 表示不使用），重新预下单刷新金额 */
  const applyDiscountCoupon = async (code: string | null) => {
    if (code === (selectedDiscountCoupon || null)) return
    discountCouponRef.current = code
    setSelectedDiscountCoupon(code)
    prepayErrorRef.current = ''
    const data = await loadPrepay(true)
    if (!data && code) {
      Taro.showToast({ title: prepayErrorRef.current || '该优惠券暂不可用', icon: 'none' })
      discountCouponRef.current = null
      setSelectedDiscountCoupon(null)
      void loadPrepay(true)
    }
  }

  /** 抵扣更多的券排前面 */
  const sortedDiscountCoupons = [...discountCoupons].sort(
    (a, b) => estimateDiscountAmount(b) - estimateDiscountAmount(a)
  )

  /** 打开组队优惠券选择面板（页面内自绘，点击必定有响应） */
  const handlePickDiscountCoupon = () => {
    console.log(
      '[OrderDetail] 打开组队优惠券面板, 可用:',
      discountCoupons.length,
      '未达门槛:',
      blockedDiscountCoupons.length
    )
    setDiscountSheetOpen(true)
    // 点开就是一次新的加载机会：先显示加载态，再拉一次真实券清单
    setDiscountCouponsLoading(discountCoupons.length === 0)
    void refreshCouponOptions()
  }

  /** 应用果园券（null 表示不使用）：重新预下单（后端换锁），金额明细实时刷新 */
  const applyOrchardCoupon = async (code: string | null) => {
    if (code === (selectedOrchardCoupon || null)) return
    orchardCouponRef.current = code
    setSelectedOrchardCoupon(code)
    const data = await loadPrepay(true, code)
    if (!data && code) {
      Taro.showToast({ title: '该券暂不可用', icon: 'none' })
      orchardCouponRef.current = null
      setSelectedOrchardCoupon(null)
      void loadPrepay(true, null)
    }
  }

  /** 打开果园券选择面板 */
  const handlePickOrchardCoupon = () => {
    console.log('[OrderDetail] 打开果园券面板, 可用:', orchardCoupons.length)
    setOrchardSheetOpen(true)
  }

  const loadOrder = async () => {
    try {
      console.log('[OrderDetail] 请求订单详情, id:', id)
      const res = await Network.request({ url: `/api/orders/${id}` })
      console.log('[OrderDetail] 订单详情响应:', res.data)
      const data = res.data?.data || res.data
      if (data) {
        setOrder(data)
      }
    } catch (err) {
      console.error('[OrderDetail] 加载订单失败:', err)
    } finally {
      setLoading(false)
    }
  }

  const loadTeamLotteryStatus = async () => {
    try {
      const merchantId = packageInfo?.merchant_id || order?.merchant_id
      if (!merchantId) return
      const res = await Network.request({
        url: `/api/team-lottery/merchants/${merchantId}/status`,
        method: 'GET',
      })
      const body = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
      const status = (body?.data || {}) as {
        enabled?: boolean
        leader_prize?: { name?: string } | null
        leader_bonus_rate?: number
      }
      setTeamLotteryEnabled(!!status.enabled)
      setLeaderPrizeName(String(status.leader_prize?.name || '').trim())
      setLeaderBonusRate(Number(status.leader_bonus_rate || 0))
    } catch (err) {
      console.warn('[OrderDetail] 加载组队领券状态失败:', err)
    }
  }

  useEffect(() => {
    const merchantId = packageInfo?.merchant_id || order?.merchant_id
    if (merchantId && (order?.status === 'paid' || order?.status === 'used')) {
      loadTeamLotteryStatus()
    }
  }, [packageInfo?.merchant_id, order?.merchant_id, order?.status])

  /** 加载订单抽奖参与状态（普通/组队互斥前置检查） */
  const loadOrderLotteryStatus = async () => {
    if (!id) return
    try {
      const res = await Network.request({ url: `/api/lottery/order-status/${id}`, method: 'GET' })
      const body = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
      const type = body?.data?.type || null
      setOrderLotteryStatus(type === 'normal' || type === 'team' ? type : null)
    } catch (err) {
      console.warn('[OrderDetail] 加载订单抽奖状态失败:', err)
    }
  }

  useEffect(() => {
    if (order?.status === 'paid' || order?.status === 'used') {
      loadOrderLotteryStatus()
    }
  }, [order?.status, id])

  /** 打开组队领券：已参与普通领券的订单不允许再组队 */
  const openTeamLottery = () => {
    setShowPaySuccess(false)
    const merchantId = packageInfo?.merchant_id || order?.merchant_id
    const packageId = order?.package_id
    if (orderLotteryStatus === 'normal') {
      PopAlert.show({
        title: '这单已经抽过啦',
        content: '同一订单只能选一种参与方式，这单已经参加过普通下单领券咯',
        type: 'info',
      })
      return
    }
    Taro.navigateTo({ url: `/pages/team-lottery/index?merchant_id=${merchantId}&package_id=${packageId}&order_id=${order?.id || id || ''}` })
  }

  /** 组队摇券来源的订单不参与系统抽盲盒（实物中奖单 / 指定商品折扣券下单），以后端判定为准 */
  const excludedFromBlindBox =
    order?.blind_box_excluded === true || order?.source === 'team_coupon'

  /** 打开盲盒抽奖：组队摇券订单直接拦截提示 */
  const openBlindBox = () => {
    if (excludedFromBlindBox) {
      PopAlert.show({
        title: '本单不参与抽盲盒',
        content: '组队摇券中奖的实物商品、指定商品折扣券订单不参与系统抽盲盒活动',
        type: 'info',
      })
      return
    }
    Taro.navigateTo({ url: `/pages/lottery/index?orderId=${id}` })
  }

  /** 打开普通领券：已参与组队领券的订单不允许再普通领券 */
  const openNormalLottery = () => {
    setShowPaySuccess(false)
    if (orderLotteryStatus === 'team') {
      PopAlert.show({
        title: '这单已经抽过啦',
        content: '同一订单只能选一种参与方式，这单已经参加过组队领券咯',
        type: 'info',
      })
      return
    }
    openBlindBox()
  }

  const loadCommunityConfig = async (merchantId?: number) => {
    try {
      let cfg: any = null
      if (merchantId) {
        try {
          const merchantRes = await Network.request({
            url: `/api/merchants/${merchantId}/community-marketing`,
            method: 'GET',
          })
          const merchantBody = typeof merchantRes.data === 'string' ? JSON.parse(merchantRes.data) : merchantRes.data
          const merchantCfg = merchantBody?.data
          // 门店关闭或未配置时，自动回退到系统账号配置
          if (merchantCfg && merchantCfg.enabled) {
            cfg = merchantCfg
          }
        } catch (err) {
          console.warn('[OrderDetail] 加载门店社群营销配置失败:', err)
        }
      }
      if (!cfg) {
        const res = await Network.request({ url: '/api/customer-service/config', method: 'GET' })
        const body = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
        cfg = body?.data
      }
      if (cfg) {
        // 门店配置字段为 enabled/title/subtitle/button_text/qrcode_url，系统配置字段为 community_ 前缀
        const isMerchantConfig = merchantId && cfg.enabled !== undefined && cfg.community_enabled === undefined
        setCommunityConfig({
          community_enabled: isMerchantConfig ? !!cfg.enabled : !!cfg.community_enabled,
          community_title: (isMerchantConfig ? cfg.title : cfg.community_title) || '加店长领券享88折',
          community_subtitle: (isMerchantConfig ? cfg.subtitle : cfg.community_subtitle) || '进群抽免单，天天享9折',
          community_button_text: (isMerchantConfig ? cfg.button_text : cfg.community_button_text) || '长按识别二维码加店长',
          community_qrcode_url: (isMerchantConfig ? cfg.qrcode_url : cfg.community_qrcode_url) || null,
        })
      }
    } catch (err) {
      console.warn('[OrderDetail] 加载社群营销配置失败:', err)
    } finally {
      setCommunityLoading(false)
    }
  }

  const handlePreviewCommunityQR = () => {
    const url = communityConfig?.community_qrcode_url
    if (!url) return
    Taro.previewImage({ urls: [url], current: url })
  }

  const handleImageError = (source: string) => (e: any) => {
    console.warn('[OrderDetail] 图片加载失败:', source, e?.detail?.errMsg || e)
  }

  const loadPackageInfo = async (packageId: string) => {
    try {
      console.log('[OrderDetail] 请求套餐详情, package_id:', packageId)
      const res = await Network.request({ url: `/api/packages/${packageId}` })
      console.log('[OrderDetail] 套餐详情响应:', res.data)
      const data = res.data?.data || res.data
      if (data) {
        setPackageInfo(data)
      }
    } catch (err) {
      console.error('[OrderDetail] 加载套餐详情失败:', err)
    }
  }

  const loadQRCode = async () => {
    try {
      console.log('[OrderDetail] 请求二维码, id:', id)
      const res = await Network.request({ url: `/api/orders/${id}/qrcode` })
      console.log('[OrderDetail] 二维码响应:', res.data)
      const data = res.data?.data || res.data
      if (data?.qrcode) {
        setQrcode(data.qrcode)
        setQrLoadFailed(false)
      } else {
        setQrLoadFailed(true)
      }
    } catch (err) {
      console.error('[OrderDetail] 加载二维码失败:', err)
      setQrLoadFailed(true)
    }
  }

  /** 未绑定微信时：引导微信授权绑定，成功后返回 true（调用方应重试支付） */
  const promptBindWechat = async (): Promise<boolean> => {
    const env = Taro.getEnv()
  const isMiniApp = env === Taro.ENV_TYPE.WEAPP || env === Taro.ENV_TYPE.TT
    if (!isMiniApp) {
      Taro.showToast({ title: '请在微信小程序中打开完成绑定', icon: 'none' })
      return false
    }
    const ok = await PopAlert.confirmAsync({
      title: '还没绑定微信哦',
      content: '当前账号没绑微信，暂时发不起微信支付。要现在绑定当前微信号吗？',
      confirmText: '立即绑定',
      cancelText: '先不绑',
    })
    if (!ok) return false
    try {
      const loginRes = await Taro.login()
      if (!loginRes.code) throw new Error('未获取到微信授权码')
      const userId = Taro.getStorageSync('user_id')
      const res = await Network.request({
        url: '/api/users/bind-wechat',
        method: 'POST',
        data: { user_id: userId, code: loginRes.code }
      })
      console.log('[订单详情] 绑定微信响应:', JSON.stringify(res.data))
      const body = res.data as { code?: number; msg?: string; message?: string }
      if (res.statusCode >= 400 || (body?.code !== undefined && body.code !== 200)) {
        throw new Error(body?.msg || body?.message || '绑定失败')
      }
      Taro.showToast({ title: '绑定成功', icon: 'none' })
      return true
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '绑定失败，请重试', icon: 'none' })
      return false
    }
  }

  /** 用预下单下发的券清单刷新券状态（后端已按门店 + 门槛过滤，前端无需再算一遍） */
  const applyPrepayCoupons = (options?: PrepayCouponOption[]) => {
    if (!Array.isArray(options)) return
    if (options.length === 0) {
      // 预下单没有下发券（后端查券失败或该门店暂无券）：不覆盖已有列表，
      // 也不锁定「只用预下单」模式，保留 /api/coupons 兜底能力
      console.log('[OrderDetail] 预下单未返回券清单，保留本地券列表')
      setDiscountCouponsLoading(false)
      return
    }
    couponFromPrepayRef.current = true
    // 让在途的 /api/coupons 请求结果失效，避免旧响应把新数据覆盖
    couponReqSeqRef.current += 1
    const usable = options.filter((o) => o.usable)
    const blocked = options.filter((o) => !o.usable)
    setDiscountCoupons(usable)
    setBlockedDiscountCoupons(blocked)
    setDiscountCouponsLoading(false)
    setCouponLoadError('')
    couponRetryRef.current = 0
    console.log(
      '[OrderDetail] 预下单下发券清单: 可用',
      usable.length,
      '张 / 未达门槛',
      blocked.length,
      '张'
    )
  }

  /** 刷新券清单：优先用预下单（顺带刷新券状态），否则单独拉一次 */
  const refreshCouponOptions = async () => {
    couponRetryRef.current = 0
    const data = await loadPrepay(true)
    const prepayCoupons = data?.discount_coupons
    if (!Array.isArray(prepayCoupons) || prepayCoupons.length === 0) {
      // 预下单没给出券清单时强制兜底拉一次，保证「有券」的场景不会显示成暂无可用
      await loadDiscountCoupons(true)
    }
  }

  /** 预下单错误归一化：把微信侧的 openid/商户号类报错翻译成用户能自救的提示 */
  const buildPrepayError = (raw?: string): string => {
    const msg = String(raw || '').trim()
    if (!msg) return '获取支付信息失败，请稍后重试'
    if (/openid|appid|不匹配|签名|mchid|商户号|sub_mch/i.test(msg)) {
      return `${msg}\n\n该账号的微信支付信息异常，请退出登录后重新用「微信一键登录」再试`
    }
    return msg
  }

  /** 预下单：后端金额引擎计算实付（含抽奖券 + 果园券抵扣），前端只负责展示 */
  const loadPrepay = async (silent = false, orchardCouponCode?: string | null): Promise<PrepayInfo | null> => {
    try {
      const userId = Taro.getStorageSync('user_id')
      if (!userId) {
        // 登录态丢失时必须给反馈，否则支付按钮看起来像「点了没反应」
        prepayErrorRef.current = '登录状态已失效，请重新登录后再支付'
        if (!silent) {
          Taro.showToast({ title: '登录已失效，请重新登录', icon: 'none' })
        }
        return null
      }
      const couponCode = orchardCouponCode === undefined ? orchardCouponRef.current : orchardCouponCode
      const discountCode = discountCouponRef.current
      console.log('[OrderDetail] 请求预下单, order_id:', id, '果园券:', couponCode, '优惠券:', discountCode)
      const res = await withTimeout(
        Network.request({
          url: '/api/payment/prepay',
          method: 'POST',
          data: { order_id: id, user_id: userId, orchard_coupon_code: couponCode || undefined, discount_coupon_code: discountCode || undefined },
        }),
        12000,
        '获取支付信息'
      )
      console.log('[OrderDetail] 预下单响应:', res.data)
      const data = res.data?.data || res.data
      if (data?.prepay_id) {
        setPrepayInfo(data)
        // 预下单随附的券清单：直接用，前端不再单独请求券列表
        // 注意：这里绝不能"先清空再等预下单"，因为 packageInfo 异步到货会触发重渲染，
        // 一旦在预下单之后清空，界面上就会出现「有券却显示暂无可用」。
        if (Array.isArray(data.discount_coupons)) {
          applyPrepayCoupons(data.discount_coupons)
        } else if (!couponFromPrepayRef.current) {
          // 兼容旧版后端（响应里没有券清单）：退回单独请求一次
          void loadDiscountCoupons()
        }
        // 恢复此前会话中已锁定的果园券选中态
        if (orchardCouponCode === undefined && data.orchard_coupon_code && !orchardCouponRef.current) {
          orchardCouponRef.current = data.orchard_coupon_code
          setSelectedOrchardCoupon(data.orchard_coupon_code)
        }
        if (data.discount_coupon_code && !discountCouponRef.current) {
          discountCouponRef.current = data.discount_coupon_code
          setSelectedDiscountCoupon(data.discount_coupon_code)
        }
        return data as PrepayInfo
      }
      // prepay 失败（如支付通道未配置/券未达门槛）：透传后端真实错误，避免静默无反应；自动预取时静默
      const errMsg = (res.data as { message?: string })?.message
      prepayErrorRef.current = buildPrepayError(errMsg)
      // 预下单失败时兜底：单独拉一次券列表，至少让用户看到手里的券
      if (!couponFromPrepayRef.current) void loadDiscountCoupons()
      if (!silent) {
        if (errMsg && String(errMsg).includes('未绑定微信')) {
          const bound = await promptBindWechat()
          if (bound) return loadPrepay()
          return null
        }
        Taro.showToast({ title: errMsg ? String(errMsg).slice(0, 30) : '获取支付信息失败', icon: 'none' })
      }
    } catch (err: any) {
      console.error('[OrderDetail] 预下单失败:', err)
      const errMsg = err?.data?.message || err?.message
      prepayErrorRef.current = buildPrepayError(errMsg)
      if (errMsg && String(errMsg).includes('未绑定微信')) {
        const bound = await promptBindWechat()
        if (bound) return loadPrepay()
        return null
      }
      if (!silent) Taro.showToast({ title: errMsg || '获取支付信息失败', icon: 'none' })
    }
    return null
  }

  const startCountdown = (expireAt?: string | null) => {
    if (countdownRef.current) clearInterval(countdownRef.current)
    if (!expireAt) {
      setCountdownText('')
      return
    }
    const tick = () => {
      const remain = new Date(expireAt).getTime() - Date.now()
      if (remain <= 0) {
        setCountdownText('已超时')
        if (countdownRef.current) clearInterval(countdownRef.current)
        // 超时后刷新订单（后端懒关单会置为 closed）
        loadOrder()
        return
      }
      const mm = Math.floor(remain / 60000)
      const ss = Math.floor((remain % 60000) / 1000)
      setCountdownText(`${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`)
    }
    tick()
    countdownRef.current = setInterval(tick, 1000)
  }

  /** 轮询等待微信支付回调落库（订单 → paid），最长约 8 秒 */
  const waitOrderPaid = async (): Promise<boolean> => {
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      try {
        const res = await Network.request({ url: `/api/orders/${id}` })
        const data = res.data?.data || res.data
        if (data?.status === 'paid' || data?.status === 'used') return true
      } catch (e) {
        console.warn('[OrderDetail] 轮询订单状态失败:', e)
      }
    }
    return false
  }

  /** 立即支付：微信通道（小程序真实支付）/ Mock 通道（H5、开发态） */
  const handlePay = async () => {
    if (paying) return
    // 支付点击瞬间同步请求订阅授权（订单付款/核销/退款结果通知），不阻断支付流程
    requestSubscribeByScene('order')
    setPaying(true)
    try {
      let prepay = prepayInfo
      if (!prepay?.prepay_id) {
        prepay = await loadPrepay(true)
      }
      if (!prepay?.prepay_id) {
        setPaying(false)
        // 预下单没拿到 prepay_id 时绝不能静默返回，否则用户只看到「点了没反应」
        PopAlert.show({
          title: '无法发起支付',
          content: prepayErrorRef.current || '未能获取支付信息，请检查网络后重试',
          confirmText: '知道啦',
          type: 'error',
        })
        // 顺手刷新订单：若已超时关闭，界面会立刻变成「已关闭」状态
        void loadOrder()
        return
      }

      // ===== 微信通道：小程序端调起真实微信支付，订单状态以微信回调为准 =====
      if (prepay.channel === 'wechat' && prepay.wechat_pay && Taro.getEnv() === Taro.ENV_TYPE.WEAPP) {
        console.log('[OrderDetail] 调起微信支付, prepay_id:', prepay.prepay_id)
        try {
          await Taro.requestPayment({
            timeStamp: prepay.wechat_pay.timeStamp,
            nonceStr: prepay.wechat_pay.nonceStr,
            package: prepay.wechat_pay.package,
            signType: prepay.wechat_pay.signType,
            paySign: prepay.wechat_pay.paySign,
          })
        } catch (payErr: any) {
          console.warn('[OrderDetail] 微信支付未完成:', payErr?.errMsg)
          Taro.showToast({
            title: payErr?.errMsg?.includes('cancel') ? '已取消支付' : '支付未完成，请重试',
            icon: 'none',
          })
          return
        }
        // 用户支付成功：等待微信异步回调落库（状态以回调为准，前端不直接改状态）
        const paid = await waitOrderPaid()
        if (countdownRef.current) clearInterval(countdownRef.current)
        setPrepayInfo(null)
        await loadOrder()
        if (paid) {
          setShowPaySuccess(true)
        } else {
          Taro.showToast({ title: '支付确认中，请稍后刷新查看', icon: 'none' })
        }
        return
      }

      // ===== Mock 通道（H5 / 开发态）：模拟微信异步回调 =====
      console.log('[OrderDetail] 发起 Mock 支付回调, prepay_id:', prepay.prepay_id)
      const res = await Network.request({
        url: '/api/payment/mock-notify',
        method: 'POST',
        data: { prepay_id: prepay.prepay_id, result: 'success' },
      })
      console.log('[OrderDetail] 支付回调响应:', res.data)
      const data = res.data?.data || res.data
      if (data?.status === 'paid') {
        if (countdownRef.current) clearInterval(countdownRef.current)
        setPrepayInfo(null)
        await loadOrder()
        setShowPaySuccess(true)
      } else {
        const errMsg = (res.data as { message?: string })?.message
        Taro.showToast({ title: errMsg ? String(errMsg).slice(0, 30) : '支付未完成，请重试', icon: 'none' })
      }
    } catch (err: any) {
      console.error('[OrderDetail] 支付失败:', err)
      const errMsg = err?.data?.message || err?.message
      if (errMsg && String(errMsg).includes('未绑定微信')) {
        const bound = await promptBindWechat()
        if (bound) return handlePay()
        return
      }
      Taro.showToast({ title: errMsg || '支付失败，请重试', icon: 'none' })
    } finally {
      setPaying(false)
    }
  }

  /** 申请退款（跳转退款申请页：选择份数/原因/金额明细） */
  const handleRefund = () => {
    Taro.navigateTo({ url: `/pages/refund-apply/index?id=${id}` })
  }


  const handleRefreshQR = async () => {
    setRefreshingQR(true)
    await loadQRCode()
    setRefreshingQR(false)
  }

  const handleGoPackage = () => {
    if (order?.package_id) {
      Taro.navigateTo({ url: `/pages/package-detail/index?id=${order.package_id}` })
    }
  }

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }

  const formatDateShort = (dateStr: string) => {
    const d = new Date(dateStr)
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`
  }

  const formatCode = (code: string) => {
    if (code.length === 12) {
      return `${code.slice(0, 4)} ${code.slice(4, 8)} ${code.slice(8)}`
    }
    return code
  }

  // 导航栏跟随订单状态取色，与状态横幅顶部同色，避免上下两块颜色断层
  useEffect(() => {
    const st = order?.status
    if (!st) return
    const cfg = STATUS_CONFIG[st] || STATUS_CONFIG.paid
    try {
      Taro.setNavigationBarColor({
        frontColor: '#ffffff',
        backgroundColor: cfg.navColor,
      }).catch((err) => {
        console.warn('[OrderDetail] setNavigationBarColor failed', err)
      })
    } catch (err) {
      console.warn('[OrderDetail] setNavigationBarColor error', err)
    }
  }, [order?.status])

  if (loading) {
    return (
      <View className="flex items-center justify-center h-screen bg-gray-100">
        <Text className="block text-gray-400 text-sm">加载中...</Text>
      </View>
    )
  }

  if (!order) {
    return (
      <View className="flex items-center justify-center h-screen bg-gray-100">
        <Text className="block text-gray-400 text-sm">订单不存在</Text>
      </View>
    )
  }

  const statusCfg = STATUS_CONFIG[order.status] || STATUS_CONFIG.paid
  const isCreated = order.status === 'created'
  const isPaid = order.status === 'paid'
  const verifiedCount = order.verified_count || 0
  const totalQty = order.quantity || 1
  // 可退条件：已支付且仍有未核销、未退款份数（已核销/已退款的份数均不可再退）
  const refundedQty = order.refunded_quantity || 0
  const refundableQty = Math.max(totalQty - verifiedCount - refundedQty, 0)
  const canRefund = isPaid && refundableQty > 0

  // 金额明细：优先用 prepay 返回（含券抵扣），否则用订单字段兜底
  const originalAmount = prepayInfo
    ? prepayInfo.original_amount
    : toAmount(order.original_amount) || toAmount(order.price) * (order.quantity || 1)
  const discountAmount = prepayInfo ? prepayInfo.discount_amount : toAmount(order.discount_amount)
  const orchardDiscountAmount = prepayInfo?.orchard_discount_amount || 0
  const payAmount = prepayInfo
    ? prepayInfo.pay_amount
    : Math.max(originalAmount - discountAmount, 0.01)

  /** 组队玩法说明：团长专享团长奖（可按概率升到加码奖），队员进队队友也可领券 */
  const teamLotteryBenefit = leaderPrizeName
    ? `当团长专享「${leaderPrizeName}」${leaderBonusRate > 0 ? '，还可能升加码奖' : ''}；队友进队队友也可领券`
    : `当团长专享专属团长奖${leaderBonusRate > 0 ? '，还可能升加码奖' : ''}；队友进队队友也可领券`

  return (
    <View className="flex flex-col h-screen bg-gray-100">
      {/* 状态横幅 */}
      <View style={{ background: statusCfg.bgGradient }} className="px-5 pt-4 pb-6">
        <View className="flex flex-col items-center mt-2">
          <View className="flex flex-row items-center gap-2 mb-1">
            {order.status === 'used' ? (
              <CircleCheck size={28} color="#FFFFFF" />
            ) : (
              <Clock size={28} color="#FFFFFF" />
            )}
            <Text className="block text-2xl font-bold text-white">{statusCfg.label}</Text>
          </View>
          {isCreated && (
            <Text className="block text-xs text-white opacity-80 mt-1">
              {countdownText && countdownText !== '已超时'
                ? `请在 ${countdownText} 内完成支付，超时订单将自动关闭`
                : '订单已超时，请重新下单'}
            </Text>
          )}
          {isPaid && (
            <Text className="block text-xs text-white opacity-80 mt-1">
              {order.quantity > 1
                ? '共' + order.quantity + '份，已核销' + (order.verified_count || 0) + '份' + ((order.refunded_quantity || 0) > 0 ? '，已退款' + order.refunded_quantity + '份' : '') + '，剩余' + (order.quantity - (order.verified_count || 0) - (order.refunded_quantity || 0)) + '份'
                : '请在有效期内到店使用'}
            </Text>
          )}
          {order.status === 'used' && order.verified_at && (
            <Text className="block text-xs text-white opacity-80 mt-1">
              {formatDate(order.verified_at)} 已核销
            </Text>
          )}
          {order.status === 'refunded' && (
            <Text className="block text-xs text-white opacity-80 mt-1">
              退款已原路返回
            </Text>
          )}
        </View>
      </View>

      <ScrollView scrollY className="flex-1 -mt-3">
        {/* 待支付：支付金额卡片 */}
        {isCreated && (
          <View className="mx-4 rounded-2xl bg-white overflow-hidden">
            <View className="flex flex-row items-center gap-2 px-4 pt-4 pb-1">
              <Wallet size={16} color="#FF4757" />
              <Text className="block text-sm font-semibold text-gray-900">支付金额</Text>
            </View>
            <View className="px-4 py-3">
              <View className="flex flex-row justify-between items-center py-2">
                <Text className="block text-sm text-gray-400">订单金额</Text>
                <Text className="block text-sm text-gray-800">¥{originalAmount.toFixed(2)}</Text>
              </View>
              {discountAmount > 0 && (
                <>
                  <Separator />
                  <View className="flex flex-row justify-between items-center py-2">
                    <Text className="block text-sm text-gray-400">
                      {prepayInfo?.discount_name || '下单领券优惠抵扣'}
                    </Text>
                    <Text className="block text-sm font-semibold text-[#52C41A]">
                      -¥{discountAmount.toFixed(2)}
                    </Text>
                  </View>
                </>
              )}
              {/* 果园满减券：种树收获的券可在本单直接抵扣 */}
              {orchardCoupons.length > 0 && (
                <>
                  <Separator />
                  <View className="flex flex-row justify-between items-center py-2" onClick={handlePickOrchardCoupon}>
                    <View className="flex flex-row items-center gap-1">
                      <Sprout size={14} color="#16A34A" />
                      <Text className="block text-sm text-gray-400">果园满减券</Text>
                    </View>
                    <View className="flex flex-row items-center gap-1">
                      {selectedOrchardCoupon ? (
                        <Text className="block text-sm font-semibold text-[#16A34A]">
                          {(() => {
                            const c = orchardCoupons.find((x) => x.code === selectedOrchardCoupon)
                            return c ? `满${c.threshold}减${c.amount}元` : '已选 1 张'
                          })()}
                        </Text>
                      ) : (
                        <Text className="block text-sm text-[#FF4757]">{orchardCoupons.length} 张可用</Text>
                      )}
                      <ChevronRight size={14} color="#9CA3AF" />
                    </View>
                  </View>
                </>
              )}
              {orchardDiscountAmount > 0 && (
                <>
                  <Separator />
                  <View className="flex flex-row justify-between items-center py-2">
                    <Text className="block text-sm text-gray-400">
                      {prepayInfo?.orchard_discount_name || '果园满减券抵扣'}
                    </Text>
                    <Text className="block text-sm font-semibold text-[#16A34A]">
                      -¥{orchardDiscountAmount.toFixed(2)}
                    </Text>
                  </View>
                </>
              )}
              {/* 组队优惠券：抽奖获得的优惠券可在本单直接抵扣（常显入口，避免异步到账时点击无反馈） */}
              <Separator />
              <View className="flex flex-row justify-between items-center py-2" onClick={handlePickDiscountCoupon}>
                <View className="flex flex-row items-center gap-1">
                  <Ticket size={14} color="#FF4757" />
                  <Text className="block text-sm text-gray-400">优惠券</Text>
                </View>
                <View className="flex flex-row items-center gap-1">
                  {selectedDiscountCoupon ? (
                    <Text className="block text-sm font-semibold text-[#FF4757]">
                      {(() => {
                        const c = discountCoupons.find((x) => x.code === selectedDiscountCoupon)
                        const cash = c ? toCouponNumber(c.amount) : 0
                        if (cash > 0) return `¥${cash}`
                        const rate = c ? toCouponNumber(c.discount_rate) : 0
                        return rate > 0 && rate < 10 ? `${rate}折` : '已选 1 张'
                      })()}
                    </Text>
                  ) : discountCoupons.length > 0 ? (
                    <Text className="block text-sm text-[#FF4757]">
                      {discountCoupons.length} 张可用
                      {blockedDiscountCoupons.length > 0
                        ? ` · ${blockedDiscountCoupons.length} 张未达门槛`
                        : ''}
                    </Text>
                  ) : blockedDiscountCoupons.length > 0 ? (
                    <Text className="block text-sm text-amber-500">
                      {`${blockedDiscountCoupons.length} 张未达门槛`}
                    </Text>
                  ) : couponLoadError ? (
                    <Text className="block text-sm text-[#FF4757]">{couponLoadError}</Text>
                  ) : (
                    <Text className="block text-sm text-gray-400">
                      {discountCouponsLoading ? '加载中…' : '暂无可用'}
                    </Text>
                  )}
                  <ChevronRight size={14} color="#9CA3AF" />
                </View>
              </View>
              <Separator />
              <View className="flex flex-row justify-between items-center py-2">
                <Text className="block text-sm text-gray-400">实付金额</Text>
                <Text className="block text-xl font-bold text-[#FF4757]">¥{payAmount.toFixed(2)}</Text>
              </View>
            </View>

            {/* 抽奖提示（纯文案，不可点击） */}
            <View
              className="mx-4 mb-3 rounded-xl flex flex-row items-center gap-2 px-3 py-3"
              style={{ background: 'linear-gradient(135deg, #FFF7E6 0%, #FFF0DB 100%)' }}
            >
              <Sparkles size={18} color="#FF9F43" />
              <View className="flex-1">
                <Text className="block text-xs font-semibold text-[#B88230]">支付成功后即可参与，领免单福利券/优惠券/商品券</Text>
                <Text className="block text-xs text-[#D6A95C] mt-1">领到的优惠券或免单福利券，相关金额自动退还原账户</Text>
              </View>
            </View>

            {/* 立即支付按钮 */}
            <View className="px-4 pb-4">
              {countdownText === '已超时' ? (
                <View>
                  <Button
                    className="w-full h-12 rounded-xl text-base font-semibold"
                    style={{ background: 'linear-gradient(135deg, #FF6B7A 0%, #FF4757 100%)', color: '#fff' }}
                    onClick={handleGoPackage}
                  >
                    <Text>订单已关闭，重新下单</Text>
                  </Button>
                  <Text className="block text-center text-xs text-gray-400 mt-2">
                    订单超过 15 分钟未支付已自动关闭，库存与优惠券已释放
                  </Text>
                </View>
              ) : (
                <View>
                  <Button
                    className="w-full h-12 rounded-xl text-base font-semibold"
                    style={{ background: 'linear-gradient(135deg, #FF6B7A 0%, #FF4757 100%)', color: '#fff' }}
                    disabled={paying}
                    onClick={handlePay}
                  >
                    <Text>{paying ? '支付中...' : `立即支付 ¥${payAmount.toFixed(2)}`}</Text>
                  </Button>
                </View>
              )}
            </View>
          </View>
        )}

        {/* 已支付：二维码卡片 */}
        {isPaid && (
          <View className="mx-4 rounded-2xl bg-white overflow-hidden">
            <View className="flex flex-col items-center px-6 pt-6 pb-2">
              {qrcode && !qrLoadFailed ? (
                <View className="p-4 rounded-2xl" style={{ boxShadow: '0 2px 12px rgba(0,0,0,0.08)' }}>
                  <Image
                    src={qrcode}
                    style={{ width: '170px', height: '170px' }}
                    mode="aspectFit"
                    onError={() => {
                      console.warn('[OrderDetail] 核销二维码加载失败，展示重试入口')
                      setQrLoadFailed(true)
                    }}
                  />
                </View>
              ) : qrLoadFailed ? (
                <View
                  className="w-44 h-44 bg-gray-50 rounded-2xl flex flex-col items-center justify-center"
                  onClick={loadQRCode}
                >
                  <Text className="block text-gray-400 text-sm">二维码加载失败</Text>
                  <Text className="block text-xs text-[#FF4757] mt-2">点击重试</Text>
                </View>
              ) : (
                <View className="w-44 h-44 bg-gray-50 rounded-2xl flex items-center justify-center">
                  <Text className="block text-gray-300 text-sm">加载中...</Text>
                </View>
              )}

              <View className="flex flex-row items-center gap-1 mt-4" onClick={handleRefreshQR}>
                <RefreshCw size={13} color="#BBB" />
                <Text className="block text-xs text-gray-400">
                  {refreshingQR ? '刷新中...' : '刷新二维码'}
                </Text>
              </View>
            </View>

            {/* 票券撕裂线 */}
            <View className="flex flex-row items-center px-4 my-3">
              <View className="w-3 h-3 rounded-full bg-gray-100 -ml-7 flex-shrink-0" />
              <View className="flex-1 border-t border-dashed border-gray-200 mx-1" />
              <View className="w-3 h-3 rounded-full bg-gray-100 -mr-7 flex-shrink-0" />
            </View>

            {order.verification_code && (
              <View className="flex flex-col items-center pb-5 px-6">
                <Text className="block text-xs text-gray-400 mb-1">核销码</Text>
                <Text className="block text-xl font-bold text-gray-900 tracking-widest font-mono">
                  {formatCode(order.verification_code)}
                </Text>
                <Text className="block text-xs text-gray-400 mt-3">
                  到店出示二维码或核销码，由商家扫码完成核销
                </Text>
              </View>
            )}
          </View>
        )}

        {/* 已使用状态 - 显示核销信息 */}
        {order.status === 'used' && (
          <View className="mx-4 rounded-2xl bg-white overflow-hidden">
            <View className="flex flex-col items-center px-6 py-6">
              <CircleCheck size={56} color="#52C41A" />
              <Text className="block text-lg font-bold text-gray-900 mt-3">已完成核销</Text>
              {order.verified_at && (
                <Text className="block text-sm text-gray-400 mt-1">
                  核销时间：{formatDate(order.verified_at)}
                </Text>
              )}
              {order.verification_code && (
                <View className="mt-3 bg-gray-50 px-4 py-2 rounded-lg">
                  <Text className="block text-sm text-gray-500 font-mono">
                    核销码：{formatCode(order.verification_code)}
                  </Text>
                </View>
              )}
            </View>
          </View>
        )}

        {/* 套餐信息卡片 */}
        <View className="mx-4 mt-3 rounded-2xl bg-white overflow-hidden" onClick={handleGoPackage}>
          <View className="flex flex-row items-center px-4 pt-4 pb-1">
            <Text className="block text-sm font-semibold text-gray-900">套餐信息</Text>
          </View>
          <View className="flex flex-row items-center px-4 py-3">
            {/* 封面图 */}
            <View className="w-20 h-20 rounded-xl overflow-hidden bg-gray-100 flex-shrink-0 mr-3">
              {packageInfo?.cover_image ? (
                <Image
                  src={packageInfo.cover_image}
                  style={{ width: '100%', height: '100%' }}
                  mode="aspectFill"
                  onError={handleImageError('cover_image')}
                />
              ) : (
                <View className="w-full h-full flex items-center justify-center">
                  <Text className="block text-gray-300 text-xs">暂无图片</Text>
                </View>
              )}
            </View>
            {/* 套餐信息 */}
            <View className="flex-1 flex flex-col justify-between min-h-20">
              <Text className="block text-sm font-medium text-gray-900 leading-5" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {order.package_name}
              </Text>
              {order.source === 'team_coupon' && (
                <View className="mt-1 px-2 h-5 self-start flex flex-row items-center justify-center rounded-full bg-[#FFF0F2]">
                  <Text className="block text-xs leading-none text-[#FF4757]">
                    {order.source_label || '组队摇券'} · 中奖免单
                  </Text>
                </View>
              )}
              <View className="flex flex-row items-baseline gap-2 mt-1">
                <Text className="block text-lg font-bold text-[#FF4757]">
                  ¥{formatPrice(order.price)}
                </Text>
                {order.original_price && parseFloat(String(order.original_price)) > parseFloat(String(order.price)) && (
                  <Text className="block text-xs text-gray-400 line-through">
                    ¥{formatPrice(order.original_price)}
                  </Text>
                )}
              </View>
            </View>
            <ChevronRight size={18} color="#CCC" />
          </View>
        </View>

        {/* 商家信息卡片 */}
        {(order.shop_name || packageInfo?.shop_name) && (
          <View className="mx-4 mt-3 rounded-2xl bg-white overflow-hidden">
            <View className="flex flex-row items-center px-4 pt-4 pb-1">
              <Text className="block text-sm font-semibold text-gray-900">商家信息</Text>
            </View>
            <View className="px-4 py-3">
              <View className="flex flex-row items-center gap-2 mb-2">
                <Store size={16} color="#666" />
                <Text className="block text-sm text-gray-800 font-medium">
                  {order.shop_name || packageInfo?.shop_name}
                </Text>
              </View>
              {packageInfo?.shop_address && (
                <View className="flex flex-row items-start gap-2 mb-2">
                  <MapPin size={16} color="#999" className="mt-1 flex-shrink-0" />
                  <Text className="block text-xs text-gray-500 leading-5 flex-1">
                    {packageInfo.shop_address}
                  </Text>
                </View>
              )}
              {packageInfo?.shop_phone && (
                <View className="flex flex-row items-center gap-2">
                  <Phone size={16} color="#999" />
                  <Text className="block text-xs text-gray-500">
                    {packageInfo.shop_phone}
                  </Text>
                </View>
              )}
            </View>
          </View>
        )}

        {/* 社群营销卡片 */}
        {!communityLoading && communityConfig?.community_enabled && communityConfig.community_qrcode_url && (
          <View className="mx-4 mt-3 rounded-2xl bg-white overflow-hidden">
            <View className="flex flex-row items-center px-4 pt-4 pb-1">
              <Text className="block text-sm font-semibold text-gray-900">社群福利</Text>
            </View>
            <View className="px-4 py-4">
              <View className="flex flex-row items-center gap-4">
                <View className="flex-1 flex flex-col justify-center">
                  <Text className="block text-lg font-bold text-gray-900 leading-tight">
                    {communityConfig.community_title}
                  </Text>
                  <Text className="block text-sm text-gray-500 mt-2">
                    {communityConfig.community_subtitle}
                  </Text>
                  <View
                    className="mt-4 self-start px-4 py-2 rounded-full"
                    style={{ background: 'linear-gradient(135deg, #FF6B7A 0%, #FF4757 100%)' }}
                  >
                    <Text className="block text-sm font-semibold text-white">
                      {communityConfig.community_button_text}
                    </Text>
                  </View>
                </View>
                <View
                  className="w-28 h-28 rounded-xl overflow-hidden bg-gray-50 border border-gray-100 flex-shrink-0"
                  onClick={handlePreviewCommunityQR}
                >
                  <Image
                    src={communityConfig.community_qrcode_url}
                    className="w-full h-full"
                    mode="aspectFit"
                    showMenuByLongpress
                    onError={handleImageError('community_qrcode')}
                  />
                </View>
              </View>
            </View>
          </View>
        )}

        {/* 订单信息卡片 */}
        <View className="mx-4 mt-3 rounded-2xl bg-white overflow-hidden">
          <View className="flex flex-row items-center px-4 pt-4 pb-1">
            <Text className="block text-sm font-semibold text-gray-900">订单信息</Text>
          </View>
          <View className="px-4 py-3">
            <View className="flex flex-row justify-between items-center py-2">
              <Text className="block text-sm text-gray-400">订单编号</Text>
              <Text className="block text-sm text-gray-800 font-mono">{order.order_no || order.id.slice(0, 18).toUpperCase()}</Text>
            </View>
            <Separator />
            <View className="flex flex-row justify-between items-center py-2">
              <Text className="block text-sm text-gray-400">下单时间</Text>
              <Text className="block text-sm text-gray-800">{formatDate(order.created_at)}</Text>
            </View>
            {order.paid_at && (
              <>
                <Separator />
                <View className="flex flex-row justify-between items-center py-2">
                  <Text className="block text-sm text-gray-400">支付时间</Text>
                  <Text className="block text-sm text-gray-800">{formatDate(order.paid_at)}</Text>
                </View>
              </>
            )}
            {(order.status === 'paid' || order.status === 'used' || order.status === 'refunded') && toAmount(order.pay_amount) > 0 && (
              <>
                <Separator />
                <View className="flex flex-row justify-between items-center py-2">
                  <Text className="block text-sm text-gray-400">实付金额</Text>
                  <Text className="block text-sm font-semibold text-[#FF4757]">¥{toAmount(order.pay_amount).toFixed(2)}</Text>
                </View>
                {toAmount(order.discount_amount) > 0 && (
                  <>
                    <Separator />
                    <View className="flex flex-row justify-between items-center py-2">
                      <Text className="block text-sm text-gray-400">优惠抵扣（下单领券/果园券）</Text>
                      <Text className="block text-sm font-semibold text-[#52C41A]">-¥{toAmount(order.discount_amount).toFixed(2)}</Text>
                    </View>
                  </>
                )}
              </>
            )}
            <Separator />
            <View className="flex flex-row justify-between items-center py-2">
              <Text className="block text-sm text-gray-400">购买日期</Text>
              <Text className="block text-sm text-gray-800">{formatDateShort(order.created_at)}</Text>
            </View>
            <Separator />
            <View className="flex flex-row justify-between items-center py-2">
              <Text className="block text-sm text-gray-400">购买份数</Text>
              <Text className="block text-sm text-gray-800">{order.quantity || 1} 份</Text>
            </View>
            <Separator />
            <View className="flex flex-row justify-between items-center py-2">
              <Text className="block text-sm text-gray-400">核销进度</Text>
              <Text className="block text-sm font-semibold text-[#FF4757]">
                {order.verified_count || 0} / {order.quantity || 1} 已核销
              </Text>
            </View>
            {(order.refunded_quantity || 0) > 0 && (
              <>
                <Separator />
                <View className="flex flex-row justify-between items-center py-2">
                  <Text className="block text-sm text-gray-400">已退款份数</Text>
                  <Text className="block text-sm font-semibold text-orange-500">{order.refunded_quantity} 份已退款</Text>
                </View>
              </>
            )}
            {order.verification_code && (order.status === 'paid' || order.status === 'used') && (
              <>
                <Separator />
                <View className="flex flex-row justify-between items-center py-2">
                  <Text className="block text-sm text-gray-400">核销码</Text>
                  <Text className="block text-sm text-gray-800 font-mono">{formatCode(order.verification_code)}</Text>
                </View>
              </>
            )}
            {order.verified_at && (
              <>
                <Separator />
                <View className="flex flex-row justify-between items-center py-2">
                  <Text className="block text-sm text-gray-400">核销时间</Text>
                  <Text className="block text-sm text-gray-800">{formatDate(order.verified_at)}</Text>
                </View>
              </>
            )}
            <Separator />
            <View className="flex flex-row justify-between items-center py-2">
              <Text className="block text-sm text-gray-400">订单状态</Text>
              <View
                className="px-3 py-1 rounded-full"
                style={{ backgroundColor: isCreated ? '#FFF0F0' : isPaid ? '#FFF3ED' : order.status === 'used' ? '#FFF0F2' : '#F5F5F5' }}
              >
                <Text
                  className="block text-xs font-medium"
                  style={{ color: isCreated ? '#FF4757' : isPaid ? '#FF6B35' : order.status === 'used' ? '#E8384F' : '#999' }}
                >
                  {statusCfg.label}
                </Text>
              </View>
            </View>
          </View>
        </View>

        {/* 已支付订单：抽奖入口 */}
        {(isPaid || order.status === 'used') && (
          <View className="mx-4 mt-3">
            {teamLotteryEnabled ? (
              <View style={{ display: 'flex', flexDirection: 'row', gap: '8px' }}>
                <View style={{ flex: 1 }}>
                  <Button
                    className="w-full h-11 rounded-xl border-0"
                    style={{ background: 'linear-gradient(135deg, #7C3AED 0%, #A855F7 100%)' }}
                    onClick={openTeamLottery}
                  >
                    <View className="flex flex-row items-center gap-1">
                      <Users size={16} color="#FFFFFF" />
                      <Text className="block text-sm font-semibold text-white">组队领券</Text>
                    </View>
                  </Button>
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    className="w-full h-11 rounded-xl border-0"
                    style={{ background: 'linear-gradient(135deg, #FF4757 0%, #FF6B81 100%)' }}
                    onClick={openNormalLottery}
                  >
                    <View className="flex flex-row items-center gap-1">
                      <Gift size={16} color="#FFFFFF" />
                      <Text className="block text-sm font-semibold text-white">普通领券</Text>
                    </View>
                  </Button>
                </View>
              </View>
            ) : (
              <Button
                className="w-full h-11 rounded-xl border-0"
                style={{ background: 'linear-gradient(135deg, #FF4757 0%, #FF6B81 100%)' }}
                onClick={openBlindBox}
              >
                <View className="flex flex-row items-center gap-2">
                  <Gift size={16} color="#FFFFFF" />
                  <Text className="block text-sm font-semibold text-white">去领免单福利券</Text>
                </View>
              </Button>
            )}
          </View>
        )}

        {/* 退款入口：已支付且有未核销份数（已核销份数不可退） */}
        {canRefund && (
          <View className="mx-4 mt-3">
            <Button
              variant="outline"
              className="w-full h-11 rounded-xl text-sm"

              onClick={handleRefund}
            >
              <Text>{verifiedCount > 0 || refundedQty > 0 ? `申请退款（已核销${verifiedCount}份 · 已退款${refundedQty}份 · 可退${refundableQty}份）` : '申请退款（未消费随时退）'}</Text>
            </Button>
          </View>
        )}

        {/* 使用说明卡片 */}
        <View className="mx-4 mt-3 rounded-2xl bg-white overflow-hidden">
          <View className="flex flex-row items-center gap-2 px-4 pt-4 pb-1">
            <Info size={16} color="#666" />
            <Text className="block text-sm font-semibold text-gray-900">使用说明</Text>
          </View>
          <View className="px-4 py-3">
            <View className="flex flex-col gap-2">
              <View className="flex flex-row items-start gap-2">
                <View className="w-4 h-4 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0 mt-1">
                  <Text className="block text-[#FF4757]" style={{ fontSize: '10px', lineHeight: '16px' }}>1</Text>
                </View>
                <Text className="block text-xs text-gray-500 leading-5 flex-1">
                  到店消费时请出示本页面的二维码或核销码
                </Text>
              </View>
              <View className="flex flex-row items-start gap-2">
                <View className="w-4 h-4 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0 mt-1">
                  <Text className="block text-[#FF4757]" style={{ fontSize: '10px', lineHeight: '16px' }}>2</Text>
                </View>
                <Text className="block text-xs text-gray-500 leading-5 flex-1">
                  商家使用微信扫一扫扫描二维码即可完成核销
                </Text>
              </View>
              <View className="flex flex-row items-start gap-2">
                <View className="w-4 h-4 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0 mt-1">
                  <Text className="block text-[#FF4757]" style={{ fontSize: '10px', lineHeight: '16px' }}>3</Text>
                </View>
                <Text className="block text-xs text-gray-500 leading-5 flex-1">
                  核销后订单状态变更为已使用，不可重复使用
                </Text>
              </View>
              <View className="flex flex-row items-start gap-2">
                <View className="w-4 h-4 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0 mt-1">
                  <Text className="block text-[#FF4757]" style={{ fontSize: '10px', lineHeight: '16px' }}>4</Text>
                </View>
                <Text className="block text-xs text-gray-500 leading-5 flex-1">
                  如有疑问请联系商家或平台客服
                </Text>
              </View>
            </View>
          </View>
        </View>

        {/* 底部安全区 */}
        <View className="h-8" />
      </ScrollView>



      {/* 支付成功弹层（自定义活泼风格） */}
      {showPaySuccess && (
        <View
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.55)', zIndex: 1000,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <View className="pay-success-pop relative mx-8 w-full max-w-sm rounded-3xl bg-white px-6 pb-6 pt-10 flex flex-col items-center overflow-visible">
            {/* 彩色撒花装饰 */}
            <View className="absolute rounded-full" style={{ top: 28, left: 36, width: 10, height: 10, backgroundColor: '#FFD666' }} />
            <View className="absolute rounded-full" style={{ top: 52, left: 20, width: 7, height: 7, backgroundColor: '#95DE64' }} />
            <View className="absolute rounded-full" style={{ top: 36, right: 40, width: 8, height: 8, backgroundColor: '#69C0FF' }} />
            <View className="absolute rounded-full" style={{ top: 64, right: 24, width: 6, height: 6, backgroundColor: '#FF85C0' }} />
            <View className="absolute rounded-full" style={{ top: 20, right: 78, width: 5, height: 5, backgroundColor: '#B37FEB' }} />

            {/* 渐变对勾圆 + 光晕 */}
            <View className="pay-success-badge relative flex items-center justify-center rounded-full" style={{ width: 88, height: 88, background: 'linear-gradient(135deg, #FF6B6B 0%, #FF9F43 100%)', boxShadow: '0 8px 24px rgba(255,107,107,0.35)' }}>
              <View className="absolute rounded-full" style={{ width: 112, height: 112, backgroundColor: 'rgba(255,159,67,0.15)' }} />
              <CircleCheck size={44} color="#FFFFFF" strokeWidth={2.5} />
            </View>

            {/* 文案 */}
            <Text className="block text-xl font-bold text-gray-900 mt-5">支付成功啦</Text>
            {teamLotteryEnabled ? (
              <Text className="block text-sm text-gray-500 mt-2 text-center">当团长专享奖，自己抽秒开盒</Text>
            ) : (
              <Text className="block text-sm text-gray-500 mt-2 text-center">好运已到账，快去领取免单福利券吧</Text>
            )}

            {/* 按钮组 */}
            {teamLotteryEnabled ? (
              <>
                <Button
                  className="w-full h-auto rounded-2xl mt-5 border-0 p-0 shadow-lg whitespace-normal"
                  style={{ background: 'linear-gradient(135deg, #7C3AED 0%, #A855F7 100%)' }}
                  onClick={openTeamLottery}
                >
                  <View className="w-full flex flex-row items-center px-4 py-3">
                    <View className="mr-3 flex h-10 w-10 items-center justify-center rounded-full" style={{ backgroundColor: 'rgba(255,255,255,0.2)' }}>
                      <Users size={20} color="#FFFFFF" />
                    </View>
                    <View className="flex-1 min-w-0">
                      <View className="flex flex-row items-center">
                        <Text className="block text-base font-semibold text-white">组队领券</Text>
                        <View className="ml-2 rounded-full px-2 py-1" style={{ backgroundColor: 'rgba(255,255,255,0.25)' }}>
                          <Text className="block text-xs text-white">团长专享</Text>
                        </View>
                      </View>
                      <Text className="block text-xs leading-5 mt-1" style={{ color: 'rgba(255,255,255,0.86)' }}>{teamLotteryBenefit}</Text>
                    </View>
                    <ChevronRight size={18} color="rgba(255,255,255,0.9)" />
                  </View>
                </Button>
                <Button
                  className="w-full h-auto rounded-2xl mt-3 border-0 p-0 shadow-lg whitespace-normal"
                  style={{ background: 'linear-gradient(135deg, #FF4757 0%, #FF6B81 100%)' }}
                  onClick={openNormalLottery}
                >
                  <View className="w-full flex flex-row items-center px-4 py-3">
                    <View className="mr-3 flex h-10 w-10 items-center justify-center rounded-full" style={{ backgroundColor: 'rgba(255,255,255,0.2)' }}>
                      <Gift size={20} color="#FFFFFF" />
                    </View>
                    <View className="flex-1 min-w-0">
                      <View className="flex flex-row items-center">
                        <Text className="block text-base font-semibold text-white">普通领券</Text>
                        <View className="ml-2 rounded-full px-2 py-1" style={{ backgroundColor: 'rgba(255,255,255,0.25)' }}>
                          <Text className="block text-xs text-white">秒到账</Text>
                        </View>
                      </View>
                      <Text className="block text-xs leading-5 mt-1" style={{ color: 'rgba(255,255,255,0.86)' }}>不用等人，付完立刻开盒，结果马上揭晓</Text>
                    </View>
                    <ChevronRight size={18} color="rgba(255,255,255,0.9)" />
                  </View>
                </Button>
              </>
            ) : (
              <Button
                className="w-full h-12 rounded-full mt-6 bg-gradient-to-r from-[#FF4757] to-[#FF6B81] border-0 shadow-lg"
                onClick={() => {
                  setShowPaySuccess(false)
                  openBlindBox()
                }}
              >
                <View className="flex flex-row items-center gap-2">
                  <Gift size={18} color="#FFFFFF" />
                  <Text className="block text-base font-semibold text-white">去领免单福利券</Text>
                </View>
              </Button>
            )}
            <Button
              variant="outline"
              className="w-full h-11 rounded-full mt-3 border-gray-200"
              onClick={() => setShowPaySuccess(false)}
            >
              <Text className="block text-sm text-gray-600">查看订单</Text>
            </Button>
          </View>
        </View>
      )}

      {/* 组队优惠券选择面板：页面内自绘，不依赖全局弹层宿主或原生 API，点击必定有响应 */}
      {discountSheetOpen && (
        <View
          style={{
            position: 'fixed',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            zIndex: 9999,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: 'rgba(17,24,39,0.45)',
            }}
            onClick={() => setDiscountSheetOpen(false)}
          />
          <View
            style={{
              position: 'relative',
              backgroundColor: '#FFFFFF',
              borderTopLeftRadius: 32,
              borderTopRightRadius: 32,
              paddingBottom: 'env(safe-area-inset-bottom)',
              maxHeight: '70vh',
            }}
          >
            <View className="flex flex-row items-center justify-between px-4 pt-4 pb-3">
              <Text className="block text-base font-bold text-gray-900">选一张优惠券</Text>
              <View className="flex flex-row items-center gap-4">
                <Text
                  className="block text-sm text-[#FF4757]"
                  onClick={() => void refreshCouponOptions()}
                >
                  刷新
                </Text>
                <Text className="block text-sm text-gray-400" onClick={() => setDiscountSheetOpen(false)}>
                  关闭
                </Text>
              </View>
            </View>
            <ScrollView scrollY style={{ maxHeight: '52vh' }}>
              {sortedDiscountCoupons.length === 0 && blockedDiscountCoupons.length === 0 && (
                <View
                  className="px-4 py-8 items-center"
                  onClick={() => void refreshCouponOptions()}
                >
                  <Text className="block text-sm text-gray-400 text-center">
                    {discountCouponsLoading
                      ? '正在加载优惠券…'
                      : couponLoadError
                        ? `${couponLoadError}（点此重试）`
                        : '本店暂无可用优惠券，可原价下单'}
                  </Text>
                  {!discountCouponsLoading && (
                    <Text
                      className="block text-sm text-center mt-3"
                      style={{ color: '#FF4757' }}
                      onClick={() => {
                        setDiscountSheetOpen(false)
                        void Taro.navigateTo({ url: '/pages/coupons/index' })
                      }}
                    >
                      去「我的优惠券」看看
                    </Text>
                  )}
                </View>
              )}
              {sortedDiscountCoupons.map((c) => {
                const active = selectedDiscountCoupon === c.code
                return (
                  <View
                    key={c.code}
                    className="mx-4 mb-2 rounded-xl px-3 py-3 flex flex-row items-center justify-between"
                    style={{
                      borderWidth: 1,
                      borderColor: active ? '#FF4757' : '#F1F2F4',
                      backgroundColor: active ? '#FFF5F6' : '#FFFFFF',
                    }}
                    onClick={() => {
                      setDiscountSheetOpen(false)
                      void applyDiscountCoupon(c.code)
                    }}
                  >
                    <View className="flex flex-col">
                      <Text className="block text-sm font-semibold text-gray-900">{c.title}</Text>
                      <Text className="block text-xs text-gray-400 mt-1">{formatDiscountCouponLabel(c)}</Text>
                    </View>
                    <Text className="block text-sm font-bold text-[#FF4757]">
                      {`省 ¥${estimateDiscountAmount(c).toFixed(2)}`}
                    </Text>
                  </View>
                )
              })}
              {blockedDiscountCoupons.map((c) => {
                const min = toCouponNumber(c.min_spend)
                const gap = Math.max(min - orderOriginalAmount(), 0)
                return (
                  <View
                    key={`blocked-${c.code}`}
                    className="mx-4 mb-2 rounded-xl px-3 py-3 flex flex-row items-center justify-between bg-gray-50"
                    style={{ borderWidth: 1, borderColor: '#F1F2F4' }}
                    onClick={() =>
                      Taro.showToast({ title: `需满${min}元可用，还差¥${gap.toFixed(2)}`, icon: 'none' })
                    }
                  >
                    <View className="flex flex-col">
                      <Text className="block text-sm text-gray-400">{c.title}</Text>
                      <Text className="block text-xs text-gray-300 mt-1">{`满${min}元可用`}</Text>
                    </View>
                    <Text className="block text-xs text-gray-300">未达门槛</Text>
                  </View>
                )
              })}
              <View
                className="mx-4 mb-4 mt-1 rounded-xl px-3 py-3 flex flex-row items-center justify-center bg-gray-50"
                onClick={() => {
                  setDiscountSheetOpen(false)
                  void applyDiscountCoupon(null)
                }}
              >
                <Text className="block text-sm text-gray-600">不使用优惠券（原价下单）</Text>
              </View>
            </ScrollView>
          </View>
        </View>
      )}

      {/* 果园券选择面板 */}
      {orchardSheetOpen && (
        <View
          style={{
            position: 'fixed',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            zIndex: 9999,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
          }}
        >
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: 'rgba(17,24,39,0.45)',
            }}
            onClick={() => setOrchardSheetOpen(false)}
          />
          <View
            style={{
              position: 'relative',
              backgroundColor: '#FFFFFF',
              borderTopLeftRadius: 32,
              borderTopRightRadius: 32,
              paddingBottom: 'env(safe-area-inset-bottom)',
              maxHeight: '70vh',
            }}
          >
            <View className="flex flex-row items-center justify-between px-4 pt-4 pb-3">
              <Text className="block text-base font-bold text-gray-900">选一张果园券</Text>
              <Text className="block text-sm text-gray-400" onClick={() => setOrchardSheetOpen(false)}>
                关闭
              </Text>
            </View>
            <ScrollView scrollY style={{ maxHeight: '52vh' }}>
              {orchardCoupons.length === 0 && (
                <View className="px-4 py-8 items-center">
                  <Text className="block text-sm text-gray-400 text-center">暂无可用果园券</Text>
                </View>
              )}
              {orchardCoupons.map((c) => {
                const active = selectedOrchardCoupon === c.code
                return (
                  <View
                    key={c.code}
                    className="mx-4 mb-2 rounded-xl px-3 py-3 flex flex-row items-center justify-between"
                    style={{
                      borderWidth: 1,
                      borderColor: active ? '#16A34A' : '#F1F2F4',
                      backgroundColor: active ? '#F0FDF4' : '#FFFFFF',
                    }}
                    onClick={() => {
                      setOrchardSheetOpen(false)
                      void applyOrchardCoupon(c.code)
                    }}
                  >
                    <Text className="block text-sm font-semibold text-gray-900">
                      {`满${c.threshold}减${c.amount}元`}
                    </Text>
                    <Text className="block text-sm font-bold text-[#16A34A]">{`-¥${c.amount}`}</Text>
                  </View>
                )
              })}
              <View
                className="mx-4 mb-4 mt-1 rounded-xl px-3 py-3 flex flex-row items-center justify-center bg-gray-50"
                onClick={() => {
                  setOrchardSheetOpen(false)
                  void applyOrchardCoupon(null)
                }}
              >
                <Text className="block text-sm text-gray-600">不使用果园券（原价下单）</Text>
              </View>
            </ScrollView>
          </View>
        </View>
      )}
    </View>
  )
}
