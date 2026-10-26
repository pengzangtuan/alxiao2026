import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, ScrollView, Image } from '@tarojs/components'
import Taro, { useDidShow, useRouter, useShareAppMessage } from '@tarojs/taro'
import { ChevronLeft, Sparkles, Clock, Gift, ChevronRight, Trophy, Info, Flame } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'
import { getNavSafeAreaTop } from '@/lib/utils'
import { TILE_SKINS } from '@/lib/match-game/tiles'
import { buildAssistH5Url, buildAssistPath, readCachedUserId } from '@/lib/match-game/share'

interface MerchantItem {
  merchantId: number
  name: string
  logo: string | null
  address: string
  category: string
  remainToday: number
  dailyPlayLimit: number
  runActive: boolean
  runStopped: boolean
  runLevel: number
  /** 奖池暂时无可用奖品（奖品停用/无库存） */
  soldOut?: boolean
  prizeCount: number
  topPrize: { name: string; imageUrl: string | null; guaranteed?: boolean } | null
}

interface LevelItem {
  level: number
  name: string
  rewardTag: string
  moveLimit: number
  colorCount: number
  targetCount: number
  cleared: boolean
  unlocked: boolean
}

interface ProgressInfo {
  maxLevel: number
  maxUnlocked: number
  currentLevel: number
  maxLevelCount: number
  totalClears: number
  levels: LevelItem[]
}

interface LobbyData {
  config: { enabled: boolean; moveLimit: number; colorCount: number; dailyPlayLimit: number }
  balance: { usedToday: number; remainToday: number; dailyPlayLimit: number; bonus: number; maxBonus: number }
  progress: ProgressInfo | null
  list: MerchantItem[]
}

export default function MatchGameLobbyPage() {
  const router = useRouter()
  const [data, setData] = useState<LobbyData | null>(null)
  const [loading, setLoading] = useState(true)
  const [rulesOpen, setRulesOpen] = useState(false)
  // 手动帮好友助力（分享参数丢失时的兜底入口）
  const [assistCodeOpen, setAssistCodeOpen] = useState(false)
  const [assistCodeInput, setAssistCodeInput] = useState('')
  const [assistSubmitting, setAssistSubmitting] = useState(false)
  // 好友助力邀请 token（分享卡片 path 带上它，好友打开后才会真正 +1 次）
  const [shareToken, setShareToken] = useState('')
  // 6 位助力码：分享卡片参数丢失时，好友可在大厅手动输入这个码助力
  const [shareCode, setShareCode] = useState('')
  const [myId, setMyId] = useState(() => readCachedUserId())
  const bonusRef = useRef(0)
  // 分享回调在页面挂载时就已注册（旧闭包读不到 state），因此用 ref 暴露最新值
  const myIdRef = useRef(readCachedUserId())
  const shareTokenRef = useRef('')
  const shareCodeRef = useRef('')
  const assistTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // 入站助力只发一次，避免重复请求
  const inboundRef = useRef(false)

  const load = useCallback(async () => {
    try {
      const uid = (await ensureLogin()) || ''
      setMyId(uid)
      if (uid) myIdRef.current = uid
      const res = await Network.request({
        url: `/api/match-game/merchants?user_id=${encodeURIComponent(uid)}`,
      })
      console.log('[MatchGame] 门店列表响应:', res.data)
      const next = res.data?.data || null
      setData(next)
      bonusRef.current = Number(next?.balance?.bonus) || 0
      // 预取助力邀请：分享卡片需要带上 token，好友打开才能帮他 +1
      try {
        const tokenRes = await Network.request({
          url: '/api/match-game/share-token',
          method: 'POST',
          data: { user_id: uid },
        })
        console.log('[MatchGame] 助力邀请响应:', tokenRes.data)
        if (tokenRes.data?.code === 200 && tokenRes.data?.data?.token) {
          const nextToken = String(tokenRes.data.data.token)
          setShareToken(nextToken)
          shareTokenRef.current = nextToken
          const nextCode = String(tokenRes.data.data.code || '').toUpperCase()
          if (nextCode) {
            setShareCode(nextCode)
            shareCodeRef.current = nextCode
          }
        }
      } catch (tokenError) {
        console.error('[MatchGame] 助力邀请生成失败:', tokenError)
      }
    } catch (error) {
      console.error('[MatchGame] 门店列表加载失败:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  /** 分享后轮询助力进度：好友点开卡片即刻到账，页面上的次数和助力进度同步刷新 */
  const pollAssist = useCallback((prevBonus: number) => {
    if (assistTimerRef.current) clearInterval(assistTimerRef.current)
    let tries = 0
    assistTimerRef.current = setInterval(async () => {
      tries += 1
      if (tries > 20) {
        if (assistTimerRef.current) clearInterval(assistTimerRef.current)
        assistTimerRef.current = null
        return
      }
      try {
        const uid = (await ensureLogin()) || ''
        const res = await Network.request({
          url: `/api/match-game/assist/status?user_id=${encodeURIComponent(uid)}`,
        })
        const bonus = Number(res.data?.data?.bonus) || 0
        console.log('[MatchGame] 助力进度:', res.data?.data)
        if (bonus > prevBonus) {
          if (assistTimerRef.current) clearInterval(assistTimerRef.current)
          assistTimerRef.current = null
          bonusRef.current = bonus
          Taro.showToast({ title: `好友已助力，可玩次数 +${bonus - prevBonus}`, icon: 'none' })
          load()
        }
      } catch (error) {
        console.error('[MatchGame] 助力进度查询失败:', error)
      }
    }, 3000)
  }, [load])

  useEffect(
    () => () => {
      if (assistTimerRef.current) clearInterval(assistTimerRef.current)
      assistTimerRef.current = null
    },
    [],
  )

  /** 好友打开分享卡片（可能落在助力页或大厅）：自动为分享者 +1 次 */
  useEffect(() => {
    const sharerId = String(router.params.sharer_id || '')
    const token = String(router.params.token || '')
    const code = String(router.params.code || '')
    if (inboundRef.current || (!token && !code && !sharerId)) return
    inboundRef.current = true
    const run = async () => {
      try {
        const helperId = (await ensureLogin()) || ''
        if (!helperId || helperId === sharerId) return
        console.log('[MatchGame] 打开分享卡片，发起助力', { token, code, sharerId, helperId })
        const res = await Network.request({
          url: '/api/match-game/assist',
          method: 'POST',
          data: { token, code, sharer_id: sharerId, helper_id: helperId },
        })
        console.log('[MatchGame] 助力响应:', res.data)
        const message = res.data?.data?.message
        if (message) Taro.showToast({ title: message, icon: 'none' })
      } catch (error) {
        console.error('[MatchGame] 助力失败:', error)
      }
    }
    void run()
  }, [router.params.sharer_id, router.params.token, router.params.code])

  useShareAppMessage(() => {
    // 分享即开始轮询：好友点开后本页次数与助力进度自动刷新
    pollAssist(bonusRef.current)
    // 注意：该回调在页面首次挂载时注册，读 state 会拿到初始空值，必须读 ref
    const path = buildAssistPath({
      uid: myIdRef.current,
      token: shareTokenRef.current,
      code: shareCodeRef.current,
    })
    console.log('[MatchGame] 分享卡片 path:', path)
    return {
      title: '帮我助力 +1 次游玩机会，一起挑战消消乐',
      path,
    }
  })

  useDidShow(() => {
    load()
  })

  const env = Taro.getEnv()
  const isMiniApp = env === Taro.ENV_TYPE.WEAPP || env === Taro.ENV_TYPE.TT

  /** H5 无法唤起小程序分享面板，降级为复制助力链接发给好友 */
  const copyAssistLink = () => {
    if (!shareToken && !shareCode) {
      Taro.showToast({ title: '助力邀请生成中，请稍后再试', icon: 'none' })
      return
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const url = buildAssistH5Url(origin, { uid: myId, token: shareToken, code: shareCode })
    console.log('[MatchGame] 复制助力链接:', url)
    Taro.setClipboardData({ data: url })
  }

  /** 复制 6 位助力码：分享参数丢了的兜底方案，好友在大厅输入即可助力 */
  const copyShareCode = () => {
    if (!shareCode) {
      Taro.showToast({ title: '助力码生成中，请稍后再试', icon: 'none' })
      return
    }
    Taro.setClipboardData({ data: shareCode })
  }

  /** 好友手动输入助力码为好友助力 */
  const submitAssistCode = async () => {
    const code = assistCodeInput.trim().toUpperCase()
    if (code.length < 4) {
      Taro.showToast({ title: '请输入 6 位助力码', icon: 'none' })
      return
    }
    setAssistSubmitting(true)
    try {
      const helperId = (await ensureLogin()) || ''
      console.log('[MatchGame] 手动助力提交:', { code, helperId })
      const res = await Network.request({
        url: '/api/match-game/assist',
        method: 'POST',
        data: { code, helper_id: helperId },
      })
      console.log('[MatchGame] 手动助力响应:', res.data)
      const payload = res.data?.data
      Taro.showToast({ title: payload?.message || '助力已提交', icon: 'none' })
      setAssistCodeOpen(false)
      setAssistCodeInput('')
      load()
    } catch (error) {
      console.error('[MatchGame] 手动助力失败:', error)
    } finally {
      setAssistSubmitting(false)
    }
  }

  const startGame = (merchant: MerchantItem) => {
    if (!data?.config.enabled) {
      Taro.showToast({ title: '活动暂未开启', icon: 'none' })
      return
    }
    if (merchant.soldOut) {
      Taro.showToast({ title: '该门店奖品补货中，先看看其他门店', icon: 'none' })
      return
    }
    if (!merchant.runActive && merchant.remainToday <= 0) {
      Taro.showToast({ title: '今日次数已用完，明天再来', icon: 'none' })
      return
    }
    Taro.navigateTo({
      url: `/pages/match-game/play/index?merchantId=${merchant.merchantId}&merchantName=${encodeURIComponent(
        merchant.name,
      )}`,
    })
  }

  return (
    <View className="min-h-screen bg-[#FFF7F5]">
      {/* 头部 */}
      <View
        className="px-4 pb-16"
        style={{
          paddingTop: getNavSafeAreaTop(),
          background: 'linear-gradient(160deg,#FF7A6B 0%,#FF4757 55%,#F0323F 100%)',
          borderBottomLeftRadius: 26,
          borderBottomRightRadius: 26,
        }}
      >
        <View className="flex flex-row items-center" style={{ height: 36 }}>
          <View
            className="flex items-center justify-center"
            style={{ width: 36, height: 36 }}
            onClick={() => Taro.navigateBack()}
          >
            <ChevronLeft size={22} color="#FFFFFF" />
          </View>
          <Text className="block text-white font-semibold flex-1 text-center" style={{ fontSize: 16 }}>
            团子消消乐
          </Text>
          <View
            className="flex items-center justify-center"
            style={{ width: 36, height: 36 }}
            onClick={() => setRulesOpen(true)}
          >
            <Info size={20} color="#FFFFFF" />
          </View>
        </View>

        <View className="mt-4">
          <Text className="block text-white font-bold" style={{ fontSize: 26, lineHeight: '34px' }}>
            消完团子 赢霸王餐
          </Text>
          <Text className="block text-white mt-1" style={{ fontSize: 13, opacity: 0.9 }}>
            限步通关 · 第 5 关直领必得奖品
          </Text>
        </View>

        <View className="flex flex-row mt-4">
          <View
            className="flex flex-col items-center justify-center mr-2"
            style={{
              flex: 1,
              padding: '10px 0',
              borderRadius: 16,
              background: 'rgba(255,255,255,0.18)',
              border: '1px solid rgba(255,255,255,0.28)',
            }}
          >
            <Text className="block text-white font-bold" style={{ fontSize: 20 }}>
              {data?.balance.remainToday ?? 0}
            </Text>
            <Text className="block text-white" style={{ fontSize: 11, opacity: 0.9 }}>
              今日剩余次数
            </Text>
          </View>
          <View
            className="flex flex-col items-center justify-center ml-2"
            style={{
              flex: 1,
              padding: '10px 0',
              borderRadius: 16,
              background: 'rgba(255,255,255,0.18)',
              border: '1px solid rgba(255,255,255,0.28)',
            }}
          >
            <Text className="block text-white font-bold" style={{ fontSize: 20 }}>
              {data?.list.filter(m => !m.soldOut).length ?? 0}
            </Text>
            <Text className="block text-white" style={{ fontSize: 11, opacity: 0.9 }}>
              可玩门店
            </Text>
          </View>
        </View>
      </View>

      <ScrollView scrollY className="flex-1" style={{ marginTop: -44 }}>
        <View className="px-4 pb-24">
          {/* 消消乐方块预览 */}
          <View
            className="bg-white flex flex-row items-center justify-between px-4 py-3"
            style={{ borderRadius: 20, boxShadow: '0 10px 24px rgba(255,71,87,0.14)' }}
          >
            <View className="flex flex-row items-center" style={{ flex: 1, overflow: 'hidden', minWidth: 0 }}>
              <Flame size={18} color="#FF4757" />
              <Text
                className="block text-[#3D2B2B] font-semibold ml-2"
                style={{
                  fontSize: 14,
                  flex: 1,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                交换相邻团子，三连即消除
              </Text>
            </View>
            <View className="flex flex-row items-center" style={{ flexShrink: 0 }}>
              {TILE_SKINS.slice(0, data?.config.colorCount || 4).map(skin => (
                <Image
                  key={skin.key}
                  src={skin.image}
                  mode="aspectFit"
                  style={{ width: 24, height: 24, borderRadius: 8, marginLeft: 4 }}
                />
              ))}
            </View>
          </View>

          {/* 闯关进度：一轮从第 1 关打起，过关免费续关 */}
          {data?.progress ? (
            <View
              className="bg-white px-4 py-4 mt-3"
              style={{ borderRadius: 20, boxShadow: '0 10px 24px rgba(255,71,87,0.10)' }}
            >
              <View className="flex flex-row items-center justify-between">
                <View className="flex flex-row items-center">
                  <Sparkles size={16} color="#FF4757" />
                  <Text className="block text-[#3D2B2B] font-bold ml-2" style={{ fontSize: 15 }}>
                    闯关进度
                  </Text>
                </View>
                <Text className="block text-[#9A8F8F]" style={{ fontSize: 11 }}>
                  最高通关 {data.progress.maxLevel}/{data.progress.maxLevelCount}
                </Text>
              </View>
              <View className="flex flex-row items-start justify-between mt-3">
                {data.progress.levels.map(item => (
                  <View key={item.level} className="flex flex-col items-center" style={{ flex: 1 }}>
                    <View
                      className="flex items-center justify-center"
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: 16,
                        background: item.cleared
                          ? 'linear-gradient(135deg,#FFD86E 0%,#FF9F1C 100%)'
                          : '#F2ECEC',
                      }}
                    >
                      <Text
                        className="block font-bold"
                        style={{ fontSize: 13, color: item.cleared ? '#FFFFFF' : '#B9AEAE' }}
                      >
                        {item.cleared ? '✓' : item.level}
                      </Text>
                    </View>
                    <Text
                      className="block mt-1"
                      style={{ fontSize: 10, color: item.cleared ? '#6B5B5B' : '#B9AEAE' }}
                    >
                      {item.name}
                    </Text>
                  </View>
                ))}
              </View>
              <Text
                className="block text-[#9A8F8F] mt-2"
                style={{
                  fontSize: 11,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                过关免次数续关 · 失败可重试或结束本轮去抽盲盒
              </Text>
              <View
                className="flex flex-row items-center justify-between mt-3"
                style={{ background: '#FFF7E6', borderRadius: 12, padding: '7px 10px' }}
              >
                <Text className="block text-[#B07A00]" style={{ fontSize: 11 }}>
                  今日可玩 {data.balance.remainToday} 次 · 好友助力 {data.balance.bonus}/{data.balance.maxBonus}
                </Text>
                {data.balance.bonus >= data.balance.maxBonus ? (
                  <Text className="block text-[#B9AEAE] font-semibold" style={{ fontSize: 11 }}>
                    今日助力已满
                  </Text>
                ) : isMiniApp ? (
                  <Button
                    openType="share"
                    size="sm"
                    className="bg-[#FF8A3D]"
                    onClick={() => {
                      // 分享 path 依赖 uid/token，未就绪时先预热，保证卡片带参数
                      if (!myIdRef.current) void load()
                    }}
                    style={{ borderRadius: 999, height: 26, paddingLeft: 12, paddingRight: 12 }}
                  >
                    <Text className="block text-white font-semibold" style={{ fontSize: 11 }}>
                      邀请好友助力 +1
                    </Text>
                  </Button>
                ) : (
                  <View
                    style={{ background: '#FF8A3D', borderRadius: 999, padding: '4px 12px' }}
                    onClick={copyAssistLink}
                  >
                    <Text className="block text-white font-semibold" style={{ fontSize: 11 }}>
                      复制助力链接
                    </Text>
                  </View>
                )}
              </View>

            </View>
          ) : null}

          {/* 助力码兜底：分享卡片的参数万一丢失，好友在大厅输入这 6 位码也能助力 */}
          <View
            className="flex flex-row items-center justify-between mt-3"
            style={{ background: '#FFFBF0', borderRadius: 12, padding: '8px 12px' }}
          >
            <View className="flex flex-row items-center" onClick={copyShareCode}>
              <Text className="block text-[#B07A00]" style={{ fontSize: 11 }}>
                我的助力码
              </Text>
              <View style={{ background: '#FFF1E6', borderRadius: 6, padding: '2px 8px', marginLeft: 4 }}>
                <Text className="block font-bold text-[#B07A00]" style={{ fontSize: 12, letterSpacing: 1 }}>
                  {shareCode || '------'}
                </Text>
              </View>
              <Text className="block text-[#B9AEAE] ml-1" style={{ fontSize: 10 }}>
                点我复制
              </Text>
            </View>
            <Text
              className="block text-[#FF8A3D]"
              style={{ fontSize: 11 }}
              onClick={() => setAssistCodeOpen(true)}
            >
              帮好友助力 ›
            </Text>
          </View>

          {/* 门店列表 */}
          <View className="flex flex-row items-center justify-between mt-5 mb-3">
            <Text className="block text-[#3D2B2B] font-bold" style={{ fontSize: 17 }}>
              选择门店开玩
            </Text>
            <View className="flex flex-row items-center" onClick={() => Taro.navigateTo({ url: '/pages/match-game/records/index' })}>
              <Trophy size={14} color="#FF8A3D" />
              <Text className="block text-[#FF8A3D] ml-1" style={{ fontSize: 12 }}>
                我的记录
              </Text>
              <ChevronRight size={12} color="#FF8A3D" />
            </View>
          </View>

          {loading ? (
            <View className="bg-white px-4 py-10 flex flex-col items-center" style={{ borderRadius: 20 }}>
              <Text className="block text-[#9A8F8F]" style={{ fontSize: 13 }}>
                正在加载门店…
              </Text>
            </View>
          ) : null}

          {!loading && (data?.list.length || 0) === 0 ? (
            <View className="bg-white px-6 py-10 flex flex-col items-center" style={{ borderRadius: 20 }}>
              <View
                className="flex items-center justify-center mb-3"
                style={{ width: 64, height: 64, borderRadius: 32, background: '#FFF1F2' }}
              >
                <Gift size={28} color="#FF4757" />
              </View>
              <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 15 }}>
                暂时还没有门店开启活动
              </Text>
              <Text className="block text-[#9A8F8F] mt-1 text-center" style={{ fontSize: 12 }}>
                商家报名并通过审核后会出现在这里，先去逛逛其他玩法吧
              </Text>
            </View>
          ) : null}

          {(data?.list || []).map(merchant => (
            <View
              key={merchant.merchantId}
              className="bg-white px-4 py-4 mb-3"
              style={{ borderRadius: 20, boxShadow: '0 8px 20px rgba(61,43,43,0.06)' }}
            >
              <View className="flex flex-row items-center">
                <Image
                  src={merchant.logo || TILE_SKINS[0].image}
                  mode="aspectFill"
                  style={{ width: 52, height: 52, borderRadius: 16, background: '#FFF1F2' }}
                />
                <View className="flex-1 ml-3">
                  <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 15 }}>
                    {merchant.name}
                  </Text>
                </View>
                <View
                  style={{
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingTop: 6,
                    paddingBottom: 6,
                    borderRadius: 999,
                    background:
                      merchant.runActive || merchant.runStopped
                        ? '#FFF7E6'
                        : merchant.remainToday > 0
                          ? '#FFF1F2'
                          : '#F4F4F5',
                  }}
                >
                  <Text
                    className="block"
                    style={{
                      fontSize: 11,
                      color:
                        merchant.soldOut
                          ? '#A1A1AA'
                          : merchant.runActive || merchant.runStopped
                            ? '#D48806'
                            : merchant.remainToday > 0
                              ? '#FF4757'
                              : '#A1A1AA',
                    }}
                  >
                    {merchant.soldOut
                      ? '奖品补货中'
                      : merchant.runActive
                        ? `续关免费 · 第 ${merchant.runLevel} 关`
                        : merchant.runStopped
                          ? `待继续 · 第 ${merchant.runLevel} 关`
                          : merchant.remainToday > 0
                            ? `今日还可玩 ${merchant.remainToday} 次`
                            : '今日次数已用完'}
                  </Text>
                </View>
              </View>

              {/* 奖品亮点：把该店最有吸引力的奖品单独标出来，吸引玩家进店开玩 */}
              <View
                className="flex flex-row items-center mt-3"
                style={{ background: '#FFF7F8', borderRadius: 12, padding: '6px 10px', overflow: 'hidden' }}
              >
                {merchant.topPrize?.imageUrl ? (
                  <Image
                    src={merchant.topPrize.imageUrl}
                    mode="aspectFill"
                    style={{ width: 18, height: 18, borderRadius: 5, flexShrink: 0 }}
                  />
                ) : (
                  <Gift size={13} color="#FF4757" />
                )}
                <View
                  style={{
                    background: merchant.topPrize?.guaranteed ? '#FF4757' : '#FFE1E5',
                    borderRadius: 5,
                    padding: '1px 5px',
                    marginLeft: 5,
                    flexShrink: 0,
                  }}
                >
                  <Text
                    className="block font-semibold"
                    style={{ fontSize: 9, color: merchant.topPrize?.guaranteed ? '#FFFFFF' : '#B4433D' }}
                  >
                    {merchant.topPrize?.guaranteed ? '通关必得' : '盲盒可抽'}
                  </Text>
                </View>
                <Text
                  className="block ml-1 font-semibold text-[#B4433D]"
                  style={{
                    fontSize: 12,
                    flexShrink: 1,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {merchant.topPrize?.name || '神秘大奖'}
                </Text>
                <Text
                  className="block text-[#C9A9A9] ml-1"
                  style={{ fontSize: 10, flexShrink: 0, whiteSpace: 'nowrap' }}
                >
                  等 {merchant.prizeCount} 种奖品
                </Text>
              </View>

              <View className="flex flex-row items-center mt-3">
                <View className="flex flex-row items-center flex-1">
                  <Clock size={12} color="#B9AEAE" />
                  <Text className="block text-[#B9AEAE] ml-1" style={{ fontSize: 11 }}>
                    {merchant.address || '到店出示券码领取'}
                  </Text>
                </View>
                <View
                  className="flex items-center justify-center"
                  style={{
                    paddingLeft: 18,
                    paddingRight: 18,
                    paddingTop: 8,
                    paddingBottom: 8,
                    borderRadius: 999,
                    background:
                      !merchant.soldOut && (merchant.runActive || merchant.remainToday > 0)
                        ? 'linear-gradient(135deg,#FF9A6B 0%,#FF4757 100%)'
                        : '#E9E4E4',
                  }}
                  onClick={() => startGame(merchant)}
                >
                  <Text className="block text-white font-semibold" style={{ fontSize: 13 }}>
                    {merchant.soldOut
                      ? '暂不可玩'
                      : merchant.runActive
                        ? `继续第 ${merchant.runLevel} 关`
                        : merchant.runStopped
                          ? `重试第 ${merchant.runLevel} 关`
                          : '开始闯关'}
                  </Text>
                </View>
              </View>
            </View>
          ))}

          {/* 玩法说明 */}
          <View className="bg-white px-4 py-4 mt-2" style={{ borderRadius: 20 }}>
            <View className="flex flex-row items-center mb-3">
              <Sparkles size={16} color="#FF4757" />
              <Text className="block text-[#3D2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
                三步就能赢
              </Text>
            </View>
            {[
              '选一家门店开始挑战，消耗 1 次今日机会',
              '限步数内交换相邻团子，三连即消除、连锁有加成',
              '达成收集目标即通关，过关得盲盒抽奖机会'
            ].map((text, index) => (
              <View key={text} className="flex flex-row items-start mb-2">
                <View
                  className="flex items-center justify-center"
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: 9,
                    background: index === 0 ? '#FF4757' : '#FFE7E9',
                    marginTop: 1,
                  }}
                >
                  <Text
                    className="block font-bold"
                    style={{ fontSize: 10, color: index === 0 ? '#FFFFFF' : '#FF4757' }}
                  >
                    {index + 1}
                  </Text>
                </View>
                <Text className="block text-[#6B5B5B] ml-2 flex-1" style={{ fontSize: 12, lineHeight: '20px' }}>
                  {text}
                </Text>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>

      <Dialog open={rulesOpen} onOpenChange={setRulesOpen}>
        <DialogContent className="bg-white" style={{ borderRadius: 24, width: '86%' }}>
          <Text className="block text-[#3D2B2B] font-bold text-center" style={{ fontSize: 17 }}>
            消消乐活动规则
          </Text>
          <View className="mt-3">
            {[
              `每人每天最多挑战 ${data?.config.dailyPlayLimit || 3} 次，单店次数由商家配置`,
              '达成收集目标即通关，过关直接进入下一关、不消耗次数',
              '某一关失败可以继续挑战这一关，也可以结束本轮去抽盲盒',
              '每天最多领 1 次奖：前 4 关通关抽盲盒，第 5 关通关直领必得奖品',
              '次数用完后点「邀请好友助力」，好友打开分享卡片即为你 +1 次，每天最多 +3 次',
              '奖品需到店出示券码核销，优惠券自动进入券包'
            ].map(text => (
              <View key={text} className="flex flex-row items-start mb-2">
                <View style={{ width: 5, height: 5, borderRadius: 3, background: '#FF4757', marginTop: 7 }} />
                <Text className="block text-[#6B5B5B] ml-2 flex-1" style={{ fontSize: 12, lineHeight: '19px' }}>
                  {text}
                </Text>
              </View>
            ))}
          </View>
          <Button className="w-full mt-2 bg-[#FF4757] text-white" style={{ borderRadius: 999 }} onClick={() => setRulesOpen(false)}>
            <Text className="block text-white" style={{ fontSize: 14 }}>
              知道啦
            </Text>
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={assistCodeOpen} onOpenChange={setAssistCodeOpen}>
        <DialogContent className="bg-white" style={{ borderRadius: 24, width: '86%' }}>
          <Text className="block text-[#3D2B2B] font-bold text-center" style={{ fontSize: 17 }}>
            帮好友助力
          </Text>
          <Text className="block text-[#9A8F8F] text-center mt-1" style={{ fontSize: 11 }}>
            输入好友在大厅看到的 6 位助力码，好友可多得 1 次游玩机会
          </Text>
          <View style={{ background: '#F7F3F2', borderRadius: 14, padding: '4px 14px', marginTop: 12 }}>
            <Input
              className="border-0 bg-transparent h-10"
              value={assistCodeInput}
              placeholder="请输入 6 位助力码"
              maxlength={8}
              style={{ fontSize: '15px', textAlign: 'center', letterSpacing: '2px' }}
              onInput={e => setAssistCodeInput(String(e.detail.value || '').toUpperCase())}
            />
          </View>
          <Button
            className="w-full mt-3 bg-[#FF4757] text-white"
            style={{ borderRadius: 999 }}
            disabled={assistSubmitting}
            onClick={submitAssistCode}
          >
            <Text className="block text-white" style={{ fontSize: 14 }}>
              {assistSubmitting ? '提交中…' : '确认助力'}
            </Text>
          </Button>
          <Text
            className="block text-[#9A8F8F] text-center mt-2"
            style={{ fontSize: 11 }}
            onClick={() => setAssistCodeOpen(false)}
          >
            取消
          </Text>
        </DialogContent>
      </Dialog>
    </View>
  )
}
