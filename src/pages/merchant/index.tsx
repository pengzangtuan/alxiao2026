import { useState, useEffect, useCallback, useRef } from 'react'
import Taro, { useRouter, useShareAppMessage, useShareTimeline } from '@tarojs/taro'
import { View, Text, Swiper, SwiperItem, ScrollView, Image } from '@tarojs/components'
import { Network } from '@/network'
import { formatPrice, calcDistanceMeters, formatDistanceText } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import AppTabBar from '@/components/app-tab-bar'
import SharePosterModal from '@/components/share-poster-modal'
import { PrizeHeroTransition, capturePrizeCardRect } from '@/components/prize-hero-transition'
import type { PrizeHeroOrigin } from '@/components/prize-hero-transition'
import { SmartImage } from '@/components/smart-image'
import { buildMerchantShare, trackShare } from '@/lib/share'
import {
  Share2,
  MapPin,
  Phone,
  Navigation,
  Clock,
  Store,
  Gift,
  Images,
  Sparkles,
  Ticket,
  ChevronRight,
  Trophy,
  Crown,
  Tag,
  PartyPopper,
  ImagePlus,
  Wifi,
  Egg,
  CalendarCheck,
  Utensils,
  UsersRound,
  ShoppingBag,
  Star,
  MessageCircle,
  ScrollText,
  RefreshCw,
  ClipboardList,
  Car,
  Quote,
} from 'lucide-react-taro'
import './index.css'

interface Merchant {
  id: number
  name: string
  logo?: string
  images?: string[]
  address?: string
  phone?: string
  business_hours?: string
  category?: string
  latitude?: string | number
  longitude?: string | number
  wifi_ssid?: string
  wifi_enabled?: boolean
  merchant_code?: string
}

interface Prize {
  id: string
  name: string
  prize_type: string
  image_url?: string
  coupon_amount?: string
  product_name?: string
  stock?: number
  validity_hours?: number
  probability: number
}

interface WinnerRecord {
  id: string
  prize_name: string
  user_id: string
  nick_name: string
  avatar_url: string | null
  created_at: string
}

interface Package {
  id: string
  name: string
  price: string
  original_price?: string
  cover_image?: string
  badge?: string
  category?: string
  package_type?: string
}

/** 根据营业时间（如 06:00-13:00）计算当前营业状态 */
function getBusinessStatus(hours?: string): { open: boolean; text: string } {
  if (!hours) return { open: true, text: '营业时间请咨询商家' }
  const match = hours.match(/(\d{1,2}):(\d{2})\s*[-~—]\s*(\d{1,2}):(\d{2})/)
  if (!match) return { open: true, text: hours }
  const now = new Date()
  const cur = now.getHours() * 60 + now.getMinutes()
  const start = parseInt(match[1], 10) * 60 + parseInt(match[2], 10)
  const end = parseInt(match[3], 10) * 60 + parseInt(match[4], 10)
  const open = cur >= start && cur < end
  return {
    open,
    text: open ? `营业中 · ${match[3]}:${match[4]}打烊` : `休息中 · ${match[1]}:${match[2]}开始营业`,
  }
}

export default function MerchantPage() {
  const router = useRouter()
  const merchantId = Number(router.params.id || 2)
  const [merchant, setMerchant] = useState<Merchant | null>(null)
  const [prizeTitleImg, setPrizeTitleImg] = useState('')

  useEffect(() => {
    Network.request({ url: '/api/marketing/assets', method: 'GET' })
      .then((res) => {
        const d = (res.data as any)?.data
        if (d?.merchant_prize_title) setPrizeTitleImg(d.merchant_prize_title)
      })
      .catch(() => {})
  }, [])
  const [prizes, setPrizes] = useState<Prize[]>([])
  const [teamCouponOn, setTeamCouponOn] = useState(false)
  const [community, setCommunity] = useState<{ enabled?: boolean; title?: string; subtitle?: string; button_text?: string; qrcode_url?: string | null } | null>(null)
  const [showCommunity, setShowCommunity] = useState(false)
  const [heroPrize, setHeroPrize] = useState<Prize | null>(null)
  const [heroOrigin, setHeroOrigin] = useState<PrizeHeroOrigin | null>(null)
  const [heroClosing, setHeroClosing] = useState(false)
  const heroClosingRef = useRef(false)

  // 奖品共享元素转场：捕获卡片位置后展开为全屏详情，背景同步缩放
  const openPrizeHero = useCallback(async (prize: Prize) => {
    const rect = await capturePrizeCardRect(prize.id)
    setHeroOrigin(rect)
    setHeroPrize(prize)
  }, [])

  const closePrizeHero = useCallback(() => {
    if (heroClosingRef.current) return
    heroClosingRef.current = true
    setHeroClosing(true)
    setTimeout(() => {
      setHeroPrize(null)
      setHeroOrigin(null)
      setHeroClosing(false)
      heroClosingRef.current = false
    }, 320)
  }, [])
  const [packages, setPackages] = useState<Package[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [swiperIndex, setSwiperIndex] = useState(0)
  const [winStats, setWinStats] = useState<{ totalWins: number; freeMealWins: number }>({ totalWins: 0, freeMealWins: 0 })
  const [showPoster, setShowPoster] = useState(false)
  const [winners, setWinners] = useState<WinnerRecord[]>([])
  const [distanceText, setDistanceText] = useState('')
  const [locationDenied, setLocationDenied] = useState(false)
  const [packagesExpanded, setPackagesExpanded] = useState(false)
  const [openRule, setOpenRule] = useState<{ title: string; desc: string } | null>(null)

  /** 门店通用规则（真实服务约定，无商家自定义内容时展示通用说明） */
  const MERCHANT_RULES: Array<{ key: string; title: string; desc: string; icon: typeof Ticket }> = [
    { key: 'redeem', icon: Ticket, title: '核销规则', desc: '到店出示券码或下单凭证，由门店工作人员核销使用；奖品以券面有效期为准，过期失效。' },
    { key: 'refund', icon: RefreshCw, title: '退款说明', desc: '套餐商品未核销前支持申请退款，退款原路返回；核销后或已中奖的订单不支持退款。' },
    { key: 'reserve', icon: ClipboardList, title: '预约须知', desc: '商家暂未开通在线预约，如需订位请直接拨打商家电话联系门店。' },
    { key: 'parking', icon: Car, title: '停车指引', desc: '商家暂未配置停车信息，建议到店前电话咨询门店周边停车情况。' },
  ]

  /** 商家暂未开通在线预约：如实提示，不伪造成功 */
  const handleReserve = () => {
    Taro.showToast({ title: '商家暂未开通在线预约，可电话联系到店', icon: 'none' })
  }

  /** 商家粉丝群：对接社群营销模块配置，已配置二维码时弹窗展示入群引导 */
  const handleJoinFanGroup = () => {
    if (!community?.enabled) {
      Taro.showToast({ title: '商家粉丝群暂未开放，敬请期待', icon: 'none' })
      return
    }
    if (!community.qrcode_url) {
      Taro.showToast({ title: '商家暂未上传群二维码', icon: 'none' })
      return
    }
    setShowCommunity(true)
  }

  /** 签到领券暂未上线：如实提示 */
  const handleCheckinCoupon = () => {
    Taro.showToast({ title: '签到领券暂未开放，敬请期待', icon: 'none' })
  }

  /** 快捷入口：滚动到抽奖主专区 */
  const handleScrollToLottery = () => {
    Taro.pageScrollTo({ selector: '#lottery-section', duration: 300 }).catch((e) =>
      console.error('[Merchant] 滚动到抽奖区失败', e)
    )
  }

  const env = Taro.getEnv()
  const isMiniApp = env === Taro.ENV_TYPE.WEAPP || env === Taro.ENV_TYPE.TT

  const fetchDetail = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      console.log('[Merchant] 请求商家详情', { url: `/api/merchants/${merchantId}/detail`, method: 'GET' })
      const res = await Network.request({ url: `/api/merchants/${merchantId}/detail`, method: 'GET' })
      console.log('[Merchant] 商家详情响应', res.data)
      const data = (res.data as any)?.data
      if (!data?.merchant) {
        setError('商家不存在或已下架')
        return
      }
      setMerchant(data.merchant)
      // 奖品排序：免单福利放第一位，其他随机
      const rawPrizes = Array.isArray(data.prizes) ? data.prizes : []
      const freeMeal = rawPrizes.filter(p => p.prize_type === 'free_meal')
      const others = rawPrizes.filter(p => p.prize_type !== 'free_meal')
      // 其他奖品随机排序
      for (let i = others.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[others[i], others[j]] = [others[j], others[i]]
      }
      setPrizes([...freeMeal, ...others])
      setPackages(Array.isArray(data.packages) ? data.packages : [])
      setWinStats({
        totalWins: Number(data.winStats?.totalWins) || 0,
        freeMealWins: Number(data.winStats?.freeMealWins) || 0,
      })
    } catch (e) {
      console.error('[Merchant] 商家详情请求失败', e)
      setError('加载失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }, [merchantId])

  const fetchWinners = useCallback(async () => {
    try {
      const res = await Network.request({
        url: `/api/lottery/winners?merchant_id=${merchantId}`,
        method: 'GET',
      })
      const list = (res.data as any)?.data || res.data || []
      setWinners(Array.isArray(list) ? list : [])
    } catch (err) {
      console.error('[Merchant] 获取中奖记录失败:', err)
    }
  }, [merchantId])

  useEffect(() => {
    fetchDetail()
    fetchWinners()
  }, [fetchDetail, fetchWinners])

  // 组队摇券：门店活动开启时展示入口（未登录/未开启时静默隐藏）
  useEffect(() => {
    Network.request({ url: `/api/team-coupon/status/${merchantId}`, method: 'GET' })
      .then((res) => {
        const data = (res.data as { data?: { enabled?: boolean } })?.data
        setTeamCouponOn(!!data?.enabled)
      })
      .catch(() => setTeamCouponOn(false))
  }, [merchantId])

  // 商家粉丝群：读取社群营销模块配置，决定入口文案与入群二维码弹窗
  useEffect(() => {
    Network.request({ url: `/api/merchants/${merchantId}/community-marketing`, method: 'GET' })
      .then((res) => {
        const data = (res.data as { data?: { enabled?: boolean; title?: string; subtitle?: string; button_text?: string; qrcode_url?: string | null } | null })?.data
        setCommunity(data || null)
      })
      .catch(() => setCommunity(null))
  }, [merchantId])

  useEffect(() => {
    if (merchant?.name) {
      Taro.setNavigationBarTitle({ title: merchant.name }).catch(() => {})
    }
  }, [merchant?.name])

  // 商家有坐标时，获取消费者定位并计算与门店的距离
  const fetchDistance = useCallback(() => {
    if (!merchant?.latitude || !merchant?.longitude) {
      setDistanceText('')
      setLocationDenied(false)
      return
    }
    console.log('[Merchant] 获取用户定位以计算距离')
    Taro.getLocation({
      type: 'gcj02',
      success: (loc) => {
        const d = calcDistanceMeters(
          Number(loc.latitude),
          Number(loc.longitude),
          Number(merchant.latitude),
          Number(merchant.longitude)
        )
        const text = formatDistanceText(d)
        console.log('[Merchant] 距离计算完成', { meters: Math.round(d), text })
        setDistanceText(text)
        setLocationDenied(false)
      },
      fail: (e) => {
        // 常见失败：用户拒绝授权 auth deny / 隐私协议未声明 / H5 预览环境无定位
        console.error('[Merchant] 获取用户定位失败:', (e as any)?.errMsg || e)
        setDistanceText('')
        setLocationDenied(true)
      },
    })
  }, [merchant?.latitude, merchant?.longitude])

  useEffect(() => {
    fetchDistance()
  }, [fetchDistance])

  /** 定位被拒时引导用户打开设置页授权，成功后重新计算距离 */
  const handleEnableLocation = () => {
    if (!isMiniApp) {
      Taro.showToast({ title: 'H5 预览不支持定位，请在小程序中查看距离', icon: 'none' })
      return
    }
    Taro.openSetting({
      success: (res) => {
        if (res.authSetting?.['scope.userLocation']) {
          setLocationDenied(false)
          fetchDistance()
        }
      },
    }).catch((e) => console.error('[Merchant] 打开设置页失败', e))
  }

  // 分享：小程序端触发原生分享面板（Button openType="share"），H5 端复制链接
  // 主推团购：优先销量/展示顺序第一个有效套餐，用于分享封面与文案兜底
  const buildMerchantFeatured = () => {
    const pkg = packages.find(p => (p.cover_image || '').trim().length > 0) || packages[0]
    return pkg ? { id: String(pkg.id), cover_image: pkg.cover_image || '', category: pkg.category || '' } : null
  }

  // 转发给朋友：merchant 场景文案引擎（商家名 + 免单福利钩子轮换），封面头图优先/品类底图兜底
  useShareAppMessage(() => {
    const featured = buildMerchantFeatured()
    const share = buildMerchantShare(merchant?.name, featured, 'share')
    trackShare('merchant', String(merchantId), { page: 'pages/merchant/index', template: share.title })
    return {
      title: share.title,
      path: `/pages/merchant/index?id=${merchantId}`,
      imageUrl: share.imageUrl,
    }
  })

  // 分享到朋友圈：1:1 封面
  useShareTimeline(() => {
    const featured = buildMerchantFeatured()
    const share = buildMerchantShare(merchant?.name, featured, 'square')
    return {
      title: share.title,
      query: `id=${merchantId}`,
      imageUrl: share.imageUrl,
    }
  })

  const handleH5Share = () => {
    if (isMiniApp) return
    const shareUrl = `${window.location.origin}${window.location.pathname}#/pages/merchant/index?id=${merchantId}`
    console.log('[Merchant] H5 分享链接', shareUrl)
    const done = () => Taro.showToast({ title: '链接已复制，快去分享吧', icon: 'success' })
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(shareUrl).then(done).catch(() => Taro.showToast({ title: shareUrl, icon: 'none', duration: 3000 }))
    } else {
      Taro.showToast({ title: shareUrl, icon: 'none', duration: 3000 })
    }
  }

  const handleNavigate = () => {
    if (!merchant?.latitude || !merchant?.longitude) {
      Taro.showToast({ title: '商家暂未提供位置', icon: 'none' })
      return
    }
    console.log('[Merchant] 打开导航', { latitude: merchant.latitude, longitude: merchant.longitude })
    Taro.openLocation({
      latitude: Number(merchant.latitude),
      longitude: Number(merchant.longitude),
      name: merchant.name,
      address: merchant.address || '',
      scale: 16,
    }).catch((e) => console.error('[Merchant] 导航打开失败', e))
  }

  const handleCall = () => {
    if (!merchant?.phone) {
      Taro.showToast({ title: '商家暂未提供电话', icon: 'none' })
      return
    }
    console.log('[Merchant] 拨打商家电话', merchant.phone)
    Taro.makePhoneCall({ phoneNumber: String(merchant.phone) }).catch((e) => console.error('[Merchant] 拨打电话失败', e))
  }

  const handleGoPackage = (pkgId: string) => {
    console.log('[Merchant] 跳转套餐详情', pkgId)
    Taro.navigateTo({ url: `/pages/package-detail/index?id=${pkgId}` }).catch((e) => console.error('[Merchant] 跳转套餐详情失败', e))
  }

  const status = getBusinessStatus(merchant?.business_hours)
  const gallery = merchant?.images?.length ? merchant.images : merchant?.logo ? [merchant.logo] : []

  return (
    <>
      <View
        className="min-h-screen bg-[#FFF8EA] pb-8"
        style={heroPrize ? {
          transform: heroClosing ? 'scale(1)' : 'scale(0.96)',
          transition: `transform ${heroClosing ? 320 : 420}ms cubic-bezier(0.32, 0.72, 0, 1)`,
          transformOrigin: 'center top',
        } : undefined}
      >
      {loading ? (
        <View>
          <Skeleton className="w-full h-64 rounded-none" />
          <View className="px-4 -mt-8">
            <Skeleton className="w-full h-40 rounded-2xl" />
            <Skeleton className="w-full h-16 rounded-2xl mt-3" />
            <Skeleton className="w-full h-64 rounded-2xl mt-3" />
          </View>
        </View>
      ) : error || !merchant ? (
        <View className="flex flex-col items-center pt-32 px-8">
          <Store size={56} color="#d1d5db" />
          <Text className="block text-base text-gray-500 mt-4 text-center">{error || '商家不存在'}</Text>
          <Button className="mt-6 bg-[#FF4757] text-white rounded-full px-8" onClick={fetchDetail}>
            <Text className="text-sm">重新加载</Text>
          </Button>
        </View>
      ) : (
        <View>
          {/* 顶部图集轮播：完整展示不裁切，深色底衬托，点击可放大预览 */}
          <View className="relative w-full h-80 bg-[#2F3542]">
            {gallery.length > 0 ? (
              <Swiper
                className="w-full h-80"
                autoplay
                circular
                interval={4000}
                onChange={(e) => setSwiperIndex(e.detail.current)}
              >
                {gallery.map((url, i) => (
                  <SwiperItem key={i}>
                    <SmartImage
                      src={url}
                      className="w-full h-80"
                      mode="aspectFill"
                      onPreview={() => Taro.previewImage({ current: url, urls: gallery })}
                    />
                  </SwiperItem>
                ))}
              </Swiper>
            ) : (
              <View className="w-full h-64 bg-gradient-to-br from-[#FF6B81] to-[#FF4757] flex items-center justify-center">
                <Text className="text-white text-2xl font-bold tracking-widest">{merchant.name}</Text>
              </View>
            )}
            {gallery.length > 1 && (
              <View className="absolute bottom-4 right-4 rounded-full px-3 py-1 flex flex-row items-center gap-1" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
                <Images size={13} color="#ffffff" />
                <Text className="text-white text-xs">{swiperIndex + 1}/{gallery.length}</Text>
              </View>
            )}
          </View>

          {/* 商家信息卡 */}
          <View className="px-4 -mt-6 relative z-10">
              <View className="bg-[#FFFCF5] rounded-2xl p-4 shadow-card card-anim">
              <View className="relative">
                <Text className="block text-xl font-bold text-gray-900 leading-7 pr-24">{merchant.name}</Text>
                <View className="absolute top-0 right-0 w-20 h-8">
                  {/* 视觉层：红色分享胶囊 */}
                  <View className="w-full h-8 bg-[#FF4757] rounded-full flex flex-row items-center justify-center gap-1">
                    <Share2 size={13} color="#ffffff" />
                    <Text className="text-white text-xs font-medium">分享</Text>
                  </View>
                  {/* 透明原生按钮覆盖层：小程序触发分享面板，H5 触发复制链接 */}
                  <Button
                    openType="share"
                    onClick={handleH5Share}
                    className="absolute top-0 left-0 w-full h-8 opacity-0"
                  >
                    <Text className="text-xs">分享</Text>
                  </Button>
                </View>
              </View>

              <View className="flex flex-row flex-wrap items-center gap-2 mt-3">
                {merchant.category && (
                  <Badge className="bg-gray-100 text-gray-600 border-transparent rounded-md">
                    <Text className="text-xs">{merchant.category}</Text>
                  </Badge>
                )}
                {prizes.length > 0 && (
                  <Badge className="bg-amber-50 text-amber-600 border-amber-200 rounded-md">
                    <View className="flex flex-row items-center gap-1">
                      <Sparkles size={11} color="#d97706" />
                      <Text className="text-xs">下单即可抽免单福利</Text>
                    </View>
                  </Badge>
                )}
                {/* 评分槽：服务端暂无评分数据，如实展示不伪造 */}
                <Badge className="bg-gray-100 text-gray-500 border-transparent rounded-md">
                  <View className="flex flex-row items-center gap-1">
                    <Star size={11} color="#9ca3af" />
                    <Text className="text-xs">暂无评分</Text>
                  </View>
                </Badge>
              </View>

              {/* 中奖榜单标签（黄色榜单位） */}
              <View className="flex flex-row flex-wrap items-center gap-2 mt-3">
                <View className="flex flex-row items-center gap-1 bg-amber-50 rounded-md px-2 py-1">
                  <PartyPopper size={12} color="#d97706" />
                  <Text className="text-xs text-amber-600 font-medium">累计领奖 {winStats.totalWins} 次</Text>
                </View>
                <View className="flex flex-row items-center gap-1 bg-amber-50 rounded-md px-2 py-1">
                  <Trophy size={12} color="#d97706" />
                  <Text className="text-xs text-amber-600 font-medium">中免单福利 {winStats.freeMealWins} 次</Text>
                </View>
              </View>

              {/* 门店历史中奖记录（两条一组垂直滚动，年轻活泼风格） */}
              {winners.length > 0 && (
                <View
                  className="mt-3 rounded-2xl px-2 py-2 overflow-hidden"
                  style={{ background: 'linear-gradient(135deg, #FFF0F5 0%, #F3E8FF 50%, #EFF6FF 100%)' }}
                >
                  <Swiper
                    vertical
                    autoplay
                    circular
                    interval={3000}
                    duration={500}
                    className="h-20"
                  >
                    {Array.from({ length: Math.ceil(winners.length / 2) }).map((_, groupIdx) => (
                      <SwiperItem key={groupIdx}>
                        <View className="flex flex-col gap-1">
                          {winners.slice(groupIdx * 2, groupIdx * 2 + 2).map((winner) => (
                            <View
                              key={winner.id}
                              className="flex flex-row items-center gap-2 h-9 bg-white rounded-full px-2 shadow-sm"
                            >
                              <Avatar className="w-5 h-5 shrink-0">
                                {winner.avatar_url && <AvatarImage src={winner.avatar_url} />}
                                <AvatarFallback className="text-xs">{(winner.nick_name || '匿')[0]}</AvatarFallback>
                              </Avatar>
                              <Text className="flex-1 text-xs text-gray-700 truncate">
                                {winner.nick_name || '匿名用户'}
                                <Text className="text-pink-500"> 获得 </Text>
                                {winner.prize_name}
                              </Text>
                              <Text className="text-xs text-gray-400 shrink-0">
                                {winner.created_at?.slice(5, 10)}
                              </Text>
                            </View>
                          ))}
                        </View>
                      </SwiperItem>
                    ))}
                  </Swiper>
                </View>
              )}

              {/* 营业状态 */}
              <View className="flex flex-row items-center gap-2 mt-3">
                <Clock size={14} color="#9ca3af" />
                <Text className={`text-sm ${status.open ? 'text-green-600' : 'text-gray-500'}`}>{status.text}</Text>
              </View>

              {/* 分隔线 + 地址行 */}
              {merchant.address && (
                <View className="mt-3 pt-3 border-t border-gray-100">
                  <View className="flex flex-row items-start gap-2" onClick={handleNavigate}>
                    <MapPin size={16} color="#FF4757" className="mt-1 shrink-0" />
                    <View className="flex-1">
                      <Text className="text-sm text-gray-900 leading-5">{merchant.address}</Text>
                      {!!distanceText && (
                        <Text className="block text-xs text-orange-500 mt-1">{distanceText} · 点击导航到店</Text>
                      )}
                      {!distanceText && locationDenied && !!merchant.latitude && !!merchant.longitude && (
                        <Text
                          className="block text-xs text-blue-500 mt-1"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleEnableLocation()
                          }}
                        >
                          定位未授权 · 点击开启后查看距离
                        </Text>
                      )}
                    </View>
                  </View>

                  {/* 四胶囊快捷操作：导航 / 联系商家 / 预约到店 / 一键连Wi-Fi */}
                  <View className="flex flex-row gap-2 mt-3">
                    <View
                      className="flex-1 flex flex-col items-center gap-1"
                      onClick={handleNavigate}
                    >
                      <View className="w-full h-9 rounded-full bg-white border border-gray-100 flex flex-row items-center justify-center gap-1 btn-spring" hoverClass="btn-spring-hover" hoverStayTime={120}>
                        <Navigation size={13} color="#FF4757" />
                        <Text className="text-xs text-gray-700">导航</Text>
                      </View>
                    </View>
                    {!!merchant.phone && (
                      <View
                        className="flex-1 flex flex-col items-center gap-1"
                        onClick={handleCall}
                      >
                        <View className="w-full h-9 rounded-full bg-white border border-gray-100 flex flex-row items-center justify-center gap-1 btn-spring" hoverClass="btn-spring-hover" hoverStayTime={120}>
                          <Phone size={13} color="#FF4757" />
                          <Text className="text-xs text-gray-700">联系商家</Text>
                        </View>
                      </View>
                    )}
                    <View
                      className="flex-1 flex flex-col items-center gap-1"
                      onClick={handleReserve}
                    >
                      <View className="w-full h-9 rounded-full bg-white border border-gray-100 flex flex-row items-center justify-center gap-1 btn-spring" hoverClass="btn-spring-hover" hoverStayTime={120}>
                        <CalendarCheck size={13} color="#FF4757" />
                        <Text className="text-xs text-gray-700">预约到店</Text>
                      </View>
                    </View>
                    {!!(merchant?.wifi_enabled && merchant?.wifi_ssid) && (
                      <View
                        className="flex-1 flex flex-col items-center gap-1"
                        onClick={() => {
                          console.log('[Merchant] 进入店内WiFi模块', merchant.id)
                          Taro.navigateTo({ url: `/pages/wifi/index?merchantId=${merchant.id}&name=${encodeURIComponent(merchant.name)}` })
                            .catch((e) => console.error('[Merchant] 跳转WiFi页失败', e))
                        }}
                      >
                        <View className="w-full h-9 rounded-full bg-white border border-gray-100 flex flex-row items-center justify-center gap-1 btn-spring" hoverClass="btn-spring-hover" hoverStayTime={120}>
                          <Wifi size={13} color="#FF4757" />
                          <Text className="text-xs text-gray-700">连Wi-Fi</Text>
                        </View>
                      </View>
                    )}
                  </View>
                </View>
              )}
            </View>
          </View>

          {/* M03 双列运营横幅：组队摇好券 + 商家粉丝群（社群营销模块） */}
          <View className="px-4 mt-3 flex flex-row gap-3">
            {teamCouponOn ? (
              <View
                className="relative flex-1 rounded-2xl px-3 py-3 card-anim btn-spring overflow-hidden"
                hoverClass="btn-spring-hover"
                hoverStayTime={0}
                style={{ background: 'linear-gradient(140deg, #FF9EBE 0%, #FF4D6A 48%, #FF8A3D 100%)', boxShadow: '0 10px 24px rgba(255,77,106,0.30), inset 0 1px 0 rgba(255,255,255,0.35)', animationDelay: '80ms' }}
                onClick={() => {
                  Taro.navigateTo({ url: `/pages/team-coupon/index?merchant_id=${merchant.id}` })
                    .catch((e) => console.error('[Merchant] 跳转组队摇券失败', e))
                }}
              >
                <View className="absolute -top-6 -right-4 w-20 h-20 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(255,255,255,0.32) 0%, rgba(255,255,255,0) 70%)' }} />
                <View className="absolute inset-x-0 top-0 h-1/2 pointer-events-none" style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 100%)' }} />
                <View className="relative flex flex-row items-center gap-2">
                  <View className="w-7 h-7 rounded-full flex items-center justify-center" style={{ backgroundColor: 'rgba(255,255,255,0.24)', boxShadow: '0 0 0 3px rgba(255,255,255,0.15)' }}>
                    <Egg size={15} color="#fff" strokeWidth={2.5} />
                  </View>
                  <Text className="text-sm font-black text-white" style={{ textShadow: '0 1px 2px rgba(0,0,0,0.12)' }}>组队摇好券</Text>
                  <View className="px-2 py-1 rounded-full" style={{ backgroundColor: '#FFF3C4', boxShadow: '0 2px 5px rgba(0,0,0,0.12)' }}>
                    <Text className="text-xs font-black" style={{ color: '#B45309', lineHeight: 1 }}>HOT</Text>
                  </View>
                </View>
                <Text className="block text-xs mt-2 font-medium" style={{ color: 'rgba(255,255,255,0.95)', textShadow: '0 1px 2px rgba(0,0,0,0.15)' }}>邀请好友组队 · 完成后摇奖领券</Text>
              </View>
            ) : (
              <View className="relative flex-1 rounded-2xl px-3 py-3 border border-dashed border-gray-200 card-anim overflow-hidden" style={{ backgroundColor: 'rgba(255,255,255,0.7)', animationDelay: '80ms' }}>
                <View className="relative flex flex-row items-center gap-2">
                  <View className="w-7 h-7 rounded-full flex items-center justify-center" style={{ backgroundColor: 'rgba(156,163,175,0.14)' }}>
                    <Egg size={15} color="#9ca3af" strokeWidth={2.5} />
                  </View>
                  <Text className="text-sm font-black text-gray-500">组队摇好券</Text>
                </View>
                <Text className="block text-xs mt-2 text-gray-400">门店活动暂未开启 · 敬请期待</Text>
              </View>
            )}
            <View
              className="relative flex-1 rounded-2xl px-3 py-3 card-anim btn-spring overflow-hidden"
              hoverClass="btn-spring-hover"
              hoverStayTime={0}
              style={{ background: community?.enabled ? 'linear-gradient(140deg, #7CF5C9 0%, #34D399 48%, #22C1A8 100%)' : 'linear-gradient(140deg, #FFB347 0%, #FF6B35 48%, #FF8FB3 100%)', boxShadow: community?.enabled ? '0 10px 24px rgba(52,211,153,0.30), inset 0 1px 0 rgba(255,255,255,0.35)' : '0 10px 24px rgba(255,107,53,0.28), inset 0 1px 0 rgba(255,255,255,0.35)', animationDelay: '140ms' }}
              onClick={handleJoinFanGroup}
            >
              <View className="absolute -top-6 -right-4 w-20 h-20 rounded-full pointer-events-none" style={{ background: 'radial-gradient(circle, rgba(255,255,255,0.32) 0%, rgba(255,255,255,0) 70%)' }} />
              <View className="absolute inset-x-0 top-0 h-1/2 pointer-events-none" style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 100%)' }} />
              <View className="relative flex flex-row items-center gap-2">
                <View className="w-7 h-7 rounded-full flex items-center justify-center" style={{ backgroundColor: 'rgba(255,255,255,0.24)', boxShadow: '0 0 0 3px rgba(255,255,255,0.15)' }}>
                  <UsersRound size={15} color="#fff" strokeWidth={2.5} />
                </View>
                <Text className="text-sm font-black text-white" style={{ textShadow: '0 1px 2px rgba(0,0,0,0.12)' }}>商家粉丝群</Text>
                <View className="px-2 py-1 rounded-full" style={{ backgroundColor: community?.enabled ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.28)', boxShadow: '0 2px 5px rgba(0,0,0,0.10)' }}>
                  <Text className="text-xs font-bold" style={{ color: community?.enabled ? '#0F9F6E' : '#fff', lineHeight: 1 }}>{community?.enabled ? '已开放' : '暂未开放'}</Text>
                </View>
              </View>
              <Text className="block text-xs mt-2 font-medium" style={{ color: 'rgba(255,255,255,0.95)', textShadow: '0 1px 2px rgba(0,0,0,0.15)' }}>{community?.enabled ? (community.title || '进群领福利') : '入群福利 · 暂未开放'}</Text>
            </View>
          </View>

          {/* M04 三列快捷入口：下单抽奖 / 签到领券 / 预约订位 */}
          <View className="px-4 mt-3">
            <View className="bg-white rounded-2xl p-3 shadow-card flex flex-row items-stretch card-anim" style={{ animationDelay: '160ms' }}>
              <View className="flex-1 flex flex-col items-center gap-2 py-1 btn-spring" hoverClass="btn-spring-hover" hoverStayTime={120} onClick={handleScrollToLottery}>
                <View className="w-10 h-10 rounded-full bg-[#FFF0F0] flex items-center justify-center">
                  <ShoppingBag size={18} color="#FF4757" />
                </View>
                <Text className="text-xs font-medium text-gray-700">下单抽奖</Text>
              </View>
              <View className="w-px bg-gray-100 my-2" />
              <View className="flex-1 flex flex-col items-center gap-2 py-1 btn-spring" hoverClass="btn-spring-hover" hoverStayTime={120} onClick={handleCheckinCoupon}>
                <View className="w-10 h-10 rounded-full bg-[#FFF6E9] flex items-center justify-center">
                  <Gift size={18} color="#F59E0B" />
                </View>
                <Text className="text-xs font-medium text-gray-700">签到领券</Text>
              </View>
              <View className="w-px bg-gray-100 my-2" />
              <View className="flex-1 flex flex-col items-center gap-2 py-1 btn-spring" hoverClass="btn-spring-hover" hoverStayTime={120} onClick={handleReserve}>
                <View className="w-10 h-10 rounded-full bg-[#EFF6FF] flex items-center justify-center">
                  <Utensils size={18} color="#3B82F6" />
                </View>
                <Text className="text-xs font-medium text-gray-700">预约订位</Text>
              </View>
            </View>
          </View>

          {/* M05 抽奖主专区：标题图 + 主色描边内卡（奖品横滑）+ 浅底规则条 */}
          <View className="mt-3 mx-5 card-anim" id="lottery-section" style={{ animationDelay: '200ms' }}>
            <View
              className="rounded-2xl p-3 bg-[#FFFCF5] shadow-card"
            >
              {/* 标题行：奖品标题图 + 奖品总数 */}
              <View className="flex flex-row items-center justify-between mb-4 px-1">
                <SmartImage src={prizeTitleImg} mode="widthFix" imgClass="block w-full" style={{ width: '62%' }} placeholderClass="bg-transparent" />
                <View className="flex flex-row items-center gap-1 rounded-full pl-3 pr-2 py-1" style={{ background: 'linear-gradient(135deg, #FFF3E8 0%, #FFE0C7 100%)' }}>
                  <Text className="text-xs font-bold" style={{ color: '#D96B27' }}>共 {prizes.length} 款奖品</Text>
                  <ChevronRight size={13} color="#D96B27" strokeWidth={2.5} />
                </View>
              </View>

              {prizes.length === 0 ? (
                <View className="flex flex-col items-center py-8 rounded-2xl border-2 border-dashed border-[#FFB3B9] bg-white">
                  <Gift size={36} color="rgba(255,71,87,0.5)" />
                  <Text className="block text-sm mt-3" style={{ color: '#9AA0A6' }}>商家正在筹备奖品，敬请期待</Text>
                </View>
              ) : (
                <View className="rounded-2xl border-2 border-[#FF4757] bg-white p-2 overflow-hidden">
                <ScrollView
                  scrollX
                  enhanced
                  showScrollbar={false}
                  className="w-full whitespace-nowrap"
                  style={{ whiteSpace: 'nowrap' }}
                >
                  <View className="flex flex-row gap-2 px-0">
                    {prizes.map((prize, idx) => {
                      const typeMeta = prize.prize_type === 'free_meal'
                        ? { label: '免单福利', badgeBg: 'linear-gradient(135deg, #FF9F2E 0%, #FF7A1A 100%)', badgeColor: '#FFF7E8', cardBg: 'linear-gradient(160deg, #FFE58A 0%, #FFC85A 46%, #FFB34D 100%)', accent: '#F08300', pillBg: '#FFF2C7', arrowBg: '#FFE2A6', arrowColor: '#E88712' }
                        : prize.prize_type === 'coupon'
                          ? { label: '优惠', badgeBg: 'linear-gradient(135deg, #3BC96F 0%, #24B653 100%)', badgeColor: '#F2FFF5', cardBg: 'linear-gradient(160deg, #B8F4B3 0%, #8FE7A8 48%, #78D99C 100%)', accent: '#21B55A', pillBg: '#F0FFD8', arrowBg: '#DDF7CF', arrowColor: '#21A55A' }
                          : { label: '实物', badgeBg: 'linear-gradient(135deg, #FF5A71 0%, #F43F5E 100%)', badgeColor: '#FFF2F4', cardBg: 'linear-gradient(160deg, #FFC1D0 0%, #FF9DAB 50%, #FF8FA5 100%)', accent: '#F04461', pillBg: '#FFE4E8', arrowBg: '#FFDCE2', arrowColor: '#E83A5A' }
                      const probability = Math.max(0, Math.min(100, Number(prize.probability) || 0))
                      return (
                        <View
                          key={prize.id}
                          id={`prize-card-${prize.id}`}
                          className="relative shrink-0 rounded-xl overflow-hidden"
                          style={{ width: '42%', minWidth: '42%', boxShadow: '0 10px 20px rgba(255,128,60,0.12)', animation: `prizeSlideIn 0.5s cubic-bezier(0.22, 1, 0.36, 1) ${idx * 0.08}s both` }}
                          onClick={() => openPrizeHero(prize)}
                        >
                          <View className="relative w-full" style={{ aspectRatio: 0.82 }}>
                            {/* 奖品图：全框铺满，不留边框 */}
                            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
                              {prize.image_url ? (
                                <SmartImage src={prize.image_url} className="w-full h-full" mode="aspectFill" placeholderClass="bg-transparent" />
                              ) : (
                                <View className="w-full h-full flex items-center justify-center" style={{ background: typeMeta.cardBg }}>
                                  <Gift size={48} color="rgba(255,255,255,0.9)" />
                                </View>
                              )}
                            </View>

                            {/* 顶部图层：类型 + 概率胶囊 */}
                            <View className="absolute top-2 left-2 right-2 flex flex-row items-center justify-between">
                              <View className="flex flex-row items-center gap-1 rounded-full pl-1 pr-2 py-1" style={{ background: typeMeta.badgeBg }}>
                                {prize.prize_type === 'free_meal' ? (
                                  <Crown size={13} color="#FFFFFF" strokeWidth={2.4} />
                                ) : prize.prize_type === 'coupon' ? (
                                  <Tag size={13} color="#FFFFFF" strokeWidth={2.4} />
                                ) : (
                                  <Gift size={13} color="#FFFFFF" strokeWidth={2.4} />
                                )}
                                <Text className="text-xs font-bold" style={{ color: typeMeta.badgeColor }}>{typeMeta.label}</Text>
                              </View>
                              <View className="flex flex-row items-center gap-1 rounded-full px-2 py-1" style={{ background: 'rgba(255,255,255,0.94)' }}>
                                <Text className="text-xs font-medium" style={{ color: '#4A4A4A' }}>概率</Text>
                                <Text className="text-sm font-black" style={{ color: typeMeta.accent }}>{probability}%</Text>
                              </View>
                            </View>

                            {/* 底部图层：名称栏（半透明白浮层） */}
                            <View className="absolute left-2 right-2 bottom-2 flex flex-row items-center justify-between rounded-full pl-3 pr-2 py-1" style={{ background: 'rgba(255,255,255,0.96)', boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}>
                              <Text className="text-sm font-bold truncate" style={{ color: '#202124' }}>{prize.name}</Text>
                              <View className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ background: typeMeta.arrowBg }}>
                                <ChevronRight size={12} color={typeMeta.arrowColor} strokeWidth={3} />
                              </View>
                            </View>
                          </View>
                        </View>
                      )
                    })}
                  </View>
                </ScrollView>
                </View>
              )}

              {/* 抽奖规则条：真实服务约定 */}
              <View className="mt-3 rounded-xl px-3 py-2 bg-[#FFF3EE]">
                <View className="flex flex-row items-center gap-2">
                  <Crown size={12} color="#FF4757" strokeWidth={2.5} />
                  <Text className="text-xs text-gray-600">免费参与 · 下单成功自动获得抽奖机会</Text>
                </View>
                <View className="flex flex-row items-center gap-2 mt-1">
                  <Sparkles size={12} color="#FF4757" strokeWidth={2.5} />
                  <Text className="text-xs text-gray-600">结果由系统随机开奖 · 中奖后凭券到店核销</Text>
                </View>
                <View className="flex flex-row items-center gap-2 mt-1">
                  <Ticket size={12} color="#FF4757" strokeWidth={2.5} />
                  <Text className="text-xs text-gray-600">奖品限本店使用 · 有效期以券面为准</Text>
                </View>
              </View>
            </View>
          </View>

          {/* M06 其他套餐 */}
          <View className="px-4 mt-3">
            <View className="bg-white rounded-2xl p-4 shadow-sm card-anim">
              <View className="flex flex-row items-center justify-between">
                <View className="flex flex-row items-center gap-2">
                  <Ticket size={17} color="#FF4757" />
                  <View>
                    <Text className="block text-base font-bold text-gray-900">其他套餐</Text>
                    <Text className="block text-xs text-gray-400 mt-1">更多到店选择</Text>
                  </View>
                </View>
                {packages.length > 0 && (
                  <View
                    className="flex flex-row items-center gap-1"
                    onClick={() => setPackagesExpanded(!packagesExpanded)}
                  >
                    <Text className="text-xs text-[#FF4757] font-medium">{packagesExpanded ? '收起' : '查看全部'}</Text>
                    <ChevronRight size={13} color="#FF4757" style={{ transform: packagesExpanded ? 'rotate(90deg)' : 'none' }} />
                  </View>
                )}
              </View>

              {packages.length === 0 ? (
                <View className="flex flex-col items-center py-10">
                  <Ticket size={40} color="#e5e7eb" />
                  <Text className="block text-sm text-gray-400 mt-3">暂无团购套餐，敬请期待</Text>
                </View>
              ) : packagesExpanded ? (
                <View className="flex flex-col gap-3 mt-3">
                  {packages.map((pkg) => (
                    <View
                      key={pkg.id}
                      className="flex flex-row bg-gray-50 rounded-xl overflow-hidden btn-spring"
                      hoverClass="btn-spring-hover"
                      hoverStayTime={0}
                      onClick={() => handleGoPackage(pkg.id)}
                    >
                      {pkg.cover_image ? (
                        <SmartImage src={pkg.cover_image} className="w-28 h-28 shrink-0 bg-white" mode="aspectFill" />
                      ) : (
                        <View className="w-28 h-28 shrink-0 bg-gradient-to-br from-red-100 to-orange-100 flex items-center justify-center">
                          <Ticket size={30} color="#FF4757" />
                        </View>
                      )}
                      <View className="flex-1 flex flex-col justify-between px-3 py-2 min-w-0">
                        <View>
                          <Text className="block text-base font-semibold text-gray-900 leading-6 overflow-hidden whitespace-nowrap" style={{ textOverflow: 'ellipsis' }}>{pkg.name}</Text>
                          <View className="flex flex-row flex-wrap items-center gap-2 mt-1">
                            {!!pkg.badge && (
                              <Badge className="bg-red-50 text-[#FF4757] border-red-200 rounded-md border">
                                <Text className="text-xs">{pkg.badge}</Text>
                              </Badge>
                            )}
                            {!!pkg.category && (
                              <Text className="text-xs text-gray-400">{pkg.category}</Text>
                            )}
                          </View>
                          {/* 抽奖提示（红色背景） */}
                          <View className="flex flex-row mt-1">
                            <View className="bg-[#FF4757] rounded-full px-3 py-1">
                              <Text className="block text-xs text-white font-semibold">下单抽免单福利</Text>
                            </View>
                          </View>
                        </View>
                        <View className="flex flex-row items-end justify-between mt-2">
                          <View className="flex flex-row items-baseline gap-2">
                            <Text className="text-lg font-bold text-[#FF4757]">¥{formatPrice(pkg.price)}</Text>
                            {!!pkg.original_price && parseFloat(pkg.original_price) > parseFloat(pkg.price) && (
                              <Text className="text-xs text-gray-400 line-through">¥{formatPrice(pkg.original_price)}</Text>
                            )}
                          </View>
                          <View className="flex flex-row items-center gap-1">
                            <Text className="text-xs text-[#FF4757] font-medium">去购买</Text>
                            <ChevronRight size={14} color="#FF4757" />
                          </View>
                        </View>
                      </View>
                    </View>
                  ))}
                </View>
              ) : (
                <ScrollView
                  scrollX
                  enhanced
                  showScrollbar={false}
                  className="w-full whitespace-nowrap mt-3"
                  style={{ whiteSpace: 'nowrap' }}
                >
                  <View className="flex flex-row gap-3">
                    {packages.map((pkg) => (
                      <View
                        key={pkg.id}
                        className="shrink-0 w-40 bg-gray-50 rounded-xl overflow-hidden card-anim btn-spring"
                        hoverClass="btn-spring-hover"
                        hoverStayTime={0}
                        onClick={() => handleGoPackage(pkg.id)}
                      >
                        <View className="w-full h-32 bg-white">
                          {pkg.cover_image ? (
                            <SmartImage src={pkg.cover_image} className="w-full h-full" mode="aspectFill" />
                          ) : (
                            <View className="w-full h-full bg-gradient-to-br from-red-100 to-orange-100 flex items-center justify-center">
                              <Ticket size={30} color="#FF4757" />
                            </View>
                          )}
                        </View>
                        <View className="p-3">
                          <Text className="block text-sm font-semibold text-gray-900" numberOfLines={1}>{pkg.name}</Text>
                          <View className="flex flex-row items-baseline gap-2 mt-2">
                            <Text className="text-base font-bold text-[#FF4757]">¥{formatPrice(pkg.price)}</Text>
                            {!!pkg.original_price && parseFloat(pkg.original_price) > parseFloat(pkg.price) && (
                              <Text className="text-xs text-gray-400 line-through">¥{formatPrice(pkg.original_price)}</Text>
                            )}
                          </View>
                          <View className="flex flex-row items-center justify-between mt-2">
                            <View className="bg-[#FF4757] rounded-full px-3 py-1">
                              <Text className="text-xs text-white font-medium">去购买</Text>
                            </View>
                            {!!pkg.badge && (
                              <Text className="text-xs text-orange-500 font-medium">{pkg.badge}</Text>
                            )}
                          </View>
                        </View>
                      </View>
                    ))}
                  </View>
                </ScrollView>
              )}

              {/* 套餐简评带：服务端暂无点评数据，如实空态 */}
              <View className="mt-3 rounded-xl px-3 py-2 bg-[#FFF8F0]">
                <View className="flex flex-row items-center gap-2">
                  <MessageCircle size={12} color="#D97706" />
                  <Text className="text-xs text-gray-500">暂无点评 · 欢迎到店体验后分享感受</Text>
                </View>
              </View>
            </View>
          </View>

          {/* M07 群友真实反馈 */}
          <View className="px-4 mt-3">
            <View className="bg-white rounded-2xl p-4 shadow-sm card-anim">
              <View className="flex flex-row items-center justify-between">
                <View className="flex flex-row items-center gap-2">
                  <MessageCircle size={17} color="#FF4757" />
                  <Text className="text-base font-bold text-gray-900">群友真实反馈</Text>
                </View>
                <Text
                  className="text-xs text-gray-400"
                  onClick={() => Taro.showToast({ title: '暂无更多评价', icon: 'none' })}
                >查看全部</Text>
              </View>
              {/* 服务端暂无评价数据：保留区块结构 + 空态，不伪造评价 */}
              <View className="mt-4 rounded-xl border border-dashed border-gray-200 bg-gray-50 py-8 flex flex-col items-center">
                <Quote size={24} color="#d1d5db" />
                <Text className="block text-sm text-gray-400 mt-2">暂无评价，到店体验后欢迎分享</Text>
              </View>
            </View>
          </View>

          {/* M08 规则指引 */}
          <View className="px-4 mt-3">
            <View className="bg-white rounded-2xl p-4 shadow-sm card-anim">
              <View className="grid grid-cols-2 gap-3">
                {MERCHANT_RULES.map((rule) => {
                  const RuleIcon = rule.icon
                  return (
                    <View
                      key={rule.key}
                      className="flex flex-row items-center justify-between bg-gray-50 rounded-xl px-3 py-3 btn-spring" hoverClass="btn-spring-hover" hoverStayTime={120}
                      onClick={() => setOpenRule({ title: rule.title, desc: rule.desc })}
                    >
                      <View className="flex flex-row items-center gap-2">
                        <RuleIcon size={15} color="#FF4757" />
                        <Text className="text-sm text-gray-700">{rule.title}</Text>
                      </View>
                      <ChevronRight size={13} color="#d1d5db" />
                    </View>
                  )
                })}
              </View>
              {/* 核销规则长条：真实产品规则 */}
              <View className="mt-3 rounded-xl px-3 py-2 bg-[#FFF6E9] flex flex-row items-start gap-2">
                <ScrollText size={14} color="#D97706" className="mt-1 shrink-0" />
                <Text className="text-xs text-gray-600 leading-5">核销规则：到店出示券码由门店工作人员核销；下单成功即自动获得 1 次抽奖机会，中奖后凭券到店使用。</Text>
              </View>
            </View>
          </View>

          {/* 底部分享引导 */}
          <View className="px-4 mt-3">
            <View className="relative w-full h-12">
              {/* 年轻化大字报贴纸风：橙黄品牌渐变 + 双层描边贴纸感 */}
              <View className="w-full h-12 rounded-full bg-gradient-to-r from-[#FFB347] to-[#FF6B35] flex flex-row items-center justify-center gap-2 shadow-md shadow-orange-300 btn-spring" hoverClass="btn-spring-hover" hoverStayTime={120} style={{ border: '3px solid #FFF6E9' }}>
                <Share2 size={16} color="#FFFFFF" strokeWidth={2.5} />
                <Text className="text-white text-base font-bold tracking-wide">分享好友 一起抽免单福利</Text>
              </View>
              <Button
                openType="share"
                onClick={handleH5Share}
                className="absolute top-0 left-0 w-full h-11 opacity-0"
              >
                <Text className="text-xs">分享</Text>
              </Button>
            </View>
            {/* 生成分享海报 */}
            <View
              className="w-full h-11 mt-2 bg-gradient-to-r from-[#FF6B81] to-[#FF4757] rounded-full flex flex-row items-center justify-center gap-2 btn-spring"
              hoverClass="btn-spring-hover"
              hoverStayTime={0}
              onClick={() => {
                if (!isMiniApp) {
                  Taro.showToast({ title: '请在小程序中生成分享海报', icon: 'none' })
                  return
                }
                setShowPoster(true)
              }}
            >
              <ImagePlus size={15} color="#ffffff" />
              <Text className="text-white text-sm font-medium">生成分享海报（含小程序码）</Text>
            </View>
          </View>

          {/* 分享海报弹层 */}
          <SharePosterModal
            visible={showPoster}
            onClose={() => setShowPoster(false)}
            coverUrl={merchant?.images?.[0] || merchant?.logo || null}
            title={merchant?.name || ''}
            subtitle={merchant?.address || ''}
            pageParams={{ id: String(merchantId), inviter: Taro.getStorageSync('user_id') || '' }}
            page="pages/merchant/index"
          />

          {/* 规则说明弹窗：商家未配置自定义规则时展示通用说明 */}
          <Dialog open={!!openRule} onOpenChange={(open) => { if (!open) setOpenRule(null) }}>
            <DialogContent className="rounded-2xl max-w-sm mx-auto">
              <DialogHeader>
                <DialogTitle className="text-left text-base font-bold text-gray-900">{openRule?.title || '规则说明'}</DialogTitle>
                <DialogDescription className="text-left text-sm text-gray-600 leading-6">
                  {openRule?.desc}
                </DialogDescription>
              </DialogHeader>
            </DialogContent>
          </Dialog>

          {/* 商家粉丝群入群引导弹窗（社群营销模块配置） */}
          <Dialog open={showCommunity} onOpenChange={(open) => { if (!open) setShowCommunity(false) }}>
            <DialogContent className="rounded-2xl max-w-sm mx-auto">
              <DialogHeader>
                <DialogTitle className="text-center text-base font-bold text-gray-900">{community?.title || '加入商家粉丝群'}</DialogTitle>
                <DialogDescription className="text-center text-sm text-gray-600 leading-6">
                  {community?.subtitle || '扫码加入，第一时间获取门店优惠与活动'}
                </DialogDescription>
              </DialogHeader>
              {community?.qrcode_url ? (
                <View className="flex flex-col items-center gap-3 py-3">
                  <View className="rounded-2xl p-2" style={{ backgroundColor: '#fff', boxShadow: '0 8px 20px rgba(0,0,0,0.08)' }}>
                    <Image src={community.qrcode_url} className="w-44 h-44" mode="aspectFit" showMenuByLongpress />
                  </View>
                  <Text className="block text-xs text-gray-400">{community.button_text || '长按识别二维码加店长'}</Text>
                </View>
              ) : (
                <View className="py-6 flex items-center justify-center">
                  <Text className="block text-sm text-gray-400">商家暂未上传群二维码</Text>
                </View>
              )}
            </DialogContent>
          </Dialog>

          {/* 底部文案 */}
          <View className="py-4 text-center">
            <Text className="block text-sm text-gray-400">- 给生活来点小惊喜 -</Text>
          </View>

          {/* 底部占位避免被导航栏遮挡 */}
          <View className="h-20" />
        </View>
      )}
    </View>
      {heroPrize && (
        <PrizeHeroTransition
          prize={heroPrize}
          origin={heroOrigin}
          closing={heroClosing}
          onClose={closePrizeHero}
        />
      )}
    <AppTabBar current="/pages/merchant/index" />
  </>
  )
}
