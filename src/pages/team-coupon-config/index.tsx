import { useCallback, useEffect, useMemo, useState } from 'react'
import Taro, { useRouter } from '@tarojs/taro'
import { View, Text, ScrollView } from '@tarojs/components'
import { Network } from '@/network'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Egg, Plus, Trash2, Send, Power, CircleStop, ChevronRight, Check } from 'lucide-react-taro'
import { Dialog, DialogContent } from '@/components/ui/dialog'

// ============ 类型 ============

interface RewardDraft {
  id?: string
  kind: 'cash' | 'goods' | 'item_discount' | 'thanks'
  title: string
  subtitle?: string
  amount_cent?: number
  min_spend_cent?: number
  discount_bps?: number
  discount_cap_cent?: number
  product_ids?: string[]
  product_names?: string[]
  validity_days?: number
  initial_stock?: number
  remaining_stock?: number
  weight?: number
  enabled?: boolean
  is_fallback?: boolean
}

interface ActivityConfig {
  id: string
  enabled: boolean
  status: string
  title: string
  subtitle: string
  start_at: string | null
  end_at: string | null
  team_ttl_hours: number
  claim_ttl_hours: number
  session_seconds: number
  draw_interval_ms: number
  max_attempts: number
  max_wins: number
  shake_threshold?: number | null
  terminated_at?: string | null
}

interface TierData {
  member_count: number
  rewards: RewardDraft[]
}

interface ConfigData {
  merchant: { id: number; name: string }
  activity: ActivityConfig | null
  tiers: TierData[]
  needs_init?: boolean
}

/** 组队人数档位：固定 3 / 5 / 10 三档，与后端 TEAM_TIER_SIZES 保持一致 */
const TEAM_TIERS = [3, 5, 10]

/** 空档位奖池映射 */
function emptyTierMap(): Record<number, RewardDraft[]> {
  const map: Record<number, RewardDraft[]> = {}
  TEAM_TIERS.forEach((n) => {
    map[n] = []
  })
  return map
}

const KIND_LABEL: Record<string, string> = {
  cash: '现金券',
  goods: '商品券',
  item_discount: '折扣券',
  thanks: '谢谢惠顾',
}

function yuanToCent(v: string) {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.round(n * 100)
}

/** 后端金额（分）→ 表单金额（元，数值） */
function centToYuanNum(v?: number) {
  return Math.round(Number(v || 0)) / 100
}

/** 表单金额（元）→ 展示文本（整数不带小数） */
function yuanText(v?: number) {
  const n = Number(v || 0)
  if (!n) return ''
  return Number.isInteger(n) ? `${n}` : n.toFixed(2)
}

function toInputDate(iso: string | null | undefined) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => `${n}`.padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 折后比例(如 8000) → 「8」折显示 */
function bpsToZhe(bps?: number) {
  if (!bps) return ''
  const zhe = bps / 1000
  return `${Number.isInteger(zhe) ? zhe : zhe.toFixed(1)}`
}

/** 奖品规格描述（表单金额均为元，直接展示） */
function rewardSpec(r: RewardDraft) {
  if (r.kind === 'cash') {
    const amount = yuanText(r.amount_cent) || '0'
    const min = yuanText(r.min_spend_cent)
    return min && min !== '0' ? `满 ${min} 元减 ${amount} 元` : `无门槛立减 ${amount} 元`
  }
  if (r.kind === 'goods') return '到店出示核销码使用'
  const names = (r.product_names || []).slice(0, 2).join('、')
  const cap = yuanText(r.discount_cap_cent)
  return `${names || '指定商品'} ${bpsToZhe(r.discount_bps)} 折${cap ? ` · 最高减 ${cap} 元` : ''}`
}

export default function TeamCouponConfigPage() {
  const router = useRouter()
  const routeMerchantId = router.params.merchant_id || router.params.merchantId || ''
  const [merchantId, setMerchantId] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [data, setData] = useState<ConfigData | null>(null)

  // 表单状态
  const [title, setTitle] = useState('好券，热乎出炉')
  const [subtitle, setSubtitle] = useState('组队摇一摇，券券到手')
  const [startAt, setStartAt] = useState('')
  const [endAt, setEndAt] = useState('')
  const [sessionSeconds, setSessionSeconds] = useState('30')
  const [shakeThreshold, setShakeThreshold] = useState('1.2')
  const [maxWins, setMaxWins] = useState('3')
  const [teamTtl, setTeamTtl] = useState('24')
  const [claimTtl, setClaimTtl] = useState('24')
  const [rewards, setRewards] = useState<Record<number, RewardDraft[]>>(emptyTierMap())
  const [activeTier, setActiveTier] = useState('3')

  /** 兜底奖（每档一条，不占中奖概率）：默认「谢谢惠顾」纯文案 */
  const defaultThanks = (): RewardDraft => ({
    kind: 'thanks',
    title: '差一点点就中了',
    subtitle: '好运正在赶来的路上，缓一秒再摇更灵～',
    weight: 0,
    initial_stock: 0,
    is_fallback: true,
    enabled: true,
  })
  const [fallbacks, setFallbacks] = useState<Record<number, RewardDraft>>({
    3: defaultThanks(),
    5: defaultThanks(),
    10: defaultThanks(),
  })

  // 新增奖品表单
  const [draft, setDraft] = useState<RewardDraft>({
    kind: 'cash',
    title: '',
    amount_cent: 0,
    min_spend_cent: 0,
    initial_stock: 10,
    weight: 50,
    validity_days: 7,
  })

  // 门店已上架商品（商品券 / 指定商品折扣券都从这里挑）
  const [products, setProducts] = useState<
    Array<{ id: string; name: string; price: string | number }>
  >([])
  const [pickerOpen, setPickerOpen] = useState(false)

  const load = useCallback(async (mid: number) => {
    try {
      const res = await Network.request({ url: `/api/team-coupon/admin/config/${mid}`, method: 'GET' })
      const d = (res as { data?: { data?: ConfigData } })?.data?.data
      if (!d) throw new Error('empty config')
      setData(d)
      if (d?.activity) {
        setTitle(d.activity.title || '')
        setSubtitle(d.activity.subtitle || '')
        setStartAt(toInputDate(d.activity.start_at) || '2026-01-01 00:00')
        setEndAt(toInputDate(d.activity.end_at) || '2030-12-31 23:59')
        setSessionSeconds(`${d.activity.session_seconds || 30}`)
        setShakeThreshold(`${d.activity.shake_threshold ?? 1.2}`)
        setMaxWins(`${d.activity.max_wins || 3}`)
        setTeamTtl(`${d.activity.team_ttl_hours || 24}`)
        setClaimTtl(`${d.activity.claim_ttl_hours || 24}`)
      }
      const map = emptyTierMap()
      const fbMap: Record<number, RewardDraft> = {
        3: defaultThanks(),
        5: defaultThanks(),
        10: defaultThanks(),
      }
      // 后端金额字段为分，表单统一转为元，保存时再转回分，避免「加载→保存」被重复放大
      const toYuanReward = (r: RewardDraft): RewardDraft => ({
        ...r,
        amount_cent: centToYuanNum(r.amount_cent),
        min_spend_cent: centToYuanNum(r.min_spend_cent),
        discount_cap_cent: centToYuanNum(r.discount_cap_cent),
      })
      d?.tiers?.forEach((t) => {
        const list = t.rewards || []
        map[t.member_count] = list.filter((r) => !r.is_fallback).map(toYuanReward)
        const fb = list.find((r) => r.is_fallback)
        if (fb) fbMap[t.member_count] = toYuanReward(fb)
      })
      setRewards(map)
      setFallbacks(fbMap)
    } catch (e) {
      console.log('load team-coupon config failed', e)
      Taro.showToast({ title: '加载失败', icon: 'none' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    // 优先取路由参数（营销模块管理页/商家后台跳转时携带），其次回退到本地存储
    const raw =
      routeMerchantId ||
      Taro.getStorageSync('merchantId') ||
      Taro.getStorageSync('merchant_id') ||
      Taro.getStorageSync('current_merchant_id')
    const mid = Number(raw || 0)
    console.log('[TeamCouponConfig] merchant_id 来源:', { routeMerchantId, raw, mid })
    if (mid > 0) {
      setMerchantId(mid)
      void load(mid)
    } else {
      setLoading(false)
      Taro.showToast({ title: '未找到门店信息，请从商家后台进入', icon: 'none' })
    }
  }, [routeMerchantId, load])

  // 拉取门店已上架商品，作为商品券 / 指定商品折扣券的候选
  useEffect(() => {
    if (!merchantId) return
    let alive = true
    Network.request({ url: `/api/packages?merchant_id=${merchantId}`, method: 'GET' })
      .then((res) => {
        type Row = { id: string; name: string; price: string | number; is_active?: boolean }
        const arr = ((res as { data?: Row[] })?.data || []).filter((p) => p.is_active !== false)
        if (!alive) return
        setProducts(
          arr.map((p) => ({
            id: String(p.id),
            name: p.name || '未命名商品',
            price: p.price ?? 0,
          }))
        )
      })
      .catch(() => {
        if (alive) setProducts([])
      })
    return () => {
      alive = false
    }
  }, [merchantId])

  const totalStock = useMemo(
    () =>
      Object.values(rewards)
        .flat()
        .reduce((s, r) => s + (r.initial_stock || 0), 0),
    [rewards]
  )

  /** 当前档位中奖概率合计 / 未中奖概率（后台按概率发放） */
  const tierRate = useMemo(() => {
    const list = rewards[Number(activeTier)] || []
    const total = list.reduce(
      (s, r) => s + Math.min(100, Math.max(1, Math.round(Number(r.weight || 1)))),
      0
    )
    return { total, miss: Math.max(0, 100 - total), overflow: total > 100 }
  }, [rewards, activeTier])

  /** 当前档位已用中奖概率（不含兜底奖） */
  const tierUsedRate = useMemo(() => {
    const list = rewards[Number(activeTier)] || []
    return list.reduce(
      (s, r) => s + Math.min(100, Math.max(1, Math.round(Number(r.weight || 1)))),
      0
    )
  }, [rewards, activeTier])
  const tierRemainRate = Math.max(0, 100 - tierUsedRate)

  const addReward = () => {
    const tier = Number(activeTier)
    if (!draft.title.trim()) {
      Taro.showToast({ title: '请填写奖品名称', icon: 'none' })
      return
    }
    const rate = Math.min(100, Math.max(1, Math.round(Number(draft.weight || 1))))
    if (tierUsedRate + rate > 100) {
      Taro.showModal({
        title: '概率不够分啦',
        content: `「${tier} 人池」已用 ${tierUsedRate}%，最多还能再设 ${tierRemainRate}%。请调低本奖品概率，或删掉部分奖品。`,
        showCancel: false,
      })
      return
    }
    setRewards((r) => ({ ...r, [tier]: [...r[tier], { ...draft }] }))
    setDraft({ kind: 'cash', title: '', amount_cent: 0, min_spend_cent: 0, initial_stock: 10, weight: 50, validity_days: 7 })
  }

  const removeReward = (tier: number, idx: number) => {
    setRewards((r) => ({ ...r, [tier]: r[tier].filter((_, i) => i !== idx) }))
  }

  /** 勾选/取消勾选门店商品（商品券单选一个，指定商品折扣券可多选） */
  const toggleProduct = (p: { id: string; name: string }) => {
    setDraft((d) => {
      const ids = d.product_ids || []
      const names = d.product_names || []
      const pid = String(p.id)
      if (ids.includes(pid)) {
        return {
          ...d,
          product_ids: ids.filter((i) => i !== pid),
          product_names: names.filter((n) => n !== p.name),
        }
      }
      return { ...d, product_ids: [...ids, pid], product_names: [...names, p.name] }
    })
  }

  const buildPayload = () => {
    const all: (RewardDraft & { member_count: number })[] = []
    Object.entries(rewards).forEach(([k, list]) => {
      list.forEach((r) => all.push({ ...r, member_count: Number(k) }))
    })
    return {
      title: title.trim() || '组队摇券',
      subtitle: subtitle.trim(),
      start_at: startAt ? new Date(startAt.replace(/-/g, '/')).toISOString() : null,
      end_at: endAt ? new Date(endAt.replace(/-/g, '/')).toISOString() : null,
      team_ttl_hours: Number(teamTtl) || 24,
      claim_ttl_hours: Number(claimTtl) || 24,
      session_seconds: Number(sessionSeconds) || 30,
      max_wins: Math.max(1, Math.min(10, Number(maxWins) || 3)),
      shake_threshold: Number(shakeThreshold) || 1.2,
      tier_member_counts: TEAM_TIERS,
      rewards: [
        ...all.map((r) => ({
          member_count: r.member_count,
          kind: r.kind,
          title: r.title.trim(),
          subtitle: r.subtitle || '',
          amount_cent: r.kind === 'cash' ? yuanToCent(`${r.amount_cent}`) : 0,
          min_spend_cent: yuanToCent(`${r.min_spend_cent}`),
          discount_bps: r.discount_bps || 0,
          discount_cap_cent: yuanToCent(`${r.discount_cap_cent}`),
          product_ids: r.product_ids || [],
          product_names: r.product_names || [],
          validity_days: r.validity_days || 7,
          initial_stock: r.initial_stock || 0,
          weight: r.weight || 1,
          enabled: true,
          is_fallback: false,
        })),
        ...TEAM_TIERS.map((count) => {
          const fb = fallbacks[count] || defaultThanks()
          return {
            member_count: count,
            kind: fb.kind,
            title: fb.title.trim(),
            subtitle: fb.subtitle || '',
            amount_cent: fb.kind === 'cash' ? yuanToCent(`${fb.amount_cent}`) : 0,
            min_spend_cent: yuanToCent(`${fb.min_spend_cent}`),
            discount_bps: fb.discount_bps || 0,
            discount_cap_cent: yuanToCent(`${fb.discount_cap_cent}`),
            product_names: fb.product_names || [],
            validity_days: fb.validity_days || 7,
            initial_stock: fb.initial_stock || 0,
            weight: 0,
            enabled: true,
            is_fallback: true,
          }
        }),
      ],
    }
  }

  const handleSave = async () => {
    if (!merchantId) return
    // 同一档位的中奖概率合计不能超过 100%
    for (const count of TEAM_TIERS) {
      const total = (rewards[count] || []).reduce(
        (s, r) => s + Math.min(100, Math.max(1, Math.round(Number(r.weight || 1)))),
        0
      )
      if (total > 100) {
        Taro.showToast({ title: `${count} 人池概率合计 ${total}%，不能超过 100%`, icon: 'none' })
        return
      }
    }
    setSaving(true)
    try {
      await Network.request({
        url: `/api/team-coupon/admin/config/${merchantId}`,
        method: 'PUT',
        data: buildPayload(),
      })
      Taro.showToast({ title: '已保存', icon: 'none' })
      void load(merchantId)
    } catch (e) {
      const msg = (e as { data?: { message?: string } })?.data?.message || '保存失败'
      Taro.showToast({ title: msg, icon: 'none' })
    } finally {
      setSaving(false)
    }
  }

  const handlePublish = async () => {
    if (!merchantId) return
    await handleSave()
    try {
      await Network.request({ url: `/api/team-coupon/admin/config/${merchantId}/publish`, method: 'POST' })
      Taro.showToast({ title: '已发布', icon: 'none' })
      void load(merchantId)
    } catch (e) {
      const msg = (e as { data?: { message?: string } })?.data?.message || '发布失败'
      Taro.showToast({ title: msg, icon: 'none' })
    }
  }

  const handleToggle = async (enabled: boolean) => {
    if (!merchantId) return
    try {
      await Network.request({
        url: `/api/team-coupon/admin/config/${merchantId}/toggle`,
        method: 'POST',
        data: { enabled },
      })
      setData((d) => (d && d.activity ? { ...d, activity: { ...d.activity, enabled } } : d))
      Taro.showToast({ title: enabled ? '已开启' : '已关闭', icon: 'none' })
      await load(merchantId)
    } catch (e) {
      const msg = (e as { data?: { message?: string } })?.data?.message || '操作失败'
      Taro.showToast({ title: msg, icon: 'none' })
    }
  }

  const handleTerminate = async () => {
    if (!merchantId) return
    const res = await Taro.showModal({
      title: '紧急终止',
      content: '终止后现有队伍立即失效、不再发放新券。确定终止吗？',
    })
    if (!res.confirm) return
    try {
      await Network.request({
        url: `/api/team-coupon/admin/config/${merchantId}/terminate`,
        method: 'POST',
        data: { reason: '门店手动终止' },
      })
      Taro.showToast({ title: '已终止', icon: 'none' })
      void load(merchantId)
    } catch (e) {
      const msg = (e as { data?: { message?: string } })?.data?.message || '操作失败'
      Taro.showToast({ title: msg, icon: 'none' })
    }
  }

  if (loading) {
    return (
      <View className="min-h-screen bg-background p-5">
        <Text className="text-sm text-muted-foreground">加载配置中…</Text>
      </View>
    )
  }

  const activity = data?.activity || null
  const tier = Number(activeTier)

  return (
    <ScrollView scrollY className="min-h-screen bg-background">
      <View className="px-5 pt-5 pb-10">
        {/* 标题区 */}
        <View className="flex flex-row items-center gap-2">
          <Egg size={22} color="#FF4757" />
          <Text className="text-xl font-bold text-foreground">组队摇券</Text>
          {activity && (
            <Badge className={activity.enabled ? 'bg-[#CDE7D5] text-[#2E6B41] border-none' : 'bg-muted text-muted-foreground border-none'}>
              <Text className="text-xs">{activity.enabled ? '已开启' : '已关闭'}</Text>
            </Badge>
          )}
          {activity?.status === 'published' && (
            <Badge className="bg-[#FFF1F3] text-primary border-none">
              <Text className="text-xs">已发布</Text>
            </Badge>
          )}
        </View>
        <Text className="block text-xs text-muted-foreground mt-2 mb-1">
          {data?.merchant?.name ? `当前门店：${data.merchant.name}` : '未获取到门店名称'}
        </Text>
        {data?.needs_init && (
          <Text className="block text-xs text-primary mb-3">
            该门店还没有组队摇券配置，编辑后点击「保存并发布」即可创建
          </Text>
        )}
        {!data?.needs_init && <View className="mb-3" />}

        {/* 模块开关 */}
        <Card className="mb-4">
          <CardContent className="p-4 flex flex-row items-center justify-between gap-3">
            <View className="flex-1 min-w-0">
              <Text className="block text-sm font-semibold text-foreground">模块开关</Text>
              <Text className="block text-xs text-muted-foreground mt-1 leading-relaxed">
                开启后，用户可在门店页发起组队摇券
              </Text>
            </View>
            <View className="shrink-0">
              <Switch
                key={`switch-${activity?.enabled ? 'on' : 'off'}-${activity?.id || 'new'}`}
                checked={!!activity?.enabled}
                onCheckedChange={handleToggle}
              />
            </View>
          </CardContent>
        </Card>

        {/* 活动设置 */}
        <Card className="mb-4">
          <CardHeader className="pb-1">
            <CardTitle className="text-base">活动设置</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-2 flex flex-col gap-4">
            <View>
              <Text className="block text-xs text-muted-foreground mb-1">活动标题</Text>
              <Input
                className="w-full"
                value={title}
                onInput={(e) => setTitle(e.detail.value)}
                placeholder="如：好券，热乎出炉"
              />
            </View>
            <View>
              <Text className="block text-xs text-muted-foreground mb-1">活动副标题</Text>
              <Input
                className="w-full"
                value={subtitle}
                onInput={(e) => setSubtitle(e.detail.value)}
                placeholder="如：组队摇一摇，券券到手"
              />
            </View>
            <View className="flex flex-row gap-3">
              <View className="flex-1 min-w-0">
                <Text className="block text-xs text-muted-foreground mb-1">开始时间</Text>
                <Input
                  className="w-full"
                  value={startAt}
                  onInput={(e) => setStartAt(e.detail.value)}
                  placeholder="2026-01-01 00:00"
                />
              </View>
              <View className="flex-1 min-w-0">
                <Text className="block text-xs text-muted-foreground mb-1">结束时间</Text>
                <Input
                  className="w-full"
                  value={endAt}
                  onInput={(e) => setEndAt(e.detail.value)}
                  placeholder="2030-12-31 23:59"
                />
              </View>
            </View>
            <View>
              <View className="flex flex-row gap-3">
                <View className="flex-1 min-w-0">
                  <Text className="block text-xs text-muted-foreground mb-1">摇券时长(秒)</Text>
                  <Input
                    className="w-full"
                    type="number"
                    value={sessionSeconds}
                    onInput={(e) => setSessionSeconds(e.detail.value)}
                  />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="block text-xs text-muted-foreground mb-1">组队有效(h)</Text>
                  <Input
                    className="w-full"
                    type="number"
                    value={teamTtl}
                    onInput={(e) => setTeamTtl(e.detail.value)}
                  />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="block text-xs text-muted-foreground mb-1">领取有效(h)</Text>
                  <Input
                    className="w-full"
                    type="number"
                    value={claimTtl}
                    onInput={(e) => setClaimTtl(e.detail.value)}
                  />
                </View>
              </View>
              <Text className="block text-xs text-muted-foreground mt-2 leading-relaxed">
                摇券时长：每人可摇的时间；组队有效：未满员队伍的保留时长；领取有效：券入账后的使用期限
              </Text>
              <View className="mt-3">
                <Text className="block text-xs text-muted-foreground mb-1">摇晃灵敏度阈值</Text>
                <Input
                  className="w-full"
                  type="digit"
                  value={shakeThreshold}
                  onInput={(e) => setShakeThreshold(e.detail.value)}
                />
                <Text className="block text-xs text-muted-foreground mt-1">
                  阈值越小越灵敏，推荐 1.0～1.5（重力加速度变化量，单位 g）
                </Text>
              </View>
              <View className="flex-1 min-w-0">
                <Text className="block text-xs text-muted-foreground mb-1">每档最多中奖数</Text>
                <Input
                  className="w-full"
                  type="number"
                  value={maxWins}
                  onInput={(e) => setMaxWins(e.detail.value)}
                />
                <Text className="block text-xs text-muted-foreground mt-1">
                  30 秒内每个组别最多可领到的奖品数量，推荐 3
                </Text>
              </View>
            </View>
          </CardContent>
        </Card>

        {/* 奖池配置 */}
        <Card className="mb-4">
          <CardHeader className="pb-1">
            <View className="flex flex-row items-center justify-between">
              <CardTitle className="text-base">奖池配置</CardTitle>
              <Text className="text-xs text-muted-foreground">共 {totalStock} 份</Text>
            </View>
          </CardHeader>
          <CardContent className="p-4 pt-2">
            <Tabs value={activeTier} onValueChange={setActiveTier}>
              <TabsList className="w-full mb-3">
                {TEAM_TIERS.map((n) => (
                  <TabsTrigger key={n} value={`${n}`} className="flex-1">
                    {n}人池
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <Text className="block text-xs text-muted-foreground mb-2 leading-relaxed">
              每个组别每人每天 1 次机会 · 每次 30 秒最多中 {maxWins || 3} 个奖品
            </Text>

            <View className="flex flex-col gap-2">
              {(rewards[tier] || []).length === 0 && (
                <View className="bg-muted rounded-xl px-3 py-4">
                  <Text className="block text-xs text-muted-foreground text-center">
                    {tier} 人池还没有奖品，在下方「添加奖品」中补充
                  </Text>
                </View>
              )}
              {(rewards[tier] || []).map((r, i) => (
                <View key={i} className="bg-muted rounded-xl px-3 py-3 flex flex-row items-start gap-2">
                  <Badge className="bg-white border-none shrink-0">
                    <Text className="text-xs text-primary">{KIND_LABEL[r.kind]}</Text>
                  </Badge>
                  <View className="flex-1 min-w-0">
                    <Text className="block text-sm font-semibold text-foreground">{r.title}</Text>
                    <Text className="block text-xs text-muted-foreground mt-1 leading-relaxed">
                      {rewardSpec(r)}
                    </Text>
                    <Text className="block text-xs text-muted-foreground mt-1">
                      库存 {r.remaining_stock ?? r.initial_stock ?? 0} 份 · 中奖概率 {r.weight ?? 1}%
                    </Text>
                  </View>
                  <View className="shrink-0 px-1" onClick={() => removeReward(tier, i)}>
                    <Trash2 size={16} color="#8E8E9A" />
                  </View>
                </View>
              ))}
            </View>
            <View className="mt-2">
              <Text
                className={`block text-xs ${tierRate.overflow ? 'text-[#EF4444]' : 'text-muted-foreground'}`}
              >
                本档中奖概率合计 {tierRate.total}% · 剩余可设置 {tierRate.miss}%
                {tierRate.overflow ? '（超过 100%，请调低）' : ''}
              </Text>
              <Text className="block text-xs text-muted-foreground mt-1">
                剩余 {tierRate.miss}% 为未中奖概率，填得越低越「抠门」也越有惊喜感
              </Text>
            </View>
          </CardContent>
        </Card>

        {/* 添加奖品 */}
        <Card className="mb-4">
          <CardHeader className="pb-1">
            <CardTitle className="text-base">添加奖品</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-2">
            <Text className="block text-xs text-muted-foreground mb-2">
              将添加到「{tier} 人池」
            </Text>
            <View className="flex flex-row gap-2 mb-3">
              {(['cash', 'goods', 'item_discount'] as const).map((k) => (
                <View
                  key={k}
                  onClick={() => setDraft((d) => ({ ...d, kind: k }))}
                  className={`flex-1 h-9 flex flex-row items-center justify-center rounded-full ${draft.kind === k ? 'bg-primary' : 'bg-muted'}`}
                >
                  <Text className={`block text-xs font-semibold leading-none text-center ${draft.kind === k ? 'text-white' : 'text-foreground'}`}>
                    {KIND_LABEL[k]}
                  </Text>
                </View>
              ))}
            </View>

            <View className="mb-3">
              <Text className="block text-xs text-muted-foreground mb-1">奖品名称</Text>
              <Input
                className="w-full"
                value={draft.title}
                onInput={(e) => setDraft((d) => ({ ...d, title: e.detail.value }))}
                placeholder={
                  draft.kind === 'cash' ? '如：5元现金券' : draft.kind === 'goods' ? '如：招牌奶茶' : '如：指定菜品8折'
                }
              />
            </View>

            {draft.kind === 'cash' && (
              <View className="flex flex-row gap-3 mb-3">
                <View className="flex-1 min-w-0">
                  <Text className="block text-xs text-muted-foreground mb-1">券面额(元)</Text>
                  <Input
                    className="w-full"
                    type="digit"
                    value={`${draft.amount_cent || ''}`}
                    onInput={(e) => setDraft((d) => ({ ...d, amount_cent: Number(e.detail.value) || 0 }))}
                    placeholder="5"
                  />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="block text-xs text-muted-foreground mb-1">使用门槛(元)</Text>
                  <Input
                    className="w-full"
                    type="digit"
                    value={`${draft.min_spend_cent || ''}`}
                    onInput={(e) => setDraft((d) => ({ ...d, min_spend_cent: Number(e.detail.value) || 0 }))}
                    placeholder="填 0 表示无门槛"
                  />
                </View>
              </View>
            )}

            {draft.kind === 'item_discount' && (
              <View className="flex flex-row gap-3 mb-3">
                <View className="flex-1 min-w-0">
                  <Text className="block text-xs text-muted-foreground mb-1">折扣(如 8 折填 8)</Text>
                  <Input
                    className="w-full"
                    type="digit"
                    value={bpsToZhe(draft.discount_bps)}
                    onInput={(e) => {
                      const z = Number(e.detail.value)
                      setDraft((d) => ({ ...d, discount_bps: z > 0 && z < 10 ? Math.round(z * 1000) : 0 }))
                    }}
                    placeholder="8"
                  />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="block text-xs text-muted-foreground mb-1">最高减免(元)</Text>
                  <Input
                    className="w-full"
                    type="digit"
                    value={`${draft.discount_cap_cent || ''}`}
                    onInput={(e) => setDraft((d) => ({ ...d, discount_cap_cent: Number(e.detail.value) || 0 }))}
                    placeholder="填 0 表示不限"
                  />
                </View>
              </View>
            )}

            {(draft.kind === 'goods' || draft.kind === 'item_discount') && (
              <View className="mb-3">
                <Text className="block text-xs text-muted-foreground mb-1">
                  {draft.kind === 'goods'
                    ? '中奖商品（从门店已上架商品中选择，中奖后自动生成核销订单）'
                    : '指定商品（从门店已上架商品中选择，仅该商品下单可用）'}
                </Text>
                <View
                  onClick={() => setPickerOpen(true)}
                  className="flex flex-row items-center justify-between bg-muted rounded-xl px-3 h-10"
                >
                  <Text
                    className={`block text-sm truncate ${(draft.product_names || []).length ? 'text-foreground' : 'text-muted-foreground'}`}
                  >
                    {(draft.product_names || []).join('、') || '点击选择商品'}
                  </Text>
                  <ChevronRight size={16} color="#9CA3AF" />
                </View>
              </View>
            )}

            <View className="flex flex-row gap-3 mb-3">
              <View className="flex-1 min-w-0">
                <Text className="block text-xs text-muted-foreground mb-1">投放库存(份)</Text>
                <Input
                  className="w-full"
                  type="number"
                  value={`${draft.initial_stock || ''}`}
                  onInput={(e) => setDraft((d) => ({ ...d, initial_stock: Number(e.detail.value) || 0 }))}
                  placeholder="100"
                />
              </View>
              <View className="flex-1 min-w-0">
                <Text className="block text-xs text-muted-foreground mb-1">中奖概率(%)</Text>
                <Input
                  className="w-full"
                  type="number"
                  value={`${draft.weight || ''}`}
                  onInput={(e) => {
                    const n = Number(e.detail.value) || 0
                    const remain = Math.max(0, 100 - tierUsedRate)
                    if (n > remain) {
                      Taro.showToast({ title: `本档剩余可设置 ${remain}%`, icon: 'none' })
                    }
                    setDraft((d) => ({ ...d, weight: Math.min(remain, Math.max(0, n)) }))
                  }}
                  placeholder="50"
                />
              </View>
            </View>

            <Button className="w-full rounded-full bg-foreground h-11 mt-1" onClick={addReward}>
              <Plus size={15} color="#fff" />
              <Text className="text-white text-sm ml-1">添加到 {tier} 人池</Text>
            </Button>
          </CardContent>
        </Card>

        {/* 兜底奖配置 */}
        <Card className="mb-4">
          <CardHeader className="pb-1">
            <CardTitle className="text-base">兜底奖 · 抽空后补位</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-2">
            <Text className="block text-xs text-muted-foreground mb-3">
              正常奖品份数抽完、或这 30 秒没摇中时补位。「谢谢惠顾」只出文案不发券；「发个奖品」会按份数实发。
            </Text>
            {(() => {
              const fb = fallbacks[Number(activeTier)] || defaultThanks()
              const updateFb = (patch: Partial<RewardDraft>) =>
                setFallbacks((f) => ({
                  ...f,
                  [Number(activeTier)]: { ...(f[Number(activeTier)] || defaultThanks()), ...patch },
                }))
              return (
                <View>
                  <View className="flex flex-row gap-2 mb-3">
                    {(
                      [
                        ['thanks', '谢谢惠顾'],
                        ['prize', '发个奖品'],
                      ] as const
                    ).map(([m, label]) => (
                      <View
                        key={m}
                        onClick={() => updateFb({ kind: m === 'thanks' ? 'thanks' : 'cash' })}
                        className={`flex-1 h-9 flex flex-row items-center justify-center rounded-full ${fb.kind === 'thanks' ? (m === 'thanks' ? 'bg-primary' : 'bg-muted') : m === 'prize' ? 'bg-primary' : 'bg-muted'}`}
                      >
                        <Text
                          className={`block text-xs font-semibold leading-none text-center ${fb.kind === 'thanks' ? (m === 'thanks' ? 'text-white' : 'text-foreground') : m === 'prize' ? 'text-white' : 'text-foreground'}`}
                        >
                          {label}
                        </Text>
                      </View>
                    ))}
                  </View>

                  <View className="mb-3">
                    <Text className="block text-xs text-muted-foreground mb-1">
                      {fb.kind === 'thanks' ? '兜底文案标题' : '兜底奖品名称'}
                    </Text>
                    <Input
                      className="w-full"
                      value={fb.title}
                      onInput={(e) => updateFb({ title: e.detail.value })}
                      placeholder={fb.kind === 'thanks' ? '差一点点就中了' : '如：安慰奖·柠檬水'}
                    />
                  </View>

                  <View className="mb-3">
                    <Text className="block text-xs text-muted-foreground mb-1">副文案（俏皮一点更讨喜）</Text>
                    <Input
                      className="w-full"
                      value={fb.subtitle || ''}
                      onInput={(e) => updateFb({ subtitle: e.detail.value })}
                      placeholder="好运正在赶来的路上，缓一秒再摇更灵～"
                    />
                  </View>

                  {fb.kind !== 'thanks' && (
                    <View>
                      <View className="flex flex-row gap-2 mb-3">
                        {(['cash', 'goods'] as const).map((k) => (
                          <View
                            key={k}
                            onClick={() => updateFb({ kind: k })}
                            className={`flex-1 h-9 flex flex-row items-center justify-center rounded-full ${fb.kind === k ? 'bg-primary' : 'bg-muted'}`}
                          >
                            <Text
                              className={`block text-xs font-semibold leading-none text-center ${fb.kind === k ? 'text-white' : 'text-foreground'}`}
                            >
                              {KIND_LABEL[k]}
                            </Text>
                          </View>
                        ))}
                      </View>
                      {fb.kind === 'cash' && (
                        <View className="mb-3">
                          <Text className="block text-xs text-muted-foreground mb-1">面额(元)</Text>
                          <Input
                            className="w-full"
                            type="digit"
                            value={`${fb.amount_cent || ''}`}
                            onInput={(e) => updateFb({ amount_cent: Number(e.detail.value) || 0 })}
                            placeholder="如 3"
                          />
                        </View>
                      )}
                      <View className="mb-3">
                        <Text className="block text-xs text-muted-foreground mb-1">投放库存(份)</Text>
                        <Input
                          className="w-full"
                          type="number"
                          value={`${fb.initial_stock || ''}`}
                          onInput={(e) => updateFb({ initial_stock: Number(e.detail.value) || 0 })}
                          placeholder="100"
                        />
                      </View>
                    </View>
                  )}
                </View>
              )
            })()}
          </CardContent>
        </Card>

        {/* 操作按钮 */}
        <View className="flex flex-row gap-3 mt-1">
          <Button
            className="flex-1 h-12 rounded-full bg-white border border-border"
            disabled={saving}
            onClick={handleSave}
          >
            <Power size={15} color="#2F3542" />
            <Text className="text-foreground text-sm ml-1">{saving ? '保存中…' : '保存草稿'}</Text>
          </Button>
          <Button className="flex-1 h-12 rounded-full bg-primary" disabled={saving} onClick={handlePublish}>
            <Send size={15} color="#fff" />
            <Text className="text-white text-sm font-bold ml-1">保存并发布</Text>
          </Button>
        </View>
        {activity?.enabled && (
          <Button
            className="w-full mt-3 h-11 rounded-full bg-white border border-[#EF4444]"
            onClick={handleTerminate}
          >
            <CircleStop size={15} color="#EF4444" />
            <Text className="text-[#EF4444] text-sm ml-1">紧急终止活动</Text>
          </Button>
        )}
      </View>

      {/* 商品选择弹层：候选全部来自门店已上架商品 */}
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="rounded-3xl">
          <Text className="block text-base font-bold text-foreground mb-1">选择商品</Text>
          <Text className="block text-xs text-muted-foreground mb-2">
            列表来自门店已上架商品，中奖后按此商品发放
          </Text>
          <ScrollView scrollY className="max-h-72">
            {products.length === 0 ? (
              <Text className="block text-sm text-muted-foreground text-center py-6">
                门店还没有上架商品，先去「商品管理」上架吧
              </Text>
            ) : (
              products.map((p) => {
                const picked = (draft.product_ids || []).includes(p.id)
                return (
                  <View
                    key={p.id}
                    onClick={() => toggleProduct(p)}
                    className="flex flex-row items-center justify-between py-3 border-b border-border"
                  >
                    <View className="flex-1 min-w-0 mr-2">
                      <Text className="block text-sm text-foreground truncate">{p.name}</Text>
                      <Text className="block text-xs text-muted-foreground mt-1">
                        ¥{Number(p.price || 0).toFixed(2)}
                      </Text>
                    </View>
                    {picked && <Check size={18} color="#FF4757" />}
                  </View>
                )
              })
            )}
          </ScrollView>
          <Button className="w-full rounded-full bg-primary h-11 mt-3" onClick={() => setPickerOpen(false)}>
            <Text className="text-white text-sm font-bold">确定</Text>
          </Button>
        </DialogContent>
      </Dialog>
    </ScrollView>
  )
}
