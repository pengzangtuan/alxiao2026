import { useCallback, useEffect, useState } from 'react'
import { View, Text, Image, ScrollView, Swiper, SwiperItem } from '@tarojs/components'
import Taro, { useRouter, useDidShow } from '@tarojs/taro'
import { Gift, Sparkles, Ticket, Trophy, RotateCcw, ChevronRight, Store, PartyPopper, Zap, ArrowUpRight, Megaphone } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'
import { getNavSafeAreaTop } from '@/lib/utils'
import { TILE_SKINS } from '@/lib/match-game/tiles'

interface PrizeItem {
  id: string
  name: string
  image_url: string | null
  product_name: string | null
  prize_type: string
  stock: number
}

interface MatchGameAd {
  id: string
  title: string
  subtitle: string
  image_url: string | null
  target_url: string
  accent_color: string
  price?: string
  original_price?: string
  sales_count?: number
}

interface DrawResult {
  is_winner: boolean
  mode: 'guaranteed' | 'blindbox'
  is_fallback: boolean
  prize_name: string
  prize_type: string | null
  redemption_code: string
  refund_amount: number
  discount_rate: number
  discount_cap: number
  coupon_min_spend: number
  image_url: string | null
  coupon_id?: string | null
  message?: string
}

export default function MatchGameResultPage() {
  const router = useRouter()
  const sessionId = router.params.sessionId || ''
  const status = router.params.status || 'lost'
  const score = Number(router.params.score || 0)
  const merchantId = Number(router.params.merchantId || 0)
  const merchantName = decodeURIComponent(router.params.merchantName || '门店')
  const level = Number(router.params.level || 0)
  const nextLevel = Number(router.params.nextLevel || 0)
  const levelUp = router.params.levelUp === '1'
  const isMaxLevel = router.params.maxLevel === '1'
  const canDraw = router.params.canDraw !== '0'

  const [guaranteed, setGuaranteed] = useState<PrizeItem[]>([])
  const [blindbox, setBlindbox] = useState<PrizeItem[]>([])
  const [loading, setLoading] = useState(true)
  const [drawing, setDrawing] = useState<'guaranteed' | 'blindbox' | ''>('')
  /** 今日是否还有抽奖机会（抽完或从盲盒页返回后置为 false） */
  const [chanceOpen, setChanceOpen] = useState(true)
  const [result] = useState<DrawResult | null>(null)
  const [ads, setAds] = useState<{ merchant: MatchGameAd[]; platform: MatchGameAd[] }>({ merchant: [], platform: [] })

  const loadAds = useCallback(async () => {
    try {
      const res = await Network.request({ url: `/api/match-game/ads?merchant_id=${merchantId}` })
      console.log('[MatchGame] 广告位响应:', res.data)
      const data = res.data?.data
      setAds({ merchant: data?.merchant || [], platform: data?.platform || [] })
    } catch (error) {
      console.error('[MatchGame] 广告位加载失败:', error)
    }
  }, [merchantId])

  useEffect(() => {
    if (merchantId) loadAds()
  }, [loadAds, merchantId])

  const openAd = (ad: MatchGameAd) => {
    if (!ad.target_url) {
      Taro.showToast({ title: '更多活动内容即将上线', icon: 'none' })
      return
    }
    if (ad.target_url.startsWith('/pages/')) {
      Taro.navigateTo({ url: ad.target_url }).catch(() => Taro.showToast({ title: '该内容暂不可用', icon: 'none' }))
      return
    }
    Taro.setClipboardData({ data: ad.target_url }).then(() => Taro.showToast({ title: '链接已复制', icon: 'none' }))
  }

  const renderAdSection = (items: MatchGameAd[], type: 'merchant' | 'platform') => {
    if (!items.length) return null
    const isMerchant = type === 'merchant'
    return (
      <View className="mt-4">
        <View className="flex flex-row items-center mb-2 px-1">
          {isMerchant ? <Store size={15} color="#FF5A65" /> : <Zap size={15} color="#6D5CFF" />}
          <Text className="block ml-1 font-bold text-[#302A38]" style={{ fontSize: 15 }}>{isMerchant ? '本店福利站' : '平台精选'}</Text>
          <Text className="block ml-auto text-[#A79DAE]" style={{ fontSize: 10 }}>{isMerchant ? merchantName : '更多好玩福利'}</Text>
        </View>
        {isMerchant ? (
          /* 商家团购套餐卡片：图片 + 名称 + 价格 + 箭头 */
          <Swiper className="w-full" style={{ height: 112 }} autoplay={items.length > 1} circular={items.length > 1} interval={4500}>
            {items.map(ad => (
              <SwiperItem key={ad.id}>
                <Card className="border-0 bg-white overflow-hidden" style={{ borderRadius: 18, boxShadow: '0 6px 20px rgba(56,35,72,0.08)' }}>
                  <CardContent className="p-0 relative" onClick={() => openAd(ad)}>
                    <View className="flex flex-row items-center px-3" style={{ height: 112 }}>
                      <View className="overflow-hidden flex items-center justify-center bg-[#FFF1F2]" style={{ width: 86, height: 86, borderRadius: 14 }}>
                        {ad.image_url
                          ? <Image src={ad.image_url} mode="aspectFill" style={{ width: 86, height: 86 }} />
                          : <Gift size={30} color="#FF5A65" />}
                      </View>
                      <View className="flex-1 ml-3">
                        <Text className="block font-bold text-[#302A38]" style={{ fontSize: 15, lineHeight: '20px', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{ad.title}</Text>
                        <View className="flex flex-row items-end mt-2">
                          {ad.price ? (
                            <Text className="block font-bold text-[#FF5A65]" style={{ fontSize: 18 }}>{ad.price}</Text>
                          ) : (
                            <Text className="block text-[#FF5A65]" style={{ fontSize: 12 }}>{ad.subtitle}</Text>
                          )}
                          {ad.original_price ? (
                            <Text className="block ml-2 text-[#A79DAE]" style={{ fontSize: 11, textDecoration: 'line-through' }}>{ad.original_price}</Text>
                          ) : null}
                          <Text className="block ml-auto text-[#A79DAE]" style={{ fontSize: 11 }}>已售 {ad.sales_count ?? 0}</Text>
                        </View>
                      </View>
                      <ArrowUpRight size={20} color="#FF5A65" />
                    </View>
                  </CardContent>
                </Card>
              </SwiperItem>
            ))}
          </Swiper>
        ) : (
          /* 平台（系统）广告：仅显示图片，不显示主副标题 */
          <Swiper className="w-full" style={{ height: 94 }} autoplay={items.length > 1} circular={items.length > 1} interval={4500}>
            {items.map(ad => (
              <SwiperItem key={ad.id}>
                <Card className="border-0 bg-white overflow-hidden" style={{ borderRadius: 18, boxShadow: '0 6px 20px rgba(56,35,72,0.08)' }}>
                  <CardContent className="p-0 relative" onClick={() => openAd(ad)}>
                    {ad.image_url
                      ? <Image src={ad.image_url} mode="aspectFill" className="w-full" style={{ height: 94 }} />
                      : <View className="w-full flex items-center justify-center" style={{ height: 94, background: `linear-gradient(100deg,${ad.accent_color}26,${ad.accent_color}0d)` }}><Megaphone size={24} color={ad.accent_color} /></View>}
                    <Badge className="absolute right-0 top-0 border-0 rounded-none px-2 py-1" style={{ background: ad.accent_color, borderBottomLeftRadius: 10 }}>
                      <Text className="text-white" style={{ fontSize: 9 }}>广告</Text>
                    </Badge>
                  </CardContent>
                </Card>
              </SwiperItem>
            ))}
          </Swiper>
        )}
      </View>
    )
  }

  const loadPool = useCallback(async () => {
    try {
      const userId = (await ensureLogin()) || ''
      const res = await Network.request({
        url: `/api/match-game/merchants/${merchantId}?user_id=${encodeURIComponent(userId)}`,
      })
      console.log('[MatchGame] 奖池响应:', res.data)
      const data = res.data?.data
      setGuaranteed((data?.guaranteed || []).filter((p: PrizeItem) => Number(p.stock) > 0))
      setBlindbox((data?.blindbox || []).filter((p: PrizeItem) => Number(p.stock) > 0))
    } catch (error) {
      console.error('[MatchGame] 奖池加载失败:', error)
    } finally {
      setLoading(false)
    }
  }, [merchantId])

  useEffect(() => {
    // 通关和失败都可能在结算页直接抽奖，因此有门店就加载奖池
    if (merchantId) loadPool()
    else setLoading(false)
  }, [loadPool, merchantId])

  // 从盲盒抽奖页返回时刷新是否还有机会，避免重复开盒
  useDidShow(() => {
    const refreshChance = async () => {
      try {
        const userId = (await ensureLogin()) || ''
        const res = await Network.request({
          url: `/api/match-game/draw-chances?user_id=${encodeURIComponent(userId)}`,
        })
        console.log('[MatchGame] 今日抽奖机会:', res.data)
        setChanceOpen(Boolean(res.data?.data?.canDraw))
      } catch (error) {
        console.error('[MatchGame] 查询抽奖机会失败:', error)
      }
    }
    refreshChance()
  })

  /**
   * 抽奖统一复用系统盲盒（pages/lottery），不单独搭建抽奖页：
   * 携带 sessionId/mode 进入，抽奖由后端 match-game 发放，
   * 结果写入系统抽奖记录（source=match_game，带「游戏」标签）。
   */
  const doDraw = (mode: 'guaranteed' | 'blindbox') => {
    if (drawing) return
    if (!sessionId) {
      Taro.showToast({ title: '缺少对局信息，请回大厅重试', icon: 'none' })
      return
    }
    setDrawing(mode)
    Taro.navigateTo({
      url: `/pages/lottery/index?sessionId=${sessionId}&mode=${mode}&merchantName=${encodeURIComponent(merchantName)}`,
    })
    setTimeout(() => setDrawing(''), 600)
  }

  const won = status === 'won'
  const nextRunLevel = levelUp && !isMaxLevel && nextLevel ? nextLevel : 0
  const playAgainText = won
    ? isMaxLevel
      ? '从第 1 关重新闯'
      : nextRunLevel
        ? `进入第 ${nextRunLevel} 关`
        : '继续闯关'
    : '继续闯关'

  /**
   * 继续下一关不消耗次数（服务端轮次内直接续上）；
   * 失败或五关全通后重新开始，才算新的一次挑战
   */
  const playAgain = () => {
    Taro.redirectTo({
      url: `/pages/match-game/play/index?merchantId=${merchantId}&merchantName=${encodeURIComponent(merchantName)}`,
    })
  }

  const topGuaranteed = guaranteed[0]

  /** 底部两个并列操作：抽奖 / 继续闯关 */
  const drawButtonText = result
    ? '已领取奖品'
    : !chanceOpen
      ? '今日奖品已领'
      : won && isMaxLevel
        ? '领取必得奖品'
        : '抽盲盒奖品'
  const drawButtonEnabled = !result && canDraw && chanceOpen && !drawing

  const handleDrawTap = () => {
    if (result) {
      Taro.showToast({ title: '奖品已经领到啦', icon: 'none' })
      return
    }
    if (!canDraw) {
      Taro.showToast({ title: '今日抽奖机会已用完，明天再来', icon: 'none' })
      return
    }
    if (drawing) return
    if (won && isMaxLevel) {
      if (!topGuaranteed) {
        Taro.showToast({ title: '本店必得奖品已发完', icon: 'none' })
        return
      }
      doDraw('guaranteed')
      return
    }
    if (!blindbox.length) {
      Taro.showToast({ title: '本店盲盒奖品已发完', icon: 'none' })
      return
    }
    doDraw('blindbox')
  }

  return (
    <View
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'linear-gradient(180deg,#FF6E7F 0%,#FF4757 40%,#FFF7F5 40%)',
      }}
    >
      <ScrollView scrollY style={{ flex: 1, height: '100%' }}>
        <View className="px-4 pb-10" style={{ paddingTop: getNavSafeAreaTop() + 8 }}>
          <View className="flex flex-col items-center">
            <View
              className="flex items-center justify-center"
              style={{ width: 76, height: 76, borderRadius: 38, background: 'rgba(255,255,255,0.2)' }}
            >
              {won ? <PartyPopper size={38} color="#FFFFFF" /> : <RotateCcw size={34} color="#FFFFFF" />}
            </View>
            <Text className="block text-white font-bold mt-3" style={{ fontSize: 24 }}>
              {won ? (level ? `第 ${level} 关通关！` : '通关啦！') : `第 ${level || 1} 关失败`}
            </Text>
            <Text className="block text-white mt-1" style={{ fontSize: 13, opacity: 0.92 }}>
              {won
                ? isMaxLevel
                  ? '五关全通，你已是消消乐王者'
                  : nextRunLevel
                    ? `已进入第 ${nextRunLevel} 关 · 续关不消耗次数`
                    : `本局得分 ${score}，快来选你的奖品`
                : '本轮闯关结束，今日可抽一次盲盒'}
            </Text>
          </View>

          {/* 奖励规则提示 */}
          {(won || (status === 'lost' && canDraw)) && !result ? (
            <View className="mt-4 flex flex-row items-center px-3 py-2" style={{ background: '#FFF7E6', borderRadius: 14 }}>
              <Gift size={13} color="#D48806" />
              <Text
                className="block text-[#B07A00] ml-2"
                style={{
                  fontSize: 11,
                  flex: 1,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {!won
                  ? `本轮闯关结束，可用今日抽奖机会抽一次盲盒${canDraw ? '' : '（今日奖品已领）'}`
                  : isMaxLevel
                    ? '五关全通，可直接领取必得奖品'
                    : '第 1-4 关通关获得盲盒抽奖机会，通关第 5 关可直领必得奖品'}
              </Text>
            </View>
          ) : null}

          {/* 领奖入口 */}
          {(won || (status === 'lost' && canDraw)) && !result ? (
            <View className="mt-3">
              {loading ? (
                <View className="bg-white px-4 py-8 flex flex-col items-center" style={{ borderRadius: 22 }}>
                  <Text className="block text-[#9A8F8F]" style={{ fontSize: 12 }}>
                    正在打开奖品箱…
                  </Text>
                </View>
              ) : null}

              {!loading && won && isMaxLevel && topGuaranteed ? (
                <View
                  className="bg-white px-4 py-4 mb-3"
                  style={{ borderRadius: 22, boxShadow: '0 12px 28px rgba(255,71,87,0.16)' }}
                  onClick={() => doDraw('guaranteed')}
                >
                  <View className="flex flex-row items-center">
                    <View
                      className="flex items-center justify-center"
                      style={{ width: 56, height: 56, borderRadius: 18, background: '#FFF1F2' }}
                    >
                      {topGuaranteed.image_url ? (
                        <Image
                          src={topGuaranteed.image_url}
                          mode="aspectFill"
                          style={{ width: 56, height: 56, borderRadius: 18 }}
                        />
                      ) : (
                        <Gift size={26} color="#FF4757" />
                      )}
                    </View>
                    <View className="flex-1 ml-3">
                      <View className="flex flex-row items-center">
                        <View style={{ paddingLeft: 8, paddingRight: 8, paddingTop: 2, paddingBottom: 2, borderRadius: 999, background: '#FF4757' }}>
                          <Text className="block text-white" style={{ fontSize: 10 }}>
                            必得
                          </Text>
                        </View>
                        <Text className="block text-[#3D2B2B] font-semibold ml-2" style={{ fontSize: 15 }}>
                          {topGuaranteed.product_name || topGuaranteed.name}
                        </Text>
                      </View>
                      <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                        五关全通奖励 · 稳稳到手，到店出示券码即可领取
                      </Text>
                    </View>
                    <ChevronRight size={16} color="#FF4757" />
                  </View>
                </View>
              ) : null}

              {!loading && (!won || !isMaxLevel) && blindbox.length ? (
                <View
                  className="bg-white px-4 py-4"
                  style={{ borderRadius: 22, boxShadow: '0 12px 28px rgba(240,138,0,0.16)' }}
                  onClick={() => doDraw('blindbox')}
                >
                  <View className="flex flex-row items-center">
                    <View
                      className="flex items-center justify-center"
                      style={{ width: 56, height: 56, borderRadius: 18, background: '#FFF6E4' }}
                    >
                      <Sparkles size={26} color="#F08A00" />
                    </View>
                    <View className="flex-1 ml-3">
                      <View className="flex flex-row items-center">
                        <View style={{ paddingLeft: 8, paddingRight: 8, paddingTop: 2, paddingBottom: 2, borderRadius: 999, background: '#F08A00' }}>
                          <Text className="block text-white" style={{ fontSize: 10 }}>
                            盲盒
                          </Text>
                        </View>
                        <Text className="block text-[#3D2B2B] font-semibold ml-2" style={{ fontSize: 15 }}>
                          获得 1 次盲盒抽奖机会
                        </Text>
                      </View>
                      <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                        奖池 {blindbox.length} 种 · 通关第 5 关可直领必得奖品
                      </Text>
                    </View>
                    <ChevronRight size={16} color="#F08A00" />
                  </View>
                </View>
              ) : null}

              {!loading && (won && isMaxLevel ? !topGuaranteed : !blindbox.length) ? (
                <View className="bg-white px-4 py-8 flex flex-col items-center" style={{ borderRadius: 22 }}>
                  <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 14 }}>
                    {isMaxLevel ? '必得奖品刚被抢空' : '盲盒奖品刚被抢空'}
                  </Text>
                  <Text className="block text-[#9A8F8F] mt-1 text-center" style={{ fontSize: 12 }}>
                    {isMaxLevel
                      ? '本次奖品池已发完，去其他门店试试或等商家补充'
                      : '本关抽奖资格已记录，去其他门店继续闯关吧'}
                  </Text>
                </View>
              ) : null}

              {drawing ? (
                <Text className="block text-center text-[#9A8F8F] mt-3" style={{ fontSize: 12 }}>
                  {drawing === 'blindbox' ? '正在开盲盒…' : '正在领取…'}
                </Text>
              ) : null}
            </View>
          ) : null}

          {/* 中奖结果 */}
          {result ? (
            <View
              className="bg-white px-4 py-6 mt-6 flex flex-col items-center"
              style={{ borderRadius: 24, boxShadow: '0 16px 36px rgba(255,71,87,0.20)' }}
            >
              {result.is_winner ? (
                <>
                  <Text className="block text-[#FF4757] font-bold" style={{ fontSize: 12 }}>
                    {result.mode === 'blindbox' ? '盲盒开出' : '必得奖品'}
                    {result.is_fallback ? ' · 已自动保底' : ''}
                  </Text>
                  <Text className="block text-[#3D2B2B] font-bold mt-2 text-center" style={{ fontSize: 20 }}>
                    {result.prize_name}
                  </Text>
                  {result.prize_type === 'coupon' ? (
                    <View className="mt-3 flex flex-row items-center">
                      <Ticket size={16} color="#F08A00" />
                      <Text className="block text-[#F08A00] ml-1" style={{ fontSize: 12 }}>
                        {result.discount_rate ? `${result.discount_rate} 折券` : '优惠券'}
                        {result.discount_cap ? `，最高减 ${result.discount_cap} 元` : ''}
                        ，已放入券包
                      </Text>
                    </View>
                  ) : (
                    <View className="w-full mt-4 px-4 py-3" style={{ background: '#FFF7F5', borderRadius: 16 }}>
                      <Text className="block text-[#9A8F8F] text-center" style={{ fontSize: 11 }}>
                        到店核销码
                      </Text>
                      <Text className="block text-[#3D2B2B] font-bold text-center mt-1" style={{ fontSize: 18, letterSpacing: 2 }}>
                        {result.redemption_code || '—'}
                      </Text>
                      <Text className="block text-[#9A8F8F] text-center mt-1" style={{ fontSize: 11 }}>
                        请到「{merchantName}」出示给店员核销
                      </Text>
                    </View>
                  )}
                  <View className="flex flex-row items-center mt-4">
                    {TILE_SKINS.slice(0, 4).map(skin => (
                      <Image key={skin.key} src={skin.image} mode="aspectFit" style={{ width: 26, height: 26, marginLeft: 4 }} />
                    ))}
                  </View>
                </>
              ) : (
                <>
                  <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 15 }}>
                    {result.message || '奖品暂不可用'}
                  </Text>
                </>
              )}

              <View className="w-full mt-5 flex flex-row items-center" style={{ gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Button
                    className="w-full bg-white"
                    style={{ borderRadius: 999, border: '1px solid #F3E7E7' }}
                    onClick={() => Taro.redirectTo({ url: '/pages/match-game/records/index' })}
                  >
                    <View className="flex flex-row items-center justify-center">
                      <Trophy size={14} color="#6B5B5B" />
                      <Text className="block ml-1" style={{ fontSize: 13, color: '#6B5B5B' }}>
                        查看记录
                      </Text>
                    </View>
                  </Button>
                </View>
              </View>
            </View>
          ) : null}

          {/* 未通关 */}
          {!won ? (
            <View className="mt-6">
              <View
                className="bg-white px-4 py-5 flex flex-col items-center"
                style={{ borderRadius: 22, boxShadow: '0 12px 28px rgba(255,71,87,0.14)' }}
              >
                <View className="flex flex-row items-center">
                  {TILE_SKINS.slice(0, 4).map(skin => (
                    <Image key={skin.key} src={skin.image} mode="aspectFit" style={{ width: 34, height: 34, marginLeft: 4 }} />
                  ))}
                </View>
                <Text className="block text-[#3D2B2B] font-semibold mt-3" style={{ fontSize: 15 }}>
                  目标没收集完，本关未通过
                </Text>
                <Text className="block text-[#9A8F8F] mt-1 text-center" style={{ fontSize: 12 }}>
                  回大厅可继续挑战第 {level || 1} 关，也可以用今日抽奖机会抽一次盲盒
                </Text>
              </View>
            </View>
          ) : null}

          {/* 电光双操作：奖励按钮强化高光，闯关按钮强调继续向前的动感 */}
          <View className="mt-5 flex flex-row" style={{ gap: 10 }}>
            <View style={{ flex: 1, borderRadius: 20, padding: 2, background: drawButtonEnabled ? 'linear-gradient(135deg,#FFD166,#FF477E)' : '#E9E1E5', boxShadow: drawButtonEnabled ? '0 8px 22px rgba(255,71,126,0.26)' : 'none' }}>
              <Button
                className="w-full text-white border-0"
                style={{ height: 52, borderRadius: 18, background: drawButtonEnabled ? 'linear-gradient(110deg,#FF9D2E,#FF477E)' : '#E9E1E5' }}
                onClick={handleDrawTap}
              >
                <View className="flex flex-row items-center justify-center">
                  <View className="flex items-center justify-center mr-1" style={{ width: 28, height: 28, borderRadius: 14, background: 'rgba(255,255,255,0.22)' }}>
                    <Gift size={17} color="#FFFFFF" />
                  </View>
                  <Text className="block font-bold" style={{ fontSize: 14, color: drawButtonEnabled ? '#FFFFFF' : '#A598A2' }}>
                    {drawing ? '发放中…' : drawButtonText}
                  </Text>
                </View>
              </Button>
            </View>
            <View style={{ flex: 1, borderRadius: 20, padding: 2, background: 'linear-gradient(135deg,#7C5CFC,#30D5C8)', boxShadow: '0 8px 22px rgba(74,57,157,0.18)' }}>
              <Button className="w-full border-0" style={{ height: 52, borderRadius: 18, background: '#29223E' }} onClick={playAgain}>
                <View className="flex flex-row items-center justify-center">
                  <Zap size={16} color="#65F4D6" />
                  <Text className="block ml-1 font-bold text-white" style={{ fontSize: 14 }}>{playAgainText}</Text>
                  <ChevronRight size={15} color="#B9A8FF" />
                </View>
              </Button>
            </View>
          </View>

          <View
            className="mt-4 flex flex-row items-center justify-center"
            onClick={() => Taro.redirectTo({ url: '/pages/match-game/lobby/index' })}
          >
            <Store size={13} color="#9A8F8F" />
            <Text className="block ml-1" style={{ fontSize: 12, color: '#9A8F8F' }}>
              换一家门店挑战
            </Text>
          </View>

          {renderAdSection(ads.merchant, 'merchant')}
          {renderAdSection(ads.platform, 'platform')}
        </View>
      </ScrollView>
    </View>
  )
}
