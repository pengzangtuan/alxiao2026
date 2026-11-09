import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, ScrollView, Image } from '@tarojs/components'
import Taro, { useDidShow, useLoad, useRouter, useShareAppMessage } from '@tarojs/taro'
import { ChevronLeft, Sparkles, Clock, Gift, ChevronRight, Trophy, Info, Flame } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Network } from '@/network'
import { getNavSafeAreaTop } from '@/lib/utils'
import { TILE_SKINS } from '@/lib/match-game/tiles'
import { buildAssistH5Url, buildAssistPath, readCachedUserId, saveShareToken, getCachedShareToken, getPendingShareParams, clearShareToken } from '@/lib/match-game/share'
import { isLocalAuthed, requireLoginAuth, readLocalSession } from '@/lib/auth/session'
import { goLoginPage } from '@/utils/login-redirect'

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
  /** 未登录拦截态：整页替换为登录引导，杜绝未登录进入游戏 */
  const [needLogin, setNeedLogin] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
  // 好友助力邀请 token（分享卡片 path 带上它，好友打开后才会真正 +1 次）
  const [shareToken, setShareToken] = useState('')
  const [myId, setMyId] = useState(() => readCachedUserId())
  /** 邀请链接是否已就绪：就绪后分享按钮才允许直接唤起转发面板，避免分享出无参数卡片 */
  const [shareReady, setShareReady] = useState(false)
  /** 预生成的分享路径，回调里直接取用，杜绝分享时参数还没准备好的情况 */
  const sharePathRef = useRef('')
  const shareParamsRef = useRef<{ token: string; sharerId: string }>({ token: '', sharerId: '' })
  // 分享回调在页面挂载时就已注册（旧闭包读不到 state），因此用 ref 暴露最新值
  const myIdRef = useRef(readCachedUserId())
  const shareTokenRef = useRef(getCachedShareToken())
  const assistTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // 入站助力只发一次，避免重复请求
  const inboundRef = useRef(false)
  // 分享待领取标记：微信 onShareAppMessage 在点击转发按钮时就触发（不代表已转发成功），
  // 因此这里只打标记，等分享面板关闭、页面重新可见（useDidShow）后再发放奖励
  const pendingShareRewardRef = useRef(false)

  /** 根据分享参数决定登录后的回跳目标：带助力参数回助力页，否则回大厅 */
  const buildLoginRedirect = useCallback(() => {
    const { token, sharerId } = shareParamsRef.current
    if (token || sharerId) {
      const query = [
        token ? `token=${encodeURIComponent(token)}` : '',
        sharerId ? `sharer_id=${encodeURIComponent(sharerId)}` : '',
      ].filter(Boolean).join('&')
      return `/pages/match-game/assist/index${query ? `?${query}` : ''}`
    }
    return '/pages/match-game/lobby/index'
  }, [])

  const load = useCallback(async () => {
    let uid = ''
    // 未登录不能玩：不加载任何游戏数据，也不创建静默游客账号
    if (!isLocalAuthed()) {
      console.log('[MatchGame] 未登录，跳过大厅加载')
      setNeedLogin(true)
      setLoading(false)
      // 异步后端校验 + 跳转登录页（防抖），回跳目标随助力参数动态决定
      requireLoginAuth({ redirectTo: buildLoginRedirect() })
      return
    }
    try {
      uid = readLocalSession().userId
      setMyId(uid)
      if (uid) myIdRef.current = uid
      const res = await Network.request({
        url: `/api/match-game/merchants?user_id=${encodeURIComponent(uid)}`,
      })
      console.log('[MatchGame] 门店列表响应:', res.data)
      const next = res.data?.data || null
      setData(next)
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
          saveShareToken(nextToken)
        }
      } catch (tokenError) {
        console.error('[MatchGame] 助力邀请生成失败:', tokenError)
      }
    } catch (error) {
      console.error('[MatchGame] 门店列表加载失败:', error)
    } finally {
      // 预生成分享路径：即使门店列表或 token 接口异常，也保证只要拿到 uid 就能分享出带参卡片
      const finalUid = String(uid || myIdRef.current || readCachedUserId())
      const finalToken = shareTokenRef.current || getCachedShareToken()
      if (finalUid || finalToken) {
        sharePathRef.current = buildAssistPath({ uid: finalUid, token: finalToken })
        setShareReady(true)
        console.log('[MatchGame] 邀请链接已就绪:', sharePathRef.current)
      }
      setLoading(false)
    }
  }, [buildLoginRedirect])

  /** 分享成功后领取奖励：好友无需点进，仅校验真的分享了出去（每次分享 +1，每天上限 3 次） */
  const claimShareReward = useCallback(async () => {
    const uid = myIdRef.current || readCachedUserId()
    if (!uid) return
    try {
      const res = await Network.request({
        url: '/api/match-game/share-reward',
        method: 'POST',
        data: { user_id: uid },
      })
      console.log('[MatchGame] 分享奖励响应:', res.data)
      const rewardData = res.data?.data
      if (rewardData?.added) {
        Taro.showToast({ title: '分享成功，可玩次数 +1', icon: 'none' })
      } else if (rewardData?.reason === 'full') {
        Taro.showToast({ title: '今日分享奖励已领满', icon: 'none' })
      } else if (rewardData?.reason === 'repeat') {
        Taro.showToast({ title: rewardData?.message || '操作太快了，请稍后再分享', icon: 'none' })
      }
      load()
    } catch (error) {
      console.error('[MatchGame] 分享奖励领取失败:', error)
      Taro.showToast({ title: '分享次数领取失败，请稍后重试', icon: 'none' })
    }
  }, [load])

  useEffect(
    () => () => {
      if (assistTimerRef.current) clearInterval(assistTimerRef.current)
      assistTimerRef.current = null
    },
    [],
  )

  /**
   * 从分享卡片进入大厅（带 token / sharer_id）时不再自动助力，
   * 统一跳到助力页，由用户检查登录后手动点击「为好友助力」完成。
   */
  const gotoAssist = useCallback((token: string, sharerId: string) => {
    if (inboundRef.current || (!token && !sharerId)) return false
    inboundRef.current = true
    const query = [
      token ? `token=${encodeURIComponent(token)}` : '',
      sharerId ? `sharer_id=${encodeURIComponent(sharerId)}` : '',
    ].filter(Boolean).join('&')
    console.log('[MatchGame] 识别到助力参数，跳转助力页:', query)
    Taro.redirectTo({ url: `/pages/match-game/assist/index?${query}` }).catch((error) => {
      console.error('[MatchGame] 跳转助力页失败:', error)
    })
    return true
  }, [])

  /** 合并四处参数来源：onLoad options、getEnterOptionsSync（冷启动）、useRouter、页面实例 router */
  const applyShareParams = useCallback(
    (options?: Record<string, unknown>) => {
      let enterQuery: Record<string, unknown> = {}
      try {
        const enter = (Taro as unknown as { getEnterOptionsSync?: () => { query?: Record<string, unknown> } })?.getEnterOptionsSync?.()
        enterQuery = enter?.query || {}
      } catch (error) {
        console.warn('[MatchGame] 读取启动参数失败:', error)
      }
      let instanceQuery: Record<string, unknown> = {}
      try {
        const inst = Taro.getCurrentInstance()
        instanceQuery = (inst?.router?.params || {}) as Record<string, unknown>
      } catch (error) {
        console.warn('[MatchGame] 读取页面实例参数失败:', error)
      }
      const merged = { ...enterQuery, ...instanceQuery, ...(router.params || {}), ...(options || {}) }
      let token = String(merged.token || '')
      let sharerId = String(merged.sharer_id || '')
      // 最后兜底：app.tsx 在 onLaunch/onShow 暂存的分享参数（分包首次加载 query 易丢）
      if (!token && !sharerId) {
        const pending = getPendingShareParams()
        token = pending.token
        sharerId = pending.sharerId
        if (token || sharerId) console.log('[MatchGame] 使用启动暂存参数兜底:', pending)
      }
      console.log('[MatchGame] 分享参数合并结果:', { token, sharerId, merged })
      if (!token && !sharerId) return
      shareParamsRef.current = { token, sharerId }
      console.log('[MatchGame] 分享参数已记录，等待登录检查后跳转助力页')
    },
    [router.params]
  )

  // 首次进入/分享卡片冷启动：onLoad 必然带 query，优先从这里取参数
  useLoad((options) => applyShareParams(options as Record<string, unknown>))

  // 兜底：冷启动时 onLoad 与进入参数可能不同步，等首帧渲染后再合并校验一次
  // 用 setTimeout 延后，避免小程序页面栈尚未就绪时 redirectTo 被忽略
  useEffect(() => {
    applyShareParams()
    const timer = setTimeout(() => applyShareParams(), 300)
    return () => clearTimeout(timer)
  }, [applyShareParams])

  useShareAppMessage(() => {
    // 注意：微信 onShareAppMessage 在用户点击转发按钮时触发（不代表已转发成功），
    // 因此这里只打标记，等分享面板关闭、页面重新可见（useDidShow）后再发放奖励
    pendingShareRewardRef.current = true
    // 优先用预生成的路径（进入页面时就已算好），保证卡片 100% 带 token / sharer_id
    let path = sharePathRef.current
    if (!path) {
      // 极端兜底：ref + storage 双读，保证不分享出无参数卡片
      const uid = myIdRef.current || readCachedUserId()
      const token = shareTokenRef.current || getCachedShareToken()
      path = buildAssistPath({ uid, token })
    }
    console.log('[MatchGame] 分享卡片 path:', path)
    // 分享后清理 token 缓存：下次分享时强制拉新 token，避免旧 token 过期导致助力失败
    clearShareToken()
    shareTokenRef.current = ''
    setShareToken('')
    return {
      title: '帮我助力 +1 次游玩机会，一起挑战消消乐',
      path,
    }
  })

  useLoad(() => {
    // 参数解析统一由 applyShareParams 处理（含冷启动兜底），这里只负责登录态兜底拦截
    if (!isLocalAuthed()) {
      console.log('[MatchGame] useLoad 检测未登录，进入拦截态')
      setNeedLogin(true)
      setLoading(false)
    }
  })

  useDidShow(() => {
    const { token, sharerId } = shareParamsRef.current
    // 未登录不能玩：跳登录页，登录后回助力页（若带助力参数）或大厅
    if (!isLocalAuthed()) {
      setNeedLogin(true)
      setLoading(false)
      // 异步后端校验 + 跳转登录页（防抖），回跳目标随助力参数动态决定
      requireLoginAuth({ redirectTo: buildLoginRedirect() })
      return
    }
    setNeedLogin(false)
    // 刚发起过分享、分享面板已关闭：发放分享奖励（好友无需点进，每天最多 +3 次）
    if (pendingShareRewardRef.current) {
      pendingShareRewardRef.current = false
      void claimShareReward()
      return
    }
    // 已登录：带助力参数则跳助力页，否则正常加载大厅
    if (token || sharerId) {
      gotoAssist(token, sharerId)
      return
    }
    load()
  })

  const goLoginNow = () => {
    // 用户已在拦截视图（判定未登录），直接跳登录页，不再二次检查
    // 若带助力参数，登录后回助力页继续助力
    goLoginPage(buildLoginRedirect())
  }

  /** 返回上一页；若当前是页面栈首层（分享/扫码直接打开），则回到首页 */
  const handleBack = useCallback(() => {
    const pages = Taro.getCurrentPages()
    if (pages.length > 1) {
      Taro.navigateBack({ delta: 1 })
      return
    }
    // 页面栈只有一页时 navigateBack 会静默失败，必须用 switchTab/reLaunch 兜底
    Taro.switchTab({ url: '/pages/index/index' }).catch(() => {
      Taro.reLaunch({ url: '/pages/index/index' })
    })
  }, [])

  const env = Taro.getEnv()
  const isMiniApp = env === Taro.ENV_TYPE.WEAPP || env === Taro.ENV_TYPE.TT

  /** H5 无法唤起小程序分享面板，降级为复制助力链接发给好友；复制成功即视为分享出去，领取奖励 */
  const copyAssistLink = () => {
    const token = shareToken || getCachedShareToken()
    const uid = myId || readCachedUserId()
    if (!token || !uid) {
      Taro.showToast({ title: '助力邀请生成中，请稍后再试', icon: 'none' })
      return
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const url = buildAssistH5Url(origin, { uid, token })
    console.log('[MatchGame] 复制助力链接:', url)
    Taro.setClipboardData({
      data: url,
      success: () => { void claimShareReward() },
    })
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

  if (needLogin) {
    return (
      <View className="flex flex-col items-center justify-center min-h-screen bg-[#FFF7F5] px-8">
        <Text className="block text-xl font-bold text-[#FF4757] mb-3">请先登录后开始游戏</Text>
        <Text className="block text-sm text-[#77747d] text-center mb-6">登录后即可挑战消消乐，赢取现金奖励</Text>
        <Button className="bg-[#FF4757] text-white rounded-full px-8" onClick={goLoginNow}>去登录</Button>
      </View>
    )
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
            onClick={handleBack}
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
                  shareReady ? (
                    <Button
                      openType="share"
                      size="sm"
                      className="bg-[#FF8A3D]"
                      onClick={() => {
                        // 分享 path 已预生成，这里只兜底刷新登录态
                        if (!myIdRef.current) void load()
                      }}
                      style={{ borderRadius: 999, height: 26, paddingLeft: 12, paddingRight: 12 }}
                    >
                      <Text className="block text-white font-semibold" style={{ fontSize: 11 }}>
                        邀请好友助力 +1
                      </Text>
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      className="bg-[#FF8A3D]"
                      onClick={() => {
                        // 邀请链接还没就绪，先拉起生成，避免分享出无参数卡片
                        void load()
                        Taro.showToast({ title: '正在生成邀请链接，请稍后再点一次', icon: 'none' })
                      }}
                      style={{ borderRadius: 999, height: 26, paddingLeft: 12, paddingRight: 12 }}
                    >
                      <Text className="block text-white font-semibold" style={{ fontSize: 11 }}>
                        邀请好友助力 +1
                      </Text>
                    </Button>
                  )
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
              '次数用完后点「邀请好友助力」，分享成功即为你 +1 次，每天最多 +3 次',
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
    </View>
  )
}
