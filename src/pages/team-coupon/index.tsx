import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Taro, { useRouter, useShareAppMessage, useLoad, useDidShow, useDidHide, useUnload } from '@tarojs/taro'
import { View, Text, ScrollView, Image } from '@tarojs/components'
import { Network } from '@/network'
import { goLoginPage } from '@/utils/login-redirect'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Egg, Gift, Sparkles, Ticket, Users, Clock3, PartyPopper } from 'lucide-react-taro'
import './index.css'

// ================= 类型 =================

interface TierInfo {
  member_count: number
  total_stock: number
  rewards: RewardInfo[]
}

interface RewardInfo {
  id: string
  kind: 'cash' | 'goods' | 'item_discount'
  title: string
  subtitle: string
  amount_cent: number
  min_spend_cent: number
  discount_bps: number
  product_names: string[]
  initial_stock: number
  remaining_stock: number
}

interface StatusData {
  merchant: { id: number; name: string }
  activity: {
    id: string
    title: string
    subtitle: string
    end_at: string | null
    session_seconds: number
    max_attempts: number
    max_wins: number
    draw_interval_ms: number
    shake_threshold: number
  } | null
  enabled: boolean
  tiers: TierInfo[]
  /** 今天已参与过的组别人数（每个组别每人每天 1 次） */
  today_used_tiers?: number[]
  my_team: TeamView | null
  server_time: string
}

interface MemberView {
  user_id: string
  nickname: string
  avatar_url: string
  role: string
}

interface SessionView {
  id: string
  status: string
  started_at: string
  ends_at: string
  attempt_count: number
  won_count: number
}

interface TeamView {
  id: string
  merchant_id: number
  member_count: number
  target_size: number
  status: string
  share_code: string
  expires_at: string
  claim_deadline: string | null
  members: MemberView[]
  my_role: string
  my_session: SessionView | null
  rewards?: RewardInfo[]
}

interface WinItem {
  seq: number
  result: 'won' | 'miss'
  title: string
  kind?: string
}

interface VoucherItem {
  id: string
  kind: string
  title: string
  amount_cent: number
  min_spend_cent: number
  discount_bps: number
  discount_cap_cent: number
  product_names: string[]
  status: string
  code: string
  expires_at: string | null
}

/** 微信订阅消息模板 ID（组队成功、中奖提醒），需在微信公众平台申请后填写，空值表示暂未配置 */
const SHAKE_SUBSCRIBE_TMPL_IDS: string[] = ['', '']

const CREAM = '#FBF3E3'
const CAPSULE_COLORS = ['#FF8FB3', '#CDE7D5', '#F5CBA5', '#F2C2CC', '#CDE0EE']

function fen(v?: number) {
  return ((v || 0) / 100).toFixed(v && v % 100 === 0 ? 0 : 2)
}

function rewardDesc(r: RewardInfo) {
  if (r.kind === 'cash') return r.min_spend_cent > 0
    ? `满${fen(r.min_spend_cent)}减${fen(r.amount_cent)}`
    : `立减${fen(r.amount_cent)}`
  if (r.kind === 'goods') return r.subtitle || '到店核销'
  const names = (r.product_names || []).slice(0, 2).join('、')
  const zhe = (r.discount_bps || 0) / 1000
  return `${names || '指定商品'} ${zhe} 折`
}

function rewardTag(r: RewardInfo) {
  if (r.kind === 'cash') return '现金券'
  if (r.kind === 'goods') return '商品券'
  return '折扣券'
}

// ================= 摇杆抽奖机（CSS 图形） =================

function prizeIcon(kind?: string) {
  if (kind === 'goods') return '🍱'
  if (kind === 'item_discount') return '🎟️'
  return '🎫'
}

function prizeLabel(title?: string) {
  if (!title) return '好礼'
  return title.length > 5 ? `${title.slice(0, 5)}…` : title
}

interface JoystickMachineProps {
  rewards: RewardInfo[]
  power: number
  shaking: boolean
  winIndex: number
  interactive: boolean
  onLaunch: () => void
  onTouchStart?: (e: unknown) => void
  onTouchMove?: (e: unknown) => void
  onTouchEnd?: () => void
}

function JoystickMachine({
  rewards,
  power,
  shaking,
  winIndex,
  interactive,
  onLaunch,
  onTouchStart,
  onTouchMove,
  onTouchEnd,
}: JoystickMachineProps) {
  const list = (rewards || []).slice(0, 3)
  const p = Math.max(0, Math.min(100, Math.round(power)))
  const angle = (-(p / 100) * 18).toFixed(1)
  const screenText = shaking ? '摇一摇中…' : p > 0 ? `蓄力 ${p}%` : '推一下摇杆'

  return (
    <View className="jm-wrap">
      <View className="jm-badge">
        <Text className="jm-badge-text">100%有礼</Text>
      </View>
      <Text className="jm-coin jm-coin-1">🪙</Text>
      <Text className="jm-coin jm-coin-2">✨</Text>
      <Text className="jm-coin jm-coin-3">🪙</Text>
      <Text className="jm-coin jm-coin-4">✨</Text>

      <View className="jm-body">
        <View className="jm-slot" />

        <View className="jm-frame">
          <View className="jm-screen">
            <Text className="jm-screen-text">{screenText}</Text>
          </View>

          <View
            className="jm-window"
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={onTouchEnd}
          >
            <View className={`jm-halo ${p > 0 || shaking ? 'jm-halo-on' : ''}`} />
            <View className="jm-joy-anchor">
              <View className={`jm-joystick ${p > 0 ? 'jm-joystick-charging' : ''}`} style={{ transform: `rotate(${angle}deg)` }}>
                <View className="jm-rod" />
                <View className="jm-ball">
                  <View className="jm-ball-glare" />
                </View>
              </View>
            </View>
            <View className="jm-base" />
          </View>

          <View className="jm-gauge">
            <Text className="jm-gauge-label">蓄力中</Text>
            <View className="jm-gauge-track">
              <View className="jm-gauge-fill" style={{ height: `${p}%` }} />
            </View>
            <View className="jm-gauge-bubble">
              <Text className="jm-gauge-num">{p}%</Text>
            </View>
          </View>
        </View>

        <View className={`jm-prizes ${shaking ? 'jm-prizes-rolling' : ''}`}>
          {shaking && (
            <>
              <View className="jm-speedline jm-speedline-1" />
              <View className="jm-speedline jm-speedline-2" />
            </>
          )}
          <View className="jm-prize-row">
            {list.length > 0
              ? list.map((r, i) => (
                  <View
                    key={r.id || i}
                    className={`jm-prize ${winIndex === i ? 'jm-prize-hit' : ''} ${winIndex >= 0 && winIndex !== i ? 'jm-prize-dim' : ''}`}
                  >
                    <Text className="jm-prize-icon">{prizeIcon(r.kind)}</Text>
                    <Text className="jm-prize-name">{prizeLabel(r.title)}</Text>
                  </View>
                ))
              : [0, 1, 2].map((i) => (
                  <View key={i} className="jm-prize">
                    <Text className="jm-prize-icon">🎁</Text>
                    <Text className="jm-prize-name">敬请期待</Text>
                  </View>
                ))}
          </View>
        </View>

        <Button
          variant="ghost"
          hoverClass="none"
          disabled={!interactive}
          className={`jm-btn ${shaking ? 'jm-btn-active' : ''} ${!interactive ? 'jm-btn-disabled' : ''}`}
          onClick={onLaunch}
        >
          <Text className="jm-btn-text">{shaking ? '开奖中…' : '立即开奖'}</Text>
        </Button>
      </View>
    </View>
  )
}

// ================= 主页面 =================

export default function TeamCouponPage() {
  const router = useRouter()
  const [params, setParams] = useState<Record<string, string>>(router.params as Record<string, string>)
  const [refreshKey, setRefreshKey] = useState(0)
  const [inviteError, setInviteError] = useState('')
  const readParams = (raw: Record<string, unknown>) => {
    const code = String(raw.code || raw.share_code || raw.invite_code || '')
    const mid = String(raw.merchant_id || raw.merchantId || '')
    setParams((previous) => ({
      ...previous,
      ...(code ? { code } : {}),
      ...(mid ? { merchant_id: mid } : {}),
    }))
  }
  useLoad((options) => {
    let query: Record<string, unknown> = {}
    try { query = Taro.getEnterOptionsSync().query || {} } catch { /* H5 uses router params */ }
    readParams({ ...query, ...router.params, ...options })
  })
  useDidShow(() => {
    readParams(router.params)
    setRefreshKey((value) => value + 1)
  })
  /** 小程序端（微信/抖音）才支持 openType="share" 原生转发，H5 降级为复制链接 */
  const env = Taro.getEnv()
  const isMiniApp = env === Taro.ENV_TYPE.WEAPP || env === Taro.ENV_TYPE.TT

  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState<StatusData | null>(null)
  const [team, setTeam] = useState<TeamView | null>(null)
  const [view, setView] = useState<'launch' | 'team' | 'shake' | 'result'>('launch')
  const [selectedTier, setSelectedTier] = useState(0)
  const [busy, setBusy] = useState(false)
  const [shaking, setShaking] = useState(false)
  const [wins, setWins] = useState<WinItem[]>([])
  const [now, setNow] = useState(Date.now())
  const [resultVouchers, setResultVouchers] = useState<VoucherItem[]>([])
  const [winModal, setWinModal] = useState<{ title: string; kind?: string } | null>(null)
  const [missModal, setMissModal] = useState<{ title: string; subtitle: string } | null>(null)
  /** 摇杆蓄力进度 0-100（仅视觉，不影响中奖概率） */
  const [power, setPower] = useState(0)
  /** 中奖定格高亮下标，-1 表示未定格 */
  const [winIndex, setWinIndex] = useState(-1)
  const powerRef = useRef(0)
  const powerTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const chargeStartYRef = useRef(0)

  const merchantId = useMemo(() => {
    const fromParam = Number(params.merchant_id || 0)
    if (fromParam > 0) return fromParam
    return team?.merchant_id || status?.merchant?.id || 0
  }, [params.merchant_id, team, status])

  // 每秒刷新一次时间（倒计时）
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const applyTeam = useCallback(
    (raw: TeamView | null, options?: { keepLaunch?: boolean }) => {
      // 防御：分享/接口异常时 members 可能缺失，避免渲染崩溃
      const tv = raw
        ? {
            ...raw,
            members: Array.isArray(raw.members) ? raw.members : [],
            target_size: raw.target_size || raw.member_count || 1,
          }
        : null
      setTeam(tv)
      if (!tv) {
        setView('launch')
        return
      }
      const session = tv.my_session
      const running = session && session.status === 'running' && new Date(session.ends_at).getTime() > Date.now()
      if (running) {
        setView('shake')
      } else if (tv.status === 'ready' && session && session.status === 'finished') {
        setView('result')
        void loadResultVouchers()
      } else if (options?.keepLaunch) {
        // 进入 / 刷新页面时始终停留在人数档位选择页：只有手动点击「我的队伍」才进入组队页
        setView('launch')
      } else {
        // 用户主动创建 / 加入 / 点击查看时，才进入队伍页
        setView('team')
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  const loadStatus = useCallback(
    async (midArg?: number, silent?: boolean) => {
      const mid = midArg ?? Number(params.merchant_id || 0)
      if (!mid) {
        setLoading(false)
        return
      }
      try {
        console.log('[TeamCoupon] GET /api/team-coupon/status', mid)
        const res = await Network.request({ url: `/api/team-coupon/status/${mid}`, method: 'GET' })
        console.log('[TeamCoupon] status resp', res?.data)
        const data = (res as { data?: { data?: StatusData } })?.data?.data
        if (!data) return
        setStatus(data)
        if (!silent) {
          if (data.my_team) applyTeam(data.my_team, { keepLaunch: true })
          else applyTeam(null)
        }
      } catch (e) {
        console.log('[TeamCoupon] load status failed', e)
      } finally {
        setLoading(false)
      }
    },
    [params.merchant_id, applyTeam]
  )

  const loadShareTeam = useCallback(
    async (code: string) => {
      try {
        setInviteError('')
        console.log('[TeamCoupon] GET /api/team-coupon/share', code)
        const res = await Network.request({ url: `/api/team-coupon/share/${code}`, method: 'GET' })
        console.log('[TeamCoupon] share resp', res?.data)
        const data = (res as { data?: { data?: TeamView } })?.data?.data
        if (!data?.id) throw new Error((res.data as { message?: string; msg?: string })?.message || (res.data as { msg?: string })?.msg || '队伍链接已失效')
        applyTeam(data)
        // 分享进入时没有 merchant_id：用队伍上的门店补拉活动信息（静默，不覆盖当前队伍态）
        if (data.merchant_id) void loadStatus(data.merchant_id, true)
      } catch (e) {
        setInviteError(e instanceof Error ? e.message : '队伍加载失败，请重试')
        console.log('[TeamCoupon] load share team failed', e)
      } finally {
        setLoading(false)
      }
    },
    [applyTeam, loadStatus]
  )

  useEffect(() => {
    if (params.code) {
      void loadShareTeam(params.code)
    } else {
      void loadStatus()
    }
  }, [params.code, loadShareTeam, loadStatus, refreshKey])

  useEffect(() => {
    if (!team?.id || team.status !== 'recruiting') return
    const timer = setInterval(() => {
      void Network.request({ url: `/api/team-coupon/teams/${team.id}`, method: 'GET' })
        .then((response) => {
          if (response.data?.data?.id) applyTeam(response.data.data)
        }).catch((error) => console.log('[TeamCoupon] refresh team failed', error))
    }, 5000)
    return () => clearInterval(timer)
  }, [team?.id, team?.status, applyTeam])

  const loadResultVouchers = async () => {
    try {
      const res = await Network.request({ url: '/api/team-coupon/vouchers', method: 'GET' })
      const data = (res as { data?: { data?: VoucherItem[] } })?.data?.data
      setResultVouchers(Array.isArray(data) ? data.slice(0, 6) : [])
    } catch (e) {
      console.log('load vouchers failed', e)
    }
  }

  const requireLogin = () => {
    if (Taro.getStorageSync('is_logged_in') && Taro.getStorageSync('auth_token')) return true
    const code = team?.share_code || params.code || ''
    const path = `/pages/team-coupon/index?merchant_id=${merchantId}${code ? `&code=${encodeURIComponent(code)}` : ''}`
    void Taro.showModal({
      title: '登录后加入小队',
      content: '登录后会回到当前邀请队伍，再点击加入即可。',
      confirmText: '去登录',
    }).then((result) => { if (result.confirm) goLoginPage(path) })
    return false
  }

  // ================= 动作 =================

  const handleCreate = async () => {
    if (!requireLogin()) return
    if (!status?.enabled || !status.activity) {
      Taro.showToast({ title: '活动暂未开启', icon: 'none' })
      return
    }
    const tier = status.tiers[selectedTier]
    if (!tier) return
    setBusy(true)
    try {
      const res = await Network.request({
        url: '/api/team-coupon/teams',
        method: 'POST',
        data: { merchant_id: merchantId, member_count: tier.member_count },
      })
      console.log('[TeamCoupon] create response', res.statusCode, res.data)
      if (res.statusCode === 401) {
        Taro.showToast({ title: '登录已过期，请重新登录', icon: 'none' })
        goLoginPage(`/pages/team-coupon/index?merchant_id=${merchantId}`)
        return
      }
      const data = (res as { data?: { data?: { team: TeamView } } })?.data?.data
      if (!data?.team) {
        const body = res.data as { message?: string; msg?: string }
        Taro.showToast({ title: body?.message || body?.msg || '创建失败', icon: 'none' })
        return
      }
      const created = data.team
      applyTeam(created)
      console.log('[TeamCoupon] team created, share_code =', created.share_code)
      const shareCode = created.share_code || ''
      // 双保险：把邀请码写进页面地址，即使走平台默认转发也会带上 code
      if (shareCode) {
        try {
          await Taro.redirectTo({
            url: `/pages/team-coupon/index?merchant_id=${merchantId}&code=${encodeURIComponent(shareCode)}`,
          })
        } catch (redirectError) {
          console.log('[TeamCoupon] redirectTo failed, keep inline team', redirectError)
        }
      }
      Taro.showToast({ title: '队伍已创建，快邀请好友', icon: 'none' })
    } catch (e) {
      const msg = (e as { data?: { message?: string } })?.data?.message || '创建失败'
      Taro.showToast({ title: msg, icon: 'none' })
    } finally {
      setBusy(false)
    }
  }

  const handleJoin = async () => {
    if (!team || !requireLogin()) return
    setBusy(true)
    try {
      const res = await Network.request({ url: `/api/team-coupon/teams/${team.id}/join`, method: 'POST' })
      const data = (res as { data?: { data?: { team: TeamView } } })?.data?.data
      console.log('[TeamCoupon] join response', res.statusCode, res.data)
      if (res.statusCode === 401) {
        const code = team.share_code || params.code || ''
        goLoginPage(`/pages/team-coupon/index?merchant_id=${merchantId}&code=${encodeURIComponent(code)}`)
        return
      }
      if (!data?.team) {
        const body = res.data as { message?: string; msg?: string }
        throw new Error(body?.message || body?.msg || '加入失败，请重试')
      }
      applyTeam(data.team)
      Taro.showToast({ title: '已加入队伍', icon: 'none' })
    } catch (e) {
      const msg = e instanceof Error ? e.message : '加入失败，请重试'
      Taro.showToast({ title: msg, icon: 'none' })
    } finally {
      setBusy(false)
    }
  }

  const handleStart = async () => {
    if (!team || !requireLogin()) return
    setBusy(true)
    try {
      const res = await Network.request({ url: `/api/team-coupon/teams/${team.id}/start`, method: 'POST' })
      console.log('[TeamCoupon] start response', res.statusCode, res.data)
      if (res.statusCode === 401) {
        Taro.showToast({ title: '登录已过期，请重新登录', icon: 'none' })
        const code = team.share_code || params.code || ''
        goLoginPage(`/pages/team-coupon/index?merchant_id=${merchantId}&code=${encodeURIComponent(code)}`)
        return
      }
      const data = (res as { data?: { data?: { session: SessionView } } })?.data?.data
      if (data?.session) {
        setTeam((t) => (t ? { ...t, my_session: data.session } : t))
        setWins([])
        setView('shake')
        // 组队已满、即将摇券：请求订阅「组队成功 + 中奖」提醒
        subscribeShakeMessages()
      } else {
        const body = res.data as { message?: string; msg?: string }
        Taro.showToast({ title: body?.message || body?.msg || '开始失败', icon: 'none' })
      }
    } catch (e) {
      const msg = (e as { data?: { message?: string } })?.data?.message || '开始失败'
      Taro.showToast({ title: msg, icon: 'none' })
    } finally {
      setBusy(false)
    }
  }

  // 摇杆机展示的奖池（取当前小队对应档位的奖品）
  const machineRewards = useMemo<RewardInfo[]>(() => {
    const tier = status?.tiers?.find((t) => t.member_count === (team?.member_count || 3))
    return tier?.rewards || status?.tiers?.[0]?.rewards || []
  }, [status, team])

  const drawLock = useRef(false)
  const handleShakeRef = useRef<() => void>(() => {})
  const shakeThresholdRef = useRef(1.2)
  const lastShakeAtRef = useRef(0)
  const accelHandlerRef = useRef<((res: any) => void) | null>(null)
  const handleShake = async () => {
    const session = team?.my_session
    if (!session || drawLock.current) return
    if (new Date(session.ends_at).getTime() <= Date.now()) {
      finishShake()
      return
    }
    drawLock.current = true
    setShaking(true)
    setWinIndex(-1)
    setTimeout(() => setShaking(false), 900)
    try {
      const res = await Network.request({
        url: `/api/team-coupon/sessions/${session.id}/draw`,
        method: 'POST',
        data: { request_id: `${session.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` },
      })
      const data = (res as {
        data?: {
          data?: {
            result: 'won' | 'miss'
            voucher?: { title: string; kind: string }
            miss_title?: string | null
            miss_subtitle?: string | null
            session?: { attempt_count: number; won_count: number; status: string }
          }
        }
      })?.data?.data
      if (res.statusCode === 401) {
        Taro.showToast({ title: '登录已过期，请重新登录', icon: 'none' })
        return
      }
      if (data) {
        if (data.result === 'won') {
          setWinModal({ title: data.voucher?.title || '好券', kind: data.voucher?.kind })
          const wonTitle = data.voucher?.title || ''
          const hitIndex = machineRewards.slice(0, 3).findIndex((r) => r.title === wonTitle)
          setWinIndex(hitIndex >= 0 ? hitIndex : 0)
          subscribeShakeMessages()
        } else {
          setWinIndex(-1)
          setMissModal({
            title: data.miss_title || '再接再厉',
            subtitle: data.miss_subtitle || '这次差一点点，继续摇，好券马上来！',
          })
        }
        setWins((w) => [
          { seq: (w[w.length - 1]?.seq || 0) + 1, result: data.result, title: data.voucher?.title || '未获得', kind: data.voucher?.kind },
          ...w,
        ].slice(0, 20))
        if (data.session) {
          setTeam((t) => (t && t.my_session ? { ...t, my_session: { ...t.my_session, ...data.session } } : t))
        }
      }
    } catch (e) {
      const msg = (e as { data?: { message?: string } })?.data?.message
      if (msg) Taro.showToast({ title: msg, icon: 'none' })
    } finally {
      drawLock.current = false
    }
  }
  handleShakeRef.current = handleShake

  // ============ 摇杆蓄力（推杆蓄力，松手开奖） ============

  const clearChargeTimer = () => {
    if (powerTimerRef.current) {
      clearInterval(powerTimerRef.current)
      powerTimerRef.current = null
    }
  }

  const chargeTouchY = (e: unknown) => {
    const ev = e as { touches?: { clientY?: number; pageY?: number; y?: number }[] }
    const t = ev?.touches?.[0]
    return t?.clientY ?? t?.pageY ?? t?.y ?? 0
  }

  const setCharge = (value: number) => {
    const next = Math.max(0, Math.min(100, Math.round(value)))
    powerRef.current = next
    setPower(next)
  }

  const handleChargeStart = (e: unknown) => {
    const s = team?.my_session
    if (!s || drawLock.current || new Date(s.ends_at).getTime() <= Date.now()) return
    chargeStartYRef.current = chargeTouchY(e)
    setCharge(Math.max(powerRef.current, 5))
    clearChargeTimer()
    powerTimerRef.current = setInterval(() => {
      setCharge(powerRef.current >= 100 ? 100 : powerRef.current + 7)
    }, 42)
  }

  const handleChargeMove = (e: unknown) => {
    const s = team?.my_session
    if (!s || drawLock.current) return
    const dy = Math.abs(chargeTouchY(e) - chargeStartYRef.current)
    if (dy > 20) setCharge(Math.max(powerRef.current, Math.min(100, dy)))
  }

  const handleChargeEnd = () => {
    clearChargeTimer()
    const finalPower = powerRef.current
    setCharge(0)
    // 蓄力不足视为误触，只回弹不抽奖
    if (finalPower >= 15) handleShakeRef.current()
  }

  // ============ 加速计摇一摇（重力感应） ============

  /** 关闭传感器：页面隐藏/退出/倒计时结束必须调用，避免后台持续耗电 */
  const stopAccelerometer = useCallback(() => {
    if (accelHandlerRef.current) {
      try { Taro.offAccelerometerChange(accelHandlerRef.current) } catch (e) { /* 忽略 */ }
      accelHandlerRef.current = null
    }
    try { Taro.stopAccelerometer() } catch (e) { /* 忽略 */ }
  }, [])

  /** 开启加速计监听：摇晃判定（阈值 + 防抖 + 800ms 冷却） */
  const startAccelerometer = useCallback(() => {
    try {
      Taro.startAccelerometer({ interval: 'game' })
      const handler = (res: any) => {
        const nowTs = Date.now()
        // 一次摇中后冷却 800ms，防止疯狂摇疯狂出券（与后端 draw_interval_ms 双保险）
        if (nowTs - lastShakeAtRef.current < 800) return
        // 加速度模长相对静止重力(约 9.8 m/s²)的偏移量作为摇晃判定
        const magnitude = Math.sqrt(res.x * res.x + res.y * res.y + res.z * res.z)
        const delta = Math.abs(magnitude - 9.8)
        if (delta >= shakeThresholdRef.current) {
          lastShakeAtRef.current = nowTs
          handleShakeRef.current()
        }
      }
      accelHandlerRef.current = handler
      Taro.onAccelerometerChange(handler)
    } catch (e) {
      // 传感器调用失败 / 微信版本过低：使用摇杆触摸或按钮开奖
      Taro.showToast({ title: '当前环境不支持摇一摇，请推动摇杆或点击开奖', icon: 'none' })
    }
  }, [])

  // 订阅消息：组队满人 + 中奖提醒（模板 ID 在微信公众平台申请后填写）
  function subscribeShakeMessages() {
    const tmplIds = SHAKE_SUBSCRIBE_TMPL_IDS.filter(Boolean)
    if (!tmplIds.length) return
    Taro.requestSubscribeMessage({
      tmplIds,
      entityIds: tmplIds,
      success: () => {},
      fail: () => { Taro.showToast({ title: '订阅消息失败，不影响摇券', icon: 'none' }) },
    })
  }

  // 读取活动配置的灵敏度阈值
  useEffect(() => {
    if (status?.activity?.shake_threshold) {
      shakeThresholdRef.current = status.activity.shake_threshold
    }
  }, [status?.activity?.shake_threshold])

  // 进入摇券页开启传感器，离开 / 倒计时结束关闭传感器
  useEffect(() => {
    const session = team?.my_session
    const active = view === 'shake' && !!session && new Date(session.ends_at).getTime() > Date.now()
    if (!active) {
      stopAccelerometer()
      return
    }
    startAccelerometer()
    return () => stopAccelerometer()
  }, [view, team?.my_session, startAccelerometer, stopAccelerometer])

  // 页面隐藏 / 卸载时关闭传感器，避免后台持续耗电
  useDidHide(() => { stopAccelerometer(); clearChargeTimer(); setCharge(0) })
  useUnload(() => { stopAccelerometer(); clearChargeTimer() })

  const finishShake = useCallback(() => {
    if (powerTimerRef.current) {
      clearInterval(powerTimerRef.current)
      powerTimerRef.current = null
    }
    powerRef.current = 0
    setPower(0)
    setView('result')
    void loadResultVouchers()
  }, [])

  // 时间到自动结束
  useEffect(() => {
    const session = team?.my_session
    if (view === 'shake' && session && new Date(session.ends_at).getTime() <= now) {
      finishShake()
    }
  }, [now, view, team, finishShake])

  // ================= 分享 =================

  /** 当前队伍是否还能继续邀请好友：招募中且未过期 */
  const canInvite =
    !!team &&
    team.status === 'recruiting' &&
    new Date(team.expires_at).getTime() > Date.now() &&
    team.members.length < team.target_size

  // 与组队抽奖一致：分享回调从 ref 读取，避免首次渲染的空队伍被闭包捕获。
  const shareDataRef = useRef({ code: '', merchantId: 0, title: '', canInvite: true })
  shareDataRef.current = {
    code: team?.share_code || params.code || '',
    merchantId: team?.merchant_id || merchantId,
    title: status?.activity?.title || '快来组队，一起摇好券！',
    canInvite,
  }
  useShareAppMessage(() => {
    const latest = shareDataRef.current
    if (!latest.canInvite) {
      // 队伍已完成组队：不再把失效邀请码传出去，落到门店组队页
      console.log('[TeamCoupon] share blocked, team not invitable')
      return {
        title: '组队摇券 · 今天该组别已组队完成',
        path: `/pages/team-coupon/index?merchant_id=${latest.merchantId}`,
      }
    }
    const path = `/pages/team-coupon/index?merchant_id=${latest.merchantId}${latest.code ? `&code=${encodeURIComponent(latest.code)}` : ''}`
    console.log('[TeamCoupon] share path', path)
    return { title: latest.title, path }
  })

  // 组队完成后隐藏右上角转发入口，避免继续扩散失效链接
  useEffect(() => {
    if (!isMiniApp) return
    const canShare = view === 'team' && canInvite
    try {
      if (canShare) Taro.showShareMenu({ withShareTicket: true })
      else Taro.hideShareMenu()
    } catch (e) {
      console.log('[TeamCoupon] share menu toggle failed', e)
    }
  }, [view, canInvite])

  /** 组别今日已组队完成时的统一提示 */
  const notifyTierFinished = useCallback((tier: number) => {
    Taro.showToast({
      title: `今日 ${tier} 人组已组队完成，明天再来`,
      icon: 'none',
      duration: 2200,
    })
  }, [])

  /** H5 端不支持 openType=share：降级为复制邀请链接 */
  const handleCopyInvite = () => {
    const code = team?.share_code || ''
    if (!canInvite) {
      if (team) notifyTierFinished(team.member_count)
      return
    }
    if (!code) {
      Taro.showToast({ title: '队伍信息同步中，请稍后重试', icon: 'none' })
      return
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const link = origin ? `${origin}/#/pages/team-coupon/index?code=${code}` : `code=${code}`
    console.log('[TeamCoupon] 复制邀请链接', link)
    Taro.setClipboardData({ data: link })
      .then(() => Taro.showToast({ title: '邀请链接已复制', icon: 'none' }))
      .catch(() => Taro.showToast({ title: `邀请码：${code}`, icon: 'none' }))
  }

  // ================= 计算 =================

  const session = team?.my_session || null
  const secondsLeft = session ? Math.max(0, Math.ceil((new Date(session.ends_at).getTime() - now) / 1000)) : 0
  const isMember = !!(Taro.getStorageSync('is_logged_in') && team?.my_role)
  const teamReady = team?.status === 'ready'
  /** 当前选中的档位今天是否已经用过（每个组别每人每天 1 次） */
  const selectedTierUsedToday =
    status?.today_used_tiers?.includes(status?.tiers?.[selectedTier]?.member_count ?? -1) ?? false
  const selectedTierMemberCount = status?.tiers?.[selectedTier]?.member_count ?? -1
  /** 当前选中档位今天已有的队伍（用于手动返回，不再自动跳转） */
  const selectedTierTeam = team && team.member_count === selectedTierMemberCount ? team : null
  const selectedTierRecruitingTeam = selectedTierTeam?.status === 'recruiting' ? selectedTierTeam : null
  /** 已满员但还等着摇券的队伍，允许手动进入队伍页 */
  const selectedTierLiveTeam =
    selectedTierTeam?.status === 'ready' && selectedTierTeam.my_session?.status !== 'finished'
      ? selectedTierTeam
      : null
  const selectedTierAlreadyCompleted =
    !!selectedTierTeam &&
    (['completed', 'expired', 'cancelled'].includes(selectedTierTeam.status) ||
      (selectedTierTeam.status === 'ready' && selectedTierTeam.my_session?.status === 'finished'))
  /** 今天还可以参与的档位数量 */
  const availableTierCount = (status?.tiers || []).filter(
    (tier) => !(status?.today_used_tiers || []).includes(tier.member_count)
  ).length

  const countdownText = useMemo(() => {
    if (!team) return ''
    const target =
      team.status === 'recruiting'
        ? new Date(team.expires_at).getTime()
        : team.claim_deadline
          ? new Date(team.claim_deadline).getTime()
          : 0
    if (!target) return ''
    const diff = Math.max(0, target - now)
    const h = Math.floor(diff / 3600000)
    const m = Math.floor((diff % 3600000) / 60000)
    return h > 0 ? `${h}小时${m}分` : `${m}分钟`
  }, [team, now])

  // ================= 渲染 =================

  if (inviteError) {
    const teamFinished = /过期|满员|用完|结束|失效|不存在/.test(inviteError)
    return (
      <View className="min-h-screen bg-background p-5">
        <Text className="block text-base font-semibold">
          {teamFinished ? '该组别今天已组队完成' : '暂时无法进入队伍'}
        </Text>
        <Text className="block text-sm text-muted-foreground mt-2">
          {teamFinished ? '今日该组别已组队完成，不可再组队，明天 0 点后再来' : inviteError}
        </Text>
        <Button className="mt-4 w-full" onClick={() => { setLoading(true); void loadShareTeam(params.code) }}>重新加载队伍</Button>
        <Button className="mt-3 w-full bg-primary text-white" onClick={() => Taro.reLaunch({ url: `/pages/team-coupon/index?merchant_id=${merchantId}` })}>去发起新的组队</Button>
      </View>
    )
  }

  if (loading) {
    return (
      <View className="min-h-screen" style={{ backgroundColor: CREAM }}>
        <View className="px-5 pt-6">
          <Skeleton className="h-8 w-40 rounded-xl mb-4" />
          <Skeleton className="h-64 w-full rounded-3xl mb-4" />
          <Skeleton className="h-24 w-full rounded-3xl" />
        </View>
      </View>
    )
  }

  return (
    <View className="min-h-screen pb-10" style={{ backgroundColor: CREAM }}>
      {/* 顶部 */}
      <View className="px-5 pt-5 flex flex-row items-center justify-between">
        <View>
          <Text className="block text-xl font-black text-gray-900">{status?.activity?.title || '组队摇券'}</Text>
          <Text className="block text-xs text-gray-500 mt-1">
            {status?.merchant?.name ? `${status.merchant.name} · ` : ''}好友组队 · 摇出小确幸
          </Text>
        </View>
        <Badge className="bg-[#F5CBA5] text-[#7A4B16] border-none rounded-full px-3 py-1">
          <Text className="text-xs font-semibold">限时宠粉</Text>
        </Badge>
      </View>

      {/* ============ 发起 ============ */}
      {view === 'launch' && (
        <ScrollView scrollY className="mt-2">
          <View className="items-center mt-3 mb-1">
            <JoystickMachine
              rewards={machineRewards}
              power={0}
              shaking={false}
              winIndex={-1}
              interactive
              onLaunch={() => Taro.showToast({ title: '先组队，成团后即可摇奖', icon: 'none' })}
            />
          </View>
          <Text className="block text-center text-xs text-gray-500 mt-1">
            叫上饭搭子组队，推杆摇一摇，券券到手
          </Text>

          {!status ? (
            <View className="mx-5 mt-8 bg-white rounded-3xl p-8 items-center ring-1 ring-gray-100">
              <Egg size={40} color="#D8CDBD" />
              <Text className="block text-sm text-gray-500 mt-3">活动信息加载失败</Text>
              <Text className="block text-xs text-gray-400 mt-1 text-center">
                请检查网络后重试，或返回门店页重新进入
              </Text>
              <Button
                className="mt-4 h-10 px-6 rounded-full bg-primary"
                onClick={() => {
                  setLoading(true)
                  void loadStatus()
                }}
              >
                <Text className="text-white text-sm font-bold">重新加载</Text>
              </Button>
            </View>
          ) : status.enabled && status.activity ? (
            <View className="px-5 mt-6">
              <View className="flex flex-row items-baseline justify-between mb-3">
                <Text className="text-base font-bold text-gray-900">选择小队人数</Text>
                <Text className="text-xs text-gray-400">含团长 · 每天每档 1 次 · 今日还可参加 {availableTierCount} 档</Text>
              </View>
              <View className="flex flex-row gap-3">
                {status.tiers.map((t, i) => {
                  const usedToday = (status.today_used_tiers || []).includes(t.member_count)
                  return (
                    <View
                      key={t.member_count}
                      onClick={() => setSelectedTier(i)}
                      className={`flex-1 rounded-2xl p-3 items-center bg-white ${selectedTier === i ? 'ring-2 ring-primary' : 'ring-1 ring-gray-100'} ${usedToday ? 'opacity-50' : ''}`}
                    >
                      <Text className="block text-center text-xl font-black text-gray-900">
                        {t.member_count}
                        <Text className="text-xs font-normal text-gray-400"> 人</Text>
                      </Text>
                      <Text
                        className={`block text-center text-xs mt-1 ${usedToday ? 'text-primary font-semibold' : 'text-gray-400'}`}
                      >
                        {usedToday ? '今日已参与' : `${t.total_stock || 0} 份奖品`}
                      </Text>
                    </View>
                  )
                })}
              </View>

              {/* 奖池预览 */}
              {status.tiers[selectedTier] && (
                <View className="bg-white rounded-3xl p-4 mt-4 ring-1 ring-gray-100">
                  <View className="flex flex-row items-center justify-between mb-3">
                    <Text className="text-sm font-bold text-gray-900">
                      {status.tiers[selectedTier].member_count}人奖池
                    </Text>
                    <Text className="text-xs text-gray-400 shrink-0">
                      共 {status.tiers[selectedTier].total_stock || 0} 份
                    </Text>
                  </View>
                  <View className="flex flex-col gap-2">
                    {status.tiers[selectedTier].rewards.slice(0, 4).map((r) => (
                      <View key={r.id} className="flex flex-row items-center gap-2">
                        <View className="w-8 h-8 rounded-full bg-[#FFF1F3] items-center justify-center shrink-0">
                          <Ticket size={15} color="#FF4757" />
                        </View>
                        <View className="flex-1 min-w-0">
                          <Text className="block text-sm font-semibold text-gray-800">{r.title}</Text>
                          <Text className="block text-xs text-gray-400">
                            {rewardDesc(r)} · {rewardTag(r)}
                          </Text>
                        </View>
                        <Text className="text-xs text-gray-300 shrink-0">
                          剩 {r.remaining_stock ?? 0} 份
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {selectedTierRecruitingTeam ? (
                <Button
                  className="w-full mt-6 h-12 rounded-full bg-primary text-white text-base font-bold"
                  onClick={() => applyTeam(selectedTierRecruitingTeam)}
                >
                  返回 {selectedTierRecruitingTeam.member_count} 人队伍，继续邀请好友
                </Button>
              ) : selectedTierLiveTeam ? (
                <Button
                  className="w-full mt-6 h-12 rounded-full bg-primary text-white text-base font-bold"
                  onClick={() => applyTeam(selectedTierLiveTeam)}
                >
                  进入 {selectedTierLiveTeam.member_count} 人队伍，去摇券
                </Button>
              ) : selectedTierAlreadyCompleted ? (
                <Button
                  className="w-full mt-6 h-12 rounded-full bg-gray-300 text-white text-base font-bold"
                  onClick={() => notifyTierFinished(status.tiers[selectedTier]?.member_count || team?.member_count || 3)}
                >
                  今日该组别已组队完成，明天再来
                </Button>
              ) : (
                <Button
                  className={`w-full mt-6 h-12 rounded-full text-white text-base font-bold ${selectedTierUsedToday ? 'bg-gray-300' : 'bg-primary'}`}
                  disabled={busy || selectedTierUsedToday}
                  onClick={handleCreate}
                >
                  {busy ? '创建中…' : selectedTierUsedToday ? '今日该档位已参与，明天再来' : '发起组队，开摇！'}
                </Button>
              )}
              <Text className="block text-center text-xs text-gray-400 mt-3">
                队伍满员后，每人有独立 30 秒摇券时间，最多可中 {status.activity.max_wins || 3} 份
              </Text>
              <Text className="block text-center text-xs text-gray-400 mt-1">
                3 人 / 5 人 / 10 人三档，每档每人每天各 1 次机会
              </Text>
            </View>
          ) : (
            <View className="mx-5 mt-8 bg-white rounded-3xl p-8 items-center ring-1 ring-gray-100">
              <Egg size={40} color="#D8CDBD" />
              <Text className="block text-sm text-gray-500 mt-3">本店暂未开启组队摇券活动</Text>
            </View>
          )}
        </ScrollView>
      )}

      {/* ============ 队伍 ============ */}
      {view === 'team' && team && (
        <View className="px-5 mt-5">
          <View className="bg-white rounded-3xl p-5 ring-1 ring-gray-100">
            <View className="flex flex-row items-center justify-between mb-1">
              <Text className="text-base font-bold text-gray-900">
                {team.member_count}人小队 · {team.members.length}/{team.target_size}
              </Text>
              <Badge
                className={`rounded-full px-3 py-1 border-none ${teamReady ? 'bg-[#CDE7D5]' : 'bg-[#FFF1F3]'}`}
              >
                <Text className={`text-xs font-semibold ${teamReady ? 'text-[#2E6B41]' : 'text-primary'}`}>
                  {teamReady ? '已满员' : '招募中'}
                </Text>
              </Badge>
            </View>
            {team.share_code && (
              <View className="bg-[#FFF9F9] rounded-xl px-3 py-2 mb-3 flex flex-row items-center justify-between gap-2">
                <Text className="block text-xs text-gray-400">邀请码</Text>
                <Text className="block text-sm font-bold text-primary">{team.share_code}</Text>
              </View>
            )}
            {!!countdownText && (
              <View className="flex flex-row items-center gap-1 mb-3">
                <Clock3 size={13} color="#8E8E9A" />
                <Text className="text-xs text-gray-400">
                  {teamReady ? `领取截止 ${countdownText}` : `组队截止 ${countdownText}`}
                </Text>
              </View>
            )}

            {/* 队员胶囊 */}
            <View className="flex flex-row flex-wrap gap-3 my-2">
              {team.members.map((m, i) => (
                <View key={m.user_id || i} className="items-center w-14">
                  {m.avatar_url ? (
                    <Image
                      src={m.avatar_url}
                      className="w-12 h-12 rounded-full"
                      mode="aspectFill"
                    />
                  ) : (
                    <View
                      className="w-12 h-12 rounded-full items-center justify-center"
                      style={{ backgroundColor: CAPSULE_COLORS[i % CAPSULE_COLORS.length] }}
                    >
                      <Text className="text-base font-bold text-white">
                        {(m.nickname || '友').slice(0, 1)}
                      </Text>
                    </View>
                  )}
                  <Text className="block text-center text-xs text-gray-500 mt-1" numberOfLines={1}>
                    {m.role === 'leader' ? '团长' : m.nickname || '队友'}
                  </Text>
                </View>
              ))}
              {Array.from({ length: Math.max(0, team.target_size - team.members.length) }).map((_, i) => (
                <View key={`empty-${i}`} className="items-center w-14">
                  <View className="w-12 h-12 rounded-full border-2 border-dashed border-gray-200 items-center justify-center">
                    <Users size={18} color="#CFC8BF" />
                  </View>
                  <Text className="block text-center text-xs text-gray-300 mt-1">虚位以待</Text>
                </View>
              ))}
            </View>

            {/* 操作区 */}
            {!isMember && !teamReady && (
              <Button
                className="w-full mt-3 h-12 rounded-full bg-primary text-white text-base font-bold"
                disabled={busy}
                onClick={handleJoin}
              >
                {busy ? '加入中…' : '加入小队'}
              </Button>
            )}
            {isMember && !teamReady && canInvite && (
              <View className="mt-3">
                {isMiniApp ? (
                  <Button
                    openType="share"
                    className="w-full h-12 rounded-full bg-primary text-white text-base font-bold"
                  >
                    邀请好友加入
                  </Button>
                ) : (
                  <Button
                    className="w-full h-12 rounded-full bg-primary text-white text-base font-bold"
                    onClick={handleCopyInvite}
                  >
                    复制邀请链接
                  </Button>
                )}
                <Text className="block text-center text-xs text-gray-400 mt-2">
                  {isMiniApp
                    ? `还差 ${team.target_size - team.members.length} 人成团，点按钮或右上角「···」转发给好友`
                    : `还差 ${team.target_size - team.members.length} 人成团，复制链接发给好友即可加入`}
                </Text>
              </View>
            )}
            {isMember && !teamReady && !canInvite && (
              <View className="mt-3">
                <Button
                  className="w-full h-12 rounded-full bg-gray-300 text-white text-base font-bold"
                  onClick={() => notifyTierFinished(team.member_count)}
                >
                  今日 {team.member_count} 人组已组队完成
                </Button>
                <Text className="block text-center text-xs text-gray-400 mt-2">
                  该组别今天的机会已经用完，明天 0 点后可以再次组队
                </Text>
              </View>
            )}
            {isMember && teamReady && (
              <Button
                className="w-full mt-3 h-12 rounded-full bg-primary text-white text-base font-bold"
                disabled={busy}
                onClick={handleStart}
              >
                {busy ? '开启中…' : '开始摇券（30秒）'}
              </Button>
            )}
          </View>
        </View>
      )}

      {/* ============ 摇券 ============ */}
      {view === 'shake' && team && session && (
        <View className="mt-2">
          <View className="items-center mt-2">
            <View className="w-24 h-24 rounded-full bg-white items-center justify-center ring-4 ring-[#F5CBA5]">
              <Text className="block text-3xl font-black text-primary">{secondsLeft}</Text>
            </View>
            <Text className="block text-xs text-gray-500 mt-2">秒 · 推动摇杆蓄力，松手开奖</Text>
          </View>

          <View className="items-center mt-3 relative">
            {shaking && (
              <View className="confetti-wrap">
                {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                  <View key={i} className={`confetti confetti-${i % 8}`} />
                ))}
              </View>
            )}
            <JoystickMachine
              rewards={machineRewards}
              power={power}
              shaking={shaking}
              winIndex={winIndex}
              interactive
              onLaunch={() => void handleShake()}
              onTouchStart={handleChargeStart}
              onTouchMove={handleChargeMove}
              onTouchEnd={handleChargeEnd}
            />
          </View>

          <View className="flex flex-row justify-center gap-4 mt-2">
            <Text className="text-xs text-gray-500">已摇 {session.attempt_count} 次</Text>
            <Text className="text-xs text-gray-500">已中 {session.won_count} 张</Text>
          </View>

          {/* 中奖滚动条 */}
          <ScrollView scrollY className="mx-5 mt-4" style={{ maxHeight: '220px' }}>
            <View className="flex flex-col gap-2 pb-4">
              {wins.length === 0 && (
                <View className="bg-white rounded-2xl p-4 items-center ring-1 ring-gray-100">
                  <Sparkles size={20} color="#D8CDBD" />
                  <Text className="block text-xs text-gray-400 mt-2">推一下摇杆，好礼马上滚出来</Text>
                </View>
              )}
              {wins.map((w) => (
                <View
                  key={w.seq}
                  className={`rounded-2xl px-4 py-3 flex flex-row items-center gap-3 ${w.result === 'won' ? 'bg-white ring-1 ring-[#F5CBA5]' : 'bg-[#F7EFE0]'}`}
                >
                  {w.result === 'won' ? (
                    <PartyPopper size={18} color="#FF4757" />
                  ) : (
                    <Gift size={18} color="#CFC8BF" />
                  )}
                  <Text className={`text-sm ${w.result === 'won' ? 'font-bold text-gray-900' : 'text-gray-400'}`}>
                    {w.result === 'won' ? `摇到「${w.title}」` : '这次空手，再来一把！'}
                  </Text>
                </View>
              ))}
            </View>
          </ScrollView>

          <View className="px-5 mt-2">
            <Button
              className="w-full h-12 rounded-full bg-white text-gray-700 border border-gray-200 text-sm"
              onClick={finishShake}
            >
              提前收工，看战利品
            </Button>
          </View>
        </View>
      )}

      {/* ============ 结果 ============ */}
      {view === 'result' && (
        <View className="px-5 mt-5">
          <View className="bg-white rounded-3xl p-5 ring-1 ring-gray-100 items-center">
            <PartyPopper size={36} color="#FF4757" />
            <Text className="block text-lg font-black text-gray-900 mt-2">本轮摇券结束</Text>
            <Text className="block text-xs text-gray-400 mt-1">摇到的券已放入「我的优惠券」</Text>
          </View>

          <View className="flex flex-col gap-2 mt-4">
            {resultVouchers.length === 0 && (
              <Text className="block text-center text-xs text-gray-400 py-6">本次没有摇到券，下次手气更好</Text>
            )}
            {resultVouchers.map((v) => (
              <View key={v.id} className="bg-white rounded-2xl p-4 ring-1 ring-gray-100 flex flex-row items-center gap-3">
                <View className="w-11 h-11 rounded-2xl bg-[#FFF1F3] items-center justify-center">
                  <Ticket size={20} color="#FF4757" />
                </View>
                <View className="flex-1">
                  <Text className="block text-sm font-bold text-gray-900">{v.title}</Text>
                  <Text className="block text-xs text-gray-400 mt-1">
                    {v.kind === 'cash'
                      ? `满${fen(v.min_spend_cent)}减${fen(v.amount_cent)}`
                      : v.kind === 'goods'
                        ? `核销码 ${v.code}`
                        : '指定商品折扣'}
                    {v.expires_at ? ` · ${new Date(v.expires_at).toLocaleDateString()} 到期` : ''}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          <Button
            className="w-full mt-5 h-12 rounded-full bg-primary text-white text-base font-bold"
            onClick={() => Taro.navigateTo({ url: '/pages/coupons/index' })}
          >
            去我的优惠券
          </Button>
          <Button
            className="w-full mt-3 h-12 rounded-full bg-white text-gray-700 border border-gray-200 text-sm"
            onClick={() => {
              setView('launch')
              void loadStatus()
            }}
          >
            再组一队
          </Button>
        </View>
      )}

      {/* 中奖弹窗：贴纸风 + 弹性缩放 + 彩带漂浮 */}
      <Dialog open={!!winModal} onOpenChange={(open) => { if (!open) setWinModal(null) }}>
        <DialogContent className="jm-win-dialog items-center text-center rounded-3xl">
          <View className="jm-ribbon-field">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <View key={i} className={`jm-ribbon jm-ribbon-${i}`} />
            ))}
          </View>
          <View className="jm-win-medal">
            <PartyPopper size={36} color="#ffffff" />
          </View>
          <Text className="block text-xl font-black text-gray-900 mt-4">恭喜中奖！</Text>
          <View className="jm-win-prize">
            <Text className="jm-win-prize-icon">{prizeIcon(winModal?.kind)}</Text>
            <Text className="block text-base font-bold text-gray-900 mt-1">{winModal?.title}</Text>
          </View>
          <Text className="block text-xs text-gray-400 mt-2">
            {winModal?.kind === 'goods'
              ? '已生成订单与核销码，到店出示即可核销'
              : winModal?.kind === 'item_discount'
                ? '已存入「我的优惠券」，指定商品下单自动抵扣'
                : '已存入「我的优惠券」，本店下单直接抵扣'}
          </Text>
          <Button
            className="w-full mt-4 h-11 rounded-full bg-primary text-white text-sm font-bold"
            onClick={() => {
              setWinModal(null)
              void Taro.navigateTo({
                url: winModal?.kind === 'goods' ? '/pages/order-list/index' : '/pages/coupons/index',
              }).catch(() => Taro.navigateTo({ url: '/pages/coupons/index' }))
            }}
          >
            立即使用
          </Button>
          <Button
            className="w-full mt-2 h-10 rounded-full bg-white text-gray-500 border border-gray-200 text-xs"
            onClick={() => setWinModal(null)}
          >
            继续摇，再来一张
          </Button>
        </DialogContent>
      </Dialog>

      {/* 再接再厉弹窗 */}
      <Dialog open={!!missModal} onOpenChange={(open) => { if (!open) setMissModal(null) }}>
        <DialogContent className="items-center text-center rounded-3xl">
          <View className="w-20 h-20 rounded-full bg-gray-100 items-center justify-center mx-auto mt-2">
            <Sparkles size={36} color="#D8CDBD" />
          </View>
          <Text className="block text-xl font-black text-gray-900 mt-4">{missModal?.title || '再接再厉'}</Text>
          <Text className="block text-sm text-gray-500 mt-2">{missModal?.subtitle || '这次差一点点，继续摇，好券马上来！'}</Text>
          <Button
            className="w-full mt-5 h-11 rounded-full bg-primary text-white text-sm font-bold"
            onClick={() => setMissModal(null)}
          >
            继续摇
          </Button>
        </DialogContent>
      </Dialog>
    </View>
  )
}
