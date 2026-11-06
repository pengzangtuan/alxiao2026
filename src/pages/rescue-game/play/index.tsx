import { useEffect, useRef, useState, useCallback } from 'react'
import Taro, { useLoad } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import { ChevronLeft, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Shield, Zap, CirclePlay } from 'lucide-react-taro'
import { Network } from '@/network'
import { getNavSafeAreaTop } from '@/lib/utils'
import { readLocalSession } from '@/lib/auth/session'
import { ensureLogin } from '@/lib/silent-login'
import {
  createRng,
  createRescueState,
  advanceToMs,
  tapCar,
  checkRescueStatus,
  canMove,
  type RescueState,
  type Direction,
  type TapAction,
} from '@/lib/rescue-game/engine'

const CAR_COLORS = ['#4CA8FF', '#FF8A5B', '#FFC93C', '#35D0A5', '#A855F7']
const CAR_BG = ['#DFF1FF', '#FFE8DB', '#FFF3C4', '#DDF6EC', '#F0E2FF']

const DIR_ICONS: Record<Direction, typeof ArrowUp> = {
  up: ArrowUp,
  down: ArrowDown,
  left: ArrowLeft,
  right: ArrowRight,
}

const TUAN_BALL = {
  background: 'radial-gradient(circle at 35% 30%, #FFF6C8 0%, #FFD447 45%, #F0A51A 100%)',
  boxShadow: 'inset -4px -6px 10px rgba(190, 110, 10, 0.35), 0 8px 18px rgba(245, 166, 35, 0.38)',
}

const LEVEL_NAMES = ['', '初次营救', '龙影逼近', '火线告急', '五色围城', '团团危在旦夕']

export default function RescuePlay() {
  const [loading, setLoading] = useState(true)
  const [level, setLevel] = useState(1)
  const [adUnlocked, setAdUnlocked] = useState(false)
  const [, setTick] = useState(0)

  const engineRef = useRef<RescueState | null>(null)
  const rngRef = useRef<(() => number) | null>(null)
  const sessionRef = useRef('')
  const levelRef = useRef(1)
  const startAtRef = useRef(0)
  const tapsRef = useRef<TapAction[]>([])
  const adUnlockedRef = useRef(false)
  const startedRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useLoad((opts) => {
    const lv = Number(opts?.level || 1)
    levelRef.current = lv
    setLevel(lv)
  })

  const settle = useCallback(
    async (status: 'won' | 'lost') => {
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
      const st = engineRef.current
      if (!st) return
      const base = `/pages/rescue-game/result/index?status=${status}&level=${levelRef.current}&duration=${Math.round(st.tMs)}&hpLeft=${st.dragon.hp}`
      try {
        const res = await Network.request({
          url: '/api/match-game/rescue/settle',
          method: 'POST',
          data: { sessionId: sessionRef.current, taps: tapsRef.current, adUnlocked: adUnlockedRef.current },
        })
        console.log('[Rescue] settle 响应:', res.data)
        const reward = res.data?.data?.reward
        Taro.redirectTo({ url: `${base}&reward=${encodeURIComponent(JSON.stringify(reward || null))}` })
      } catch (e) {
        console.error('[Rescue] settle 失败:', e)
        Taro.redirectTo({ url: base })
      }
    },
    [],
  )

  const startGame = useCallback(async () => {
    setLoading(true)
    const lv = levelRef.current
    try {
      // 本地可能还没有账号，先静默登录拿到 userId（与游戏大厅保持一致）
      let uid = readLocalSession()?.userId
      if (!uid) {
        uid = await ensureLogin()
        console.log('[Rescue] 静默登录取得 userId:', uid)
      }
      if (!uid) throw new Error('未获取到用户标识')
      const res = await Network.request({
        url: '/api/match-game/rescue/start',
        method: 'POST',
        data: { userId: uid, level: lv },
      })
      console.log('[Rescue] start 响应:', res.data)
      if (res.data?.code !== 200) {
        throw new Error(res.data?.msg || '服务端开局失败')
      }
      const d = res.data?.data
      if (!d?.cfg || !d?.sessionId || typeof d?.seed !== 'number') throw new Error('start 数据缺失')
      const rng = createRng(d.seed)
      const state = createRescueState(d.cfg, rng)
      engineRef.current = state
      rngRef.current = rng
      sessionRef.current = d.sessionId
      startAtRef.current = Date.now()
      tapsRef.current = []
      setLoading(false)
      timerRef.current = setInterval(() => {
        const st = engineRef.current
        if (!st) return
        advanceToMs(st, Date.now() - startAtRef.current)
        const status = checkRescueStatus(st)
        if (status !== 'playing') {
          settle(status)
          return
        }
        setTick((t) => t + 1)
      }, 100)
    } catch (e) {
      console.error('[Rescue] start 失败:', e)
      const msg = e instanceof Error ? e.message : '网络异常'
      Taro.showToast({ title: `开局失败：${msg}`, icon: 'none', duration: 2000 })
      setTimeout(() => Taro.navigateBack(), 1500)
    }
  }, [settle])

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    startGame()
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [startGame])

  const handleTapCell = (r: number, c: number) => {
    const st = engineRef.current
    const rng = rngRef.current
    if (!st || !rng || st.status !== 'playing') return
    const t = Date.now() - startAtRef.current
    const res = tapCar(st, r, c, t, rng)
    if (res.ok) {
      tapsRef.current.push({ type: 'tap', r, c, t })
      setTick((x) => x + 1)
    } else if (res.reason === 'blocked') {
      Taro.showToast({ title: '被挡住了，动不了', icon: 'none' })
    }
  }

  const st = engineRef.current

  if (loading || !st) {
    return (
      <View className="min-h-screen flex items-center justify-center" style={{ background: '#FFF7D6' }}>
        <Text className="block text-base text-[#8A7552]">正在召唤巨龙…</Text>
      </View>
    )
  }

  const hpRatio = Math.max(0, Math.min(1, st.dragon.hp / st.dragon.maxHp))
  const progressRatio = Math.max(0, Math.min(1, st.tMs / st.cfg.reachMs))

  return (
    <View className="min-h-screen flex flex-col" style={{ background: 'linear-gradient(180deg, #FFF7D6 0%, #FFFDF0 100%)' }}>
      {/* 顶部导航 */}
      <View className="w-full flex flex-row items-center px-3" style={{ paddingTop: getNavSafeAreaTop(), height: 44 }}>
        <View className="w-9 h-9 rounded-full flex items-center justify-center" onClick={() => Taro.navigateBack()}>
          <ChevronLeft size={24} color="#5A4632" />
        </View>
        <Text className="block flex-1 text-center text-base font-bold text-[#5A4632]">第{level}关·{LEVEL_NAMES[level] || ''}</Text>
        <View className="w-9 h-9" />
      </View>

      {/* 战场区 */}
      <View className="px-4 pt-1">
        {/* 龙 */}
        <View className="flex flex-row items-end" style={{ height: 52 }}>
          <View className="flex-1 flex flex-row items-center">
            <View
              className="h-10 w-16 rounded-xl relative shrink-0"
              style={{ background: 'radial-gradient(circle at 30% 30%, #FF7A6B 0%, #E8443A 60%, #C0392B 100%)', boxShadow: 'inset -3px -4px 6px rgba(120, 20, 10, 0.4)' }}
            >
              <View className="absolute top-2 left-2 w-2 h-2 bg-white rounded-full" />
              <View className="absolute bottom-0 left-2 w-6 h-3 bg-white rounded-t-sm" />
            </View>
            {[0, 1, 2, 3].map((i) => (
              <View
                key={i}
                className="h-8 flex-1 rounded-md ml-1"
                style={{ background: ['#F08A24', '#35D0A5', '#FFC93C', '#A855F7'][i % 4], opacity: 0.95 }}
              />
            ))}
          </View>
        </View>
        {/* 龙血条 */}
        <View className="w-full h-3 rounded-full mt-1" style={{ background: '#F3E7C8' }}>
          <View className="h-3 rounded-full" style={{ width: `${hpRatio * 100}%`, background: 'linear-gradient(90deg, #FF6B6B, #E8443A)' }} />
        </View>
        <View className="flex flex-row justify-between mt-1">
          <Text className="block text-xs text-[#A08B66]">龙血 {st.dragon.hp}/{st.dragon.maxHp}</Text>
          <Text className="block text-xs text-[#A08B66]">剩余 {Math.max(0, Math.round((st.cfg.reachMs - st.tMs) / 1000))}s</Text>
        </View>

        {/* 爬行进度 + 团团安全区 */}
        <View className="flex flex-row items-center mt-2" style={{ gap: '10px' }}>
          <View className="flex-1 h-2 rounded-full" style={{ background: '#F3E7C8' }}>
            <View className="h-2 rounded-full" style={{ width: `${progressRatio * 100}%`, background: 'linear-gradient(90deg, #FF8FB3, #FF5A7A)' }} />
          </View>
          <View className="flex flex-row items-center shrink-0" style={{ gap: '6px' }}>
            <View className="w-10 h-10 rounded-full flex items-center justify-center" style={TUAN_BALL}>
              <View className="flex flex-col items-center">
                <View className="flex flex-row" style={{ gap: '5px' }}>
                  <View className="w-2 h-2 bg-[#3D2E1B] rounded-full" />
                  <View className="w-2 h-2 bg-[#3D2E1B] rounded-full" />
                </View>
                <View className="w-3 h-2 border-b-2 border-[#3D2E1B] rounded-b-full mt-1" />
              </View>
            </View>
            <Shield size={18} color="#35D0A5" />
          </View>
        </View>
      </View>

      {/* 炮台区 */}
      <View className="flex flex-row justify-around px-4 mt-3" style={{ gap: '8px' }}>
        {st.cannons.map((cannon, i) => (
          <View key={i} className="flex flex-col items-center" style={{ gap: '3px' }}>
            <View
              className="w-8 h-8 rounded-md flex items-center justify-center"
              style={{
                background: `radial-gradient(circle at 35% 30%, #FFFFFF 0%, ${CAR_COLORS[cannon.color]} 55%, ${CAR_COLORS[cannon.color]} 100%)`,
                boxShadow: 'inset -2px -3px 5px rgba(0,0,0,0.18), 0 3px 8px rgba(0,0,0,0.12)',
              }}
            >
              <Zap size={14} color="#FFFFFF" />
            </View>
            <View className="w-4 h-1 rounded-full" style={{ background: '#D8CDB4' }} />
            <Text className="block text-xs font-bold text-[#5A4632]">{cannon.ammo}</Text>
          </View>
        ))}
      </View>

      {/* 棋盘区 */}
      <View className="flex-1 flex items-center justify-center px-4 py-3">
        <View
          className="flex flex-col"
          style={{ gap: '5px', padding: '10px', background: '#FFFFFF', borderRadius: '16px', boxShadow: '0 6px 18px rgba(245, 166, 35, 0.18)' }}
        >
          {st.board.map((row, r) => (
            <View key={r} className="flex flex-row" style={{ gap: '5px' }}>
              {row.map((cell, c) => {
                if (!cell) {
                  return <View key={c} className="w-8 h-8" />
                }
                const movable = canMove(st.board, r, c)
                const DirIcon = DIR_ICONS[cell.dir]
                return (
                  <View
                    key={c}
                    className="w-8 h-8 rounded-md flex items-center justify-center"
                    style={{
                      background: movable ? CAR_COLORS[cell.color] : CAR_BG[cell.color],
                      boxShadow: movable ? '0 3px 8px rgba(0,0,0,0.22)' : 'inset 0 0 0 1px #E4D8BE',
                    }}
                    onClick={() => handleTapCell(r, c)}
                  >
                    <DirIcon size={16} color={movable ? '#FFFFFF' : CAR_COLORS[cell.color]} />
                  </View>
                )
              })}
            </View>
          ))}
        </View>
      </View>

      {/* 底部操作栏 */}
      <View className="px-4 pb-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 16px)' }}>
        <View
          className="w-full rounded-2xl py-3 flex flex-row items-center justify-center"
          style={{
            background: adUnlocked ? '#E8443A' : 'linear-gradient(90deg, #FF8FB3, #FF5A7A)',
            boxShadow: '0 6px 16px rgba(255, 90, 122, 0.35)',
          }}
          onClick={() => {
            if (adUnlockedRef.current) return
            adUnlockedRef.current = true
            setAdUnlocked(true)
            Taro.showToast({ title: '火力全开！', icon: 'none' })
          }}
        >
          <CirclePlay size={18} color="#FFFFFF" />
          <Text className="block text-base font-bold text-white ml-2">{adUnlocked ? '火力已全开' : '看广告，火力全开'}</Text>
        </View>
        <Text className="block text-center text-xs text-[#A08B66] mt-2">点击带箭头的小车开走补弹，炮台自动开火</Text>
      </View>
    </View>
  )
}
