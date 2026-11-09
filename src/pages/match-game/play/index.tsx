import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { View, Text, Image } from '@tarojs/components'
import Taro, { useReady, useRouter, useShareAppMessage, useLoad, useDidShow } from '@tarojs/taro'
import { ChevronLeft, Info, Flame, Timer, Sparkles, Hand, Gift } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Network } from '@/network'
import { getNavSafeAreaTop } from '@/lib/utils'
import { MatchGame, Move, GameAction } from '@/lib/match-game/engine'
import { getTileSkin } from '@/lib/match-game/tiles'
import { buildAssistH5Url, buildAssistPath, readCachedUserId, saveShareToken, getCachedShareToken, clearShareToken } from '@/lib/match-game/share'
import { isLocalAuthed, requireLoginAuth } from '@/lib/auth/session'

interface TargetItem {
  color: number
  need: number
  got: number
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export default function MatchGamePlayPage() {
  const router = useRouter()
  const merchantId = Number(router.params.merchantId || 0)
  const merchantName = decodeURIComponent(router.params.merchantName || '门店')
  const requestLevel = Number(router.params.level || 0)

  const gameRef = useRef<MatchGame | null>(null)
  const movesRef = useRef<GameAction[]>([])
  const startedAtRef = useRef(Date.now())
  const busyRef = useRef(false)

  const [sessionId, setSessionId] = useState('')
  const [board, setBoard] = useState<number[][]>([])
  const [rows, setRows] = useState(7)
  const [cols, setCols] = useState(7)
  const [score, setScore] = useState(0)
  const [movesLeft, setMovesLeft] = useState(22)
  const [moveLimit, setMoveLimit] = useState(22)
  const [targets, setTargets] = useState<TargetItem[]>([])
  const [selected, setSelected] = useState<{ r: number; c: number } | null>(null)
  // 每个格子从上往下掉落的行数（>0 播放下落动画），空对象表示无动画
  const [dropMap, setDropMap] = useState<Record<number, number>>({})
  // 每段连锁动画递增，强制重挂棋盘格子以重播下落动画
  const [roundKey, setRoundKey] = useState(0)
  const [burst, setBurst] = useState<{ idx: number; key: number } | null>(null)
  const [comboText, setComboText] = useState<{ key: number; text: string } | null>(null)
  const [shakeKey, setShakeKey] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [ready, setReady] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [level, setLevel] = useState(requestLevel || 1)
  const [levelName, setLevelName] = useState('')
  const [runContinued, setRunContinued] = useState(false)
  const [failInfo, setFailInfo] = useState<{
    level: number
    score: number
    remainPlay: number
    canDraw: boolean
    sessionId?: string
  } | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [powerupUsed, setPowerupUsed] = useState(false)
  const [powerupLoading, setPowerupLoading] = useState(false)
  const powerupLockRef = useRef(false)
  // 好友助力邀请 token：分享卡片带上它，好友打开后才会真正 +1 次
  const [shareToken, setShareToken] = useState('')
  const [uid, setUid] = useState('')
  /** 邀请链接是否已就绪：就绪后才允许直接唤起转发面板，避免分享出无参数卡片 */
  const [shareReady, setShareReady] = useState(false)
  /** 预生成的分享路径，回调里直接取用 */
  const sharePathRef = useRef('')
  const bonusTodayRef = useRef(0)
  // 分享回调在页面挂载时就已注册（旧闭包读不到 state），因此用 ref 暴露最新值
  const uidRef = useRef(readCachedUserId())
  const shareTokenRef = useRef(getCachedShareToken())
  // 分享待领取标记：微信 onShareAppMessage 在点击转发按钮时就触发（不代表已转发成功），
  // 因此这里只打标记，等分享面板关闭、页面重新可见（useDidShow）后再发放奖励
  const pendingShareRewardRef = useRef(false)
  const env = Taro.getEnv()
  const isMiniApp = env === Taro.ENV_TYPE.WEAPP || env === Taro.ENV_TYPE.TT

  const { windowWidth } = Taro.getWindowInfo()
  // 先用窗口宽度兜底，挂载后用容器实测宽度校准，保证棋盘永远贴合背景画布
  const [boardWidth, setBoardWidth] = useState(Math.min(windowWidth, 420) - 40)
  const gap = 4
  const cell = Math.floor((boardWidth - gap * (cols - 1) - 8) / cols)
  const pad = Math.max(2, Math.floor((boardWidth - (cols * cell + (cols - 1) * gap)) / 2))
  const boardHeight = rows * cell + (rows - 1) * gap + pad * 2

  /** 开局 */
  const startGame = useCallback(async () => {
    try {
      // 未登录不能玩：本地+后端双重校验，未通过跳登录页
      const auth = await requireLoginAuth({
        redirectTo: `/pages/match-game/play/index?merchantId=${merchantId}&merchantName=${encodeURIComponent(merchantName)}`,
      })
      if (!auth.ok) return
      const userId = auth.userId || readCachedUserId()
      const res = await Network.request({
        url: '/api/match-game/sessions',
        method: 'POST',
        // 关卡由服务端按闯关轮次决定：续关直接用当前关，新开从第 1 关开始
        data: { user_id: userId, merchant_id: merchantId },
      })
      console.log('[MatchGame] 开局响应:', res.data)
      const data = res.data?.data
      if (!data?.sessionId) {
        Taro.showToast({ title: res.data?.message || '开局失败', icon: 'none' })
        setTimeout(() => Taro.navigateBack(), 1200)
        return
      }
      const game = new MatchGame(Number(data.seed), {
        rows: Number(data.rows),
        cols: Number(data.cols),
        colorCount: Number(data.colorCount),
        moveLimit: Number(data.moveLimit),
        targetSpec: (data.targets || []).map((t: TargetItem) => ({ color: t.color, need: t.need })),
      })
      gameRef.current = game
      movesRef.current = []
      startedAtRef.current = Date.now()
      setSessionId(data.sessionId)
      setRows(game.state.rows)
      setCols(game.state.cols)
      setBoard(game.state.board.map(row => [...row]))
      setDropMap({})
      setTargets(game.state.targets.map(t => ({ ...t })))
      setMovesLeft(game.state.movesLeft)
      setMoveLimit(game.state.moveLimit)
      setScore(0)
      setLevel(Number(data.level) || requestLevel || 1)
      setLevelName(String(data.levelName || ''))
      setRunContinued(!!data.runContinued)
      setPowerupUsed(!!data.powerupUsed)
      setReady(true)
    } catch (error) {
      console.error('[MatchGame] 开局失败:', error)
      Taro.showToast({ title: '开局失败，请稍后重试', icon: 'none' })
      setTimeout(() => Taro.navigateBack(), 1200)
    }
  }, [merchantId, requestLevel])

  /** 分享成功后领取奖励：好友无需点进，每次分享 +1，每天上限 3 次 */
  const claimShareReward = useCallback(async () => {
    const userId = uidRef.current || readCachedUserId()
    if (!userId) return
    try {
      const res = await Network.request({
        url: '/api/match-game/share-reward',
        method: 'POST',
        data: { user_id: userId },
      })
      console.log('[MatchGame] 分享奖励响应:', res.data)
      const rewardData = res.data?.data
      if (rewardData?.added) {
        bonusTodayRef.current = Number(rewardData.bonus) || bonusTodayRef.current
        setFailInfo(prev => (prev ? { ...prev, remainPlay: prev.remainPlay + 1 } : prev))
        Taro.showToast({ title: '分享成功，可玩次数 +1', icon: 'none' })
      } else if (rewardData?.reason === 'full') {
        Taro.showToast({ title: '今日分享奖励已领满', icon: 'none' })
      } else if (rewardData?.reason === 'repeat') {
        Taro.showToast({ title: rewardData?.message || '操作太快了，请稍后再分享', icon: 'none' })
      }
    } catch (error) {
      console.error('[MatchGame] 分享奖励领取失败:', error)
      Taro.showToast({ title: '分享次数领取失败，请稍后重试', icon: 'none' })
    }
  }, [])

  useShareAppMessage(() => {
    // 注意：微信 onShareAppMessage 在点击转发按钮时触发（不代表已转发成功），
    // 因此这里只打标记，等分享面板关闭、页面重新可见（useDidShow）后再发放奖励
    pendingShareRewardRef.current = true
    // 优先用预生成的路径（进入页面时就已算好），保证卡片 100% 带 token / sharer_id
    let path = sharePathRef.current
    if (!path) {
      // 极端兜底：ref + storage 双读
      const shareUid = uidRef.current || readCachedUserId()
      const shareTok = shareTokenRef.current || getCachedShareToken()
      path = buildAssistPath({ uid: shareUid, token: shareTok })
    }
    console.log('[MatchGame] 分享卡片 path:', path)
    // 分享后清理 token 缓存：下次分享时强制拉新 token，避免旧 token 过期导致助力失败
    clearShareToken()
    shareTokenRef.current = ''
    setShareToken('')
    return {
      title: `我在${merchantName}玩消消乐，帮我助力 +1 次`,
      path,
    }
  })

  /** H5 无法唤起分享面板，降级为复制助力链接 */
  const copyAssistLink = () => {
    const token = shareToken || getCachedShareToken()
    const uidVal = uid || readCachedUserId()
    if (!token || !uidVal) {
      Taro.showToast({ title: '助力邀请生成中，请稍后再试', icon: 'none' })
      return
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const url = buildAssistH5Url(origin, { uid: uidVal, token })
    console.log('[MatchGame] 复制助力链接:', url)
    Taro.setClipboardData({ data: url })
  }

  useEffect(() => {
    // 未登录不能玩：守卫会跳登录页，不自动开局
    if (!isLocalAuthed()) return
    startGame()
  }, [startGame])

  // 首次进入兜底拦截（分包页面 didShow 可能未触发）
  useLoad(() => {
    if (!isLocalAuthed()) {
      requireLoginAuth({
        redirectTo: `/pages/match-game/play/index?merchantId=${merchantId}&merchantName=${encodeURIComponent(merchantName)}`,
      })
    }
  })

  // 分享面板关闭回到页面：若刚才发起过分享，则发放分享奖励
  useDidShow(() => {
    if (pendingShareRewardRef.current) {
      pendingShareRewardRef.current = false
      void claimShareReward()
    }
  })

  // 预取好友助力邀请（分享卡片 path 需要 token），并同步今天的助力数量
  useEffect(() => {
    let alive = true
    const initShare = async () => {
      // 未登录不开局，也无需生成分享邀请（守卫会跳登录页）
      if (!isLocalAuthed()) return
      try {
        const userId = readCachedUserId() || ''
        const [tokenRes, statusRes] = await Promise.all([
          Network.request({
            url: '/api/match-game/share-token',
            method: 'POST',
            data: { user_id: userId, merchant_id: merchantId },
          }),
          Network.request({ url: `/api/match-game/assist/status?user_id=${encodeURIComponent(userId)}` }),
        ])
        console.log('[MatchGame] 助力邀请响应:', tokenRes.data?.data)
        console.log('[MatchGame] 助力进度响应:', statusRes.data?.data)
        if (!alive) return
        setUid(userId)
        if (userId) uidRef.current = userId
        if (tokenRes.data?.data?.token) {
          const nextToken = String(tokenRes.data.data.token)
          setShareToken(nextToken)
          shareTokenRef.current = nextToken
          saveShareToken(nextToken)
        }
        bonusTodayRef.current = Number(statusRes.data?.data?.bonus) || 0
      } catch (error) {
        console.error('[MatchGame] 助力邀请获取失败:', error)
      } finally {
        // 预生成分享路径：即便接口异常，只要拿到 uid 也能分享出带参卡片
        const finalUid = String(uidRef.current || readCachedUserId())
        const finalToken = shareTokenRef.current || getCachedShareToken()
        if (alive && (finalUid || finalToken)) {
          sharePathRef.current = buildAssistPath({ uid: finalUid, token: finalToken })
          setShareReady(true)
          console.log('[MatchGame] 邀请链接已就绪:', sharePathRef.current)
        }
      }
    }
    initShare()
    return () => {
      alive = false
    }
  }, [merchantId])

  useEffect(() => {
    if (!ready || finishing) return
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [ready, finishing])

  const goResult = useCallback(
    async (status: string, nextScore: number) => {
      try {
        setFinishing(true)
        const userId = readCachedUserId()
        const res = await Network.request({
          url: `/api/match-game/sessions/${sessionId}/settle`,
          method: 'POST',
          data: {
            user_id: userId,
            moves: movesRef.current,
            claimedScore: nextScore,
            claimedStatus: status,
            durationMs: Date.now() - startedAtRef.current,
            powerupUsed,
          },
        })
        console.log('[MatchGame] 结算响应:', res.data)
        const settled = res.data?.data
        const finalStatus = settled?.status || status
        const lv = settled?.level ?? level
        const nx = settled?.nextLevel ?? Math.min(5, lv + 1)
        const runStatus = settled?.runStatus || (finalStatus === 'won' ? 'active' : 'failed')
        // 失败：先弹窗问玩家「继续这一关」还是「放弃闯关去抽奖」
        if (finalStatus !== 'won') {
          setFinishing(false)
          setFailInfo({
            level: lv,
            score: settled?.score ?? nextScore,
            remainPlay: Number(settled?.remainPlay) || 0,
            canDraw: settled?.canDraw !== false,
          })
          return
        }
        Taro.redirectTo({
          url: `/pages/match-game/result/index?sessionId=${sessionId}&status=${finalStatus}&score=${
            settled?.score ?? nextScore
          }&merchantId=${merchantId}&merchantName=${encodeURIComponent(merchantName)}&level=${lv}&nextLevel=${nx}&levelUp=${
            settled?.levelUp ? 1 : 0
          }&maxLevel=${settled?.isMaxLevel ? 1 : 0}&runStatus=${runStatus}`,
        })
      } catch (error) {
        console.error('[MatchGame] 结算失败:', error)
        Taro.redirectTo({
          url: `/pages/match-game/result/index?sessionId=${sessionId}&status=${status}&score=${nextScore}&merchantId=${merchantId}&merchantName=${encodeURIComponent(merchantName)}`,
        })
      }
    },
    [level, merchantId, merchantName, powerupUsed, sessionId],
  )

  /** 失败后继续玩这一关（消耗 1 次），直接重进本页由服务端续上同一关 */
  const retryLevel = () => {
    if (leaving) return
    setLeaving(true)
    Taro.redirectTo({
      url: `/pages/match-game/play/index?merchantId=${merchantId}&merchantName=${encodeURIComponent(merchantName)}`,
    })
  }

  /** 每日一次炸弹：服务端授权后确定性洗牌，洗牌动作进入重放日志。 */
  const useDailyPowerup = async () => {
    if (powerupLockRef.current || powerupUsed || !sessionId || !ready || finishing || busyRef.current) return
    powerupLockRef.current = true
    setPowerupLoading(true)
    try {
      const auth = await requireLoginAuth({
        redirectTo: `/pages/match-game/play/index?merchantId=${merchantId}&merchantName=${encodeURIComponent(merchantName)}`,
      })
      if (!auth.ok) return
      const res = await Network.request({
        url: `/api/match-game/sessions/${sessionId}/powerup`,
        method: 'POST',
        data: { user_id: auth.userId || readCachedUserId() },
      })
      console.log('[MatchGame] 道具响应:', res.data)
      const data = res.data?.data
      if (!data?.used) {
        Taro.showToast({ title: res.data?.msg || '今日道具已使用', icon: 'none' })
        setPowerupUsed(true)
        return
      }
      const game = gameRef.current
      if (!game) return
      if (!game.shuffle()) {
        Taro.showToast({ title: '棋盘暂时无法重排，请再试一次', icon: 'none' })
        return
      }
      movesRef.current.push({ type: 'shuffle' })
      setBoard(game.state.board.map(row => [...row]))
      setDropMap({})
      setRoundKey(k => k + 1)
      setSelected(null)
      setPowerupUsed(true)
      Taro.showToast({ title: '炸弹引爆，棋盘已重新排序', icon: 'none' })
    } catch (error) {
      console.error('[MatchGame] 使用道具失败:', error)
      Taro.showToast({ title: '道具使用失败，请稍后重试', icon: 'none' })
    } finally {
      powerupLockRef.current = false
      setPowerupLoading(false)
    }
  }

  /** 放弃闯关，去领奖页抽奖 */
  const quitAndDraw = async () => {
    if (leaving) return
    setLeaving(true)
    let abandonSessionId = ''
    try {
      const userId = readCachedUserId()
      const res = await Network.request({
        url: '/api/match-game/runs/abandon',
        method: 'POST',
        data: { user_id: userId, merchant_id: Number(merchantId) },
      })
      console.log('[MatchGame] 放弃闯关响应:', res.data)
      abandonSessionId = String(res.data?.data?.sessionId || '')
    } catch (error) {
      console.error('[MatchGame] 放弃闯关失败:', error)
    }
    const info = failInfo
    // 优先用服务端返回的最近一局 sessionId；兜底用当前对局（结算后已落库为 lost）
    const resultSessionId = abandonSessionId || sessionId
    Taro.redirectTo({
      url: `/pages/match-game/result/index?sessionId=${resultSessionId}&status=lost&score=${info?.score || 0}&level=${info?.level || level}&merchantId=${merchantId}&merchantName=${encodeURIComponent(merchantName)}&canDraw=${
        info?.canDraw ? 1 : 0
      }`,
    })
  }

  useReady(() => {
    Taro.createSelectorQuery()
      .select('#mg-board-wrap')
      .boundingClientRect((rect: any) => {
        const width = Number(rect?.width) || 0
        // 容器带左右各 16px 内边距，棋盘宽度要扣掉这部分，才能刚好落在背景画布里
        if (width > 32) setBoardWidth(Math.floor(width) - 32)
      })
      .exec()
  })

  const handleTap = async (r: number, c: number) => {
    const game = gameRef.current
    if (!game || busyRef.current || finishing) return
    if (!selected) {
      setSelected({ r, c })
      return
    }
    if (selected.r === r && selected.c === c) {
      setSelected(null)
      return
    }
    const adjacent = Math.abs(selected.r - r) + Math.abs(selected.c - c) === 1
    if (!adjacent) {
      setSelected({ r, c })
      return
    }

    busyRef.current = true
    const move: Move = { r1: selected.r, c1: selected.c, r2: r, c2: c }
    const res = game.move(move)
    if (!res.ok) {
      setShakeKey(k => k + 1)
      setSelected(null)
      busyRef.current = false
      return
    }

    movesRef.current.push(move)
    setSelected(null)

    // 逐帧播放：先让被消除的图标消失，再由上方已有图标下落补位，顶部空位由生成器补入新图标
    for (const frame of res.frames || []) {
      setDropMap({})
      setBoard(frame.clearedBoard)
      await sleep(70)
      setRoundKey(k => k + 1)
      setDropMap(frame.drops)
      setBoard(frame.board)
      await sleep(150)
    }
    setDropMap({})
    setBoard(res.state.board.map(row => [...row]))
    setBurst({ idx: r * cols + c, key: Date.now() })
    if (res.combo > 1) setComboText({ key: Date.now(), text: `连锁 x${res.combo}` })
    else setComboText({ key: Date.now(), text: `+${res.cleared * 10}` })

    setScore(res.state.score)
    setMovesLeft(res.state.movesLeft)
    setTargets(res.state.targets.map(t => ({ ...t })))
    busyRef.current = false

    if (res.state.status !== 'playing') {
      const status = res.state.status
      setTimeout(() => {
        goResult(status, res.state.score)
      }, 420)
    }
  }

  const quit = () => {
    if (leaving) return
    setLeaving(true)

    // 先离开页面，避免 abandon 请求因网络延迟让返回按钮看起来无响应。
    const pages = Taro.getCurrentPages()
    if (pages.length > 1) {
      Taro.navigateBack({ delta: 1 })
    } else {
      Taro.redirectTo({ url: '/pages/match-game/lobby/index' }).catch(() => {
        Taro.reLaunch({ url: '/pages/match-game/lobby/index' })
      })
    }

    if (sessionId) {
      const userId = readCachedUserId()
      Network.request({
        url: `/api/match-game/sessions/${sessionId}/abandon`,
        method: 'POST',
        data: { user_id: userId },
      }).catch(error => {
        console.error('[MatchGame] 放弃对局失败:', error)
      })
    }
  }

  return (
    <View className="min-h-screen" style={{ background: 'linear-gradient(180deg,#FFEDE6 0%,#FFF8F5 34%,#FFFDFB 100%)' }}>
      <View className="px-4" style={{ paddingTop: getNavSafeAreaTop() }}>
        <View className="flex flex-row items-center" style={{ height: 36 }}>
          <View className="flex items-center justify-center" style={{ width: 36, height: 36 }} onClick={quit}>
            <ChevronLeft size={22} color="#3D2B2B" />
          </View>
          <View className="flex flex-col items-center" style={{ flex: 1 }}>
            <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 15 }}>
              {merchantName}
            </Text>
            <View
              className="flex flex-row items-center"
              style={{ background: 'rgba(255,71,87,0.12)', borderRadius: 10, padding: '1px 8px', marginTop: 2 }}
            >
              <Text className="block text-[#FF4757] font-semibold" style={{ fontSize: 10 }}>
                {ready ? `第 ${level} 关${levelName ? ` · ${levelName}` : ''}` : '准备中…'}
              </Text>
            </View>
          </View>
          <View className="flex items-center justify-center" style={{ width: 36, height: 36 }} onClick={() => setRulesOpen(true)}>
            <Info size={20} color="#3D2B2B" />
          </View>
        </View>
      </View>

      {/* 状态条 */}
      <View className="px-4 mt-2">
        <View
          className="flex flex-row items-center px-4 py-3"
          style={{ background: '#FFFFFF', borderRadius: 20, boxShadow: '0 8px 22px rgba(255,71,87,0.10)' }}
        >
          <View className="flex flex-col items-center" style={{ width: 78 }}>
            <Text className="block text-[#FF4757] font-bold" style={{ fontSize: 20, lineHeight: '24px' }}>
              {movesLeft}
            </Text>
            <Text className="block text-[#B9AEAE]" style={{ fontSize: 11 }}>
              剩余步数
            </Text>
          </View>
          <View style={{ width: 1, height: 28, background: '#F3E7E7' }} />
          <View className="flex flex-col items-center" style={{ flex: 1 }}>
            <Text className="block text-[#3D2B2B] font-bold" style={{ fontSize: 18, lineHeight: '24px' }}>
              {score}
            </Text>
            <Text className="block text-[#B9AEAE]" style={{ fontSize: 11 }}>
              得分
            </Text>
          </View>
          <View style={{ width: 1, height: 28, background: '#F3E7E7' }} />
          <View className="flex flex-row items-center justify-center" style={{ width: 78 }}>
            <Timer size={13} color="#B9AEAE" />
            <Text className="block text-[#6B5B5B] ml-1" style={{ fontSize: 13 }}>
              {String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}
            </Text>
          </View>
        </View>
      </View>

      {/* 收集目标 */}
      <View className="px-4 mt-3">
        <View className="bg-white px-4 py-3" style={{ borderRadius: 20 }}>
          <View className="flex flex-row items-center mb-2">
            <Flame size={14} color="#FF8A3D" />
            <Text className="block text-[#6B5B5B] ml-1" style={{ fontSize: 12 }}>
              收集目标
            </Text>
            <Text className="block text-[#B9AEAE] ml-2" style={{ fontSize: 11 }}>
              限 {moveLimit} 步通关，过关拿奖励
            </Text>
          </View>
          {runContinued ? (
            <View
              className="flex flex-row items-center mb-2"
              style={{ background: '#FFF7E6', borderRadius: 10, padding: '3px 8px' }}
            >
              <Text className="block text-[#D48806]" style={{ fontSize: 10 }}>
                续关挑战 · 不消耗今日次数
              </Text>
            </View>
          ) : null}
          <View className="flex flex-row items-center">
            {targets.map((target, index) => {
              const skin = getTileSkin(target.color)
              const done = target.got >= target.need
              const percent = Math.min(100, Math.round((target.got / Math.max(1, target.need)) * 100))
              return (
                <View
                  key={target.color}
                  className="flex flex-row items-center"
                  style={{ flex: 1, marginRight: index === targets.length - 1 ? 0 : 8 }}
                >
                  <Image src={skin.image} mode="aspectFit" style={{ width: 28, height: 28, borderRadius: 8 }} />
                  <View style={{ flex: 1, marginLeft: 6 }}>
                    <Text
                      className="block font-semibold"
                      style={{ fontSize: 11, color: done ? '#22C55E' : '#3D2B2B' }}
                    >
                      {target.got}/{target.need}
                    </Text>
                    <View
                      style={{ height: 5, borderRadius: 3, background: '#F4EDED', marginTop: 3, overflow: 'hidden' }}
                    >
                      <View
                        style={{
                          height: 5,
                          borderRadius: 3,
                          width: `${percent}%`,
                          background: done ? '#22C55E' : skin.glow,
                        }}
                      />
                    </View>
                  </View>
                </View>
              )
            })}
          </View>
        </View>
      </View>

      {/* 每日炸弹：服务端每日只允许使用一次 */}
      <View className="px-4 mt-3">
        <Button
          variant="outline"
          disabled={!ready || powerupUsed || powerupLoading || finishing || busyRef.current}
          onClick={useDailyPowerup}
          className="w-full flex flex-row items-center justify-center bg-white border border-[#FFD6A5] rounded-xl py-3 text-[#D97706]"
        >
          <Sparkles size={17} color="#D97706" />
          <Text className="block ml-2 font-semibold" style={{ fontSize: 13 }}>
            {powerupLoading ? '道具使用中…' : powerupUsed ? '今日道具已使用' : '每日道具：炸弹重排棋盘'}
          </Text>
        </Button>
      </View>

      {/* 棋盘 */}
      <View
        id="mg-board-wrap"
        className="mt-3"
        style={{ paddingLeft: 16, paddingRight: 16, display: 'flex', justifyContent: 'center' }}
      >
        <View
          key={shakeKey}
          className={shakeKey ? 'mg-shake' : ''}
          style={{
            position: 'relative',
            width: boardWidth,
            height: boardHeight,
            padding: 0,
            borderRadius: 24,
            background: 'linear-gradient(160deg,#FFF3EC 0%,#FFE9E3 100%)',
            border: '1px solid #FFDCD2',
            boxShadow: 'inset 0 2px 8px rgba(255,120,90,0.10)',
          }}
        >
          {board.map((row, r) =>
            row.map((color, c) => {
              const idx = r * cols + c
              const isHole = color < 0
              const skin = isHole ? null : getTileSkin(color)
              const isSelected = selected?.r === r && selected?.c === c
              const dropRows = dropMap[idx] || 0
              return (
                <View
                  key={`${idx}-${roundKey}`}
                  className={dropRows ? 'mg-fall' : ''}
                  onClick={() => handleTap(r, c)}
                  style={
                    {
                      position: 'absolute',
                      left: pad + c * (cell + gap),
                      top: pad + r * (cell + gap),
                      width: cell,
                      height: cell,
                      borderRadius: Math.max(8, Math.floor(cell / 5)),
                      background: isHole ? 'transparent' : '#FFFFFF',
                      border: isHole
                        ? 'none'
                        : isSelected
                          ? '2px solid #FF4757'
                          : '1px solid rgba(255,255,255,0.9)',
                      boxShadow: isHole
                        ? 'none'
                        : isSelected
                          ? '0 0 0 3px rgba(255,71,87,0.16), 0 6px 14px rgba(255,71,87,0.24)'
                          : '0 2px 6px rgba(61,43,43,0.08)',
                      // 下落动画起点：往上偏移实际掉落距离
                      '--mg-drop-y': `${-dropRows * (cell + gap)}px`,
                    } as unknown as CSSProperties
                  }
                >
                  {skin ? (
                    <Image
                      src={skin.image}
                      mode="aspectFit"
                      className={isSelected ? 'mg-select' : ''}
                      style={{ width: '100%', height: '100%', borderRadius: Math.max(8, Math.floor(cell / 5)) }}
                    />
                  ) : null}
                </View>
              )
            }),
          )}

          {burst ? (
            <View
              key={burst.key}
              className="mg-burst"
              style={{
                position: 'absolute',
                left: pad + (burst.idx % cols) * (cell + gap),
                top: pad + Math.floor(burst.idx / cols) * (cell + gap),
                width: cell,
                height: cell,
                borderRadius: cell,
                border: '2px solid #FF8A3D',
                pointerEvents: 'none',
              }}
            />
          ) : null}

          {comboText ? (
            <View
              key={comboText.key}
              className="mg-float-up"
              style={{ position: 'absolute', left: 0, right: 0, top: pad + Math.floor(rows / 2) * (cell + gap), alignItems: 'center' }}
            >
              <Text className="block text-center font-bold" style={{ fontSize: 22, color: '#FF4757' }}>
                {comboText.text}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* 底部提示 */}
      <View className="px-5 mt-4 pb-10 flex flex-row items-center justify-center">
        <Hand size={14} color="#B9AEAE" />
        <Text className="block text-[#9A8F8F] ml-2" style={{ fontSize: 12 }}>
          点一个团子，再点它上下左右的邻居即可交换
        </Text>
      </View>

      {/* 待领取方块预览 */}
      <View className="px-4 pb-8">
        <View className="bg-white px-4 py-3 flex flex-row items-center" style={{ borderRadius: 18 }}>
          <Sparkles size={14} color="#FF4757" />
          <Text
            className="block text-[#6B5B5B] ml-2"
            style={{
              fontSize: 11,
              flex: 1,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            前 4 关过关得盲盒抽奖机会，通关第 5 关直领必得奖品
          </Text>
          <Gift size={16} color="#FF8A3D" />
        </View>
      </View>

      {/* 闯关失败：继续这一关 或 放弃闯关去抽奖 */}
      <Dialog open={!!failInfo} onOpenChange={() => undefined}>
        <DialogContent className="bg-white" style={{ borderRadius: 24, width: '86%' }}>
          <View className="flex flex-col items-center">
            <View
              className="flex items-center justify-center"
              style={{ width: 52, height: 52, borderRadius: 26, background: '#FFF1EC' }}
            >
              <Timer size={24} color="#FF4757" />
            </View>
            <Text className="block text-[#3D2B2B] font-bold mt-3" style={{ fontSize: 17 }}>
              第 {failInfo?.level || 1} 关差一点点
            </Text>
            <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 12 }}>
              本局得分 {failInfo?.score ?? 0}
            </Text>
          </View>

          <View className="mt-4 px-1">
            <Text className="block text-[#6B5B5B]" style={{ fontSize: 12, lineHeight: '19px' }}>
              继续玩会消耗 1 次游玩机会，重试这一关；结束本轮则去抽盲盒，明日再来闯
            </Text>
          </View>

          {failInfo && failInfo.remainPlay > 0 ? (
            <Button
              className="w-full mt-4"
              style={{ borderRadius: 999, background: leaving ? '#E9E2E2' : '#FF4757' }}
              disabled={leaving}
              onClick={retryLevel}
            >
              <Text className="block text-white font-semibold" style={{ fontSize: 14 }}>
                继续第 {failInfo.level} 关（剩 {failInfo.remainPlay} 次）
              </Text>
            </Button>
          ) : (
            <View>
              {isMiniApp ? (
                shareReady ? (
                  <Button
                    className="w-full mt-4"
                    style={{ borderRadius: 999, background: '#FF8A3D' }}
                    openType="share"
                  >
                    <Text className="block text-white font-semibold" style={{ fontSize: 14 }}>
                      邀请好友助力 +1 次
                    </Text>
                  </Button>
                ) : (
                  <Button
                    className="w-full mt-4"
                    style={{ borderRadius: 999, background: '#FF8A3D' }}
                    onClick={() => {
                      // 邀请链接还没就绪：先拉起生成，避免分享出无参数卡片
                      Taro.showToast({ title: '正在生成邀请链接，请稍后再点一次', icon: 'none' })
                    }}
                  >
                    <Text className="block text-white font-semibold" style={{ fontSize: 14 }}>
                      邀请好友助力 +1 次
                    </Text>
                  </Button>
                )
              ) : (
                <View
                  className="w-full mt-4 flex items-center justify-center"
                  style={{ borderRadius: 999, background: '#FF8A3D', paddingTop: 10, paddingBottom: 10 }}
                  onClick={copyAssistLink}
                >
                  <Text className="block text-white font-semibold" style={{ fontSize: 14 }}>
                    复制助力链接发给好友
                  </Text>
                </View>
              )}
              <Text className="block text-[#9A8F8F] text-center mt-2" style={{ fontSize: 11 }}>
                分享给好友后，可玩次数 +1（每天最多 +3 次）
              </Text>
            </View>
          )}

          <Button
            className="w-full mt-2 bg-white"
            style={{ borderRadius: 999, border: '1px solid #F3E7E7' }}
            disabled={leaving}
            onClick={quitAndDraw}
          >
            <Text className="block text-[#6B5B5B]" style={{ fontSize: 14 }}>
              {failInfo?.canDraw ? '去抽盲盒，结束本轮闯关' : '结束本轮闯关，去抽盲盒'}
            </Text>
          </Button>
        </DialogContent>
      </Dialog>

      <Dialog open={rulesOpen} onOpenChange={setRulesOpen}>
        <DialogContent className="bg-white" style={{ borderRadius: 24, width: '86%' }}>
          <Text className="block text-[#3D2B2B] font-bold text-center" style={{ fontSize: 17 }}>
            怎么玩
          </Text>
          <View className="mt-3">
            {[
              '点击一个团子选中，再点相邻团子交换位置',
              '交换后横向或纵向连成 3 个及以上同色即消除',
              '消除后上方团子掉落补位，形成连锁分数翻倍',
              `在 ${moveLimit} 步内收集满目标即通关，第 5 关通关可直领必得奖品`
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
              继续挑战
            </Text>
          </Button>
        </DialogContent>
      </Dialog>
    </View>
  )
}
