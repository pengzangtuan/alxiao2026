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
import { Egg, Plus, Trash2, Send, Power, CircleStop } from 'lucide-react-taro'

// ============ 类型 ============

interface RewardDraft {
  id?: string
  kind: 'cash' | 'goods' | 'item_discount'
  title: string
  subtitle?: string
  amount_cent?: number
  min_spend_cent?: number
  discount_bps?: number
  discount_cap_cent?: number
  product_names?: string[]
  validity_days?: number
  initial_stock?: number
  remaining_stock?: number
  weight?: number
  enabled?: boolean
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
}

const KIND_LABEL: Record<string, string> = {
  cash: '现金券',
  goods: '商品券',
  item_discount: '折扣券',
}

function yuanToCent(v: string) {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.round(n * 100)
}

function centToYuan(v?: number) {
  if (!v) return ''
  return (v / 100).toFixed(v % 100 === 0 ? 0 : 2)
}

function toInputDate(iso: string | null | undefined) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => `${n}`.padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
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
  const [teamTtl, setTeamTtl] = useState('24')
  const [claimTtl, setClaimTtl] = useState('24')
  const [rewards, setRewards] = useState<Record<number, RewardDraft[]>>({ 2: [], 3: [], 5: [] })
  const [activeTier, setActiveTier] = useState('2')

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

  const load = useCallback(async (mid: number) => {
    try {
      const res = await Network.request({ url: `/api/team-coupon/admin/config/${mid}`, method: 'GET' })
      const d = (res as { data?: { data?: ConfigData } })?.data?.data
      if (!d) throw new Error('empty config')
      setData(d)
      if (d?.activity) {
        setTitle(d.activity.title || '')
        setSubtitle(d.activity.subtitle || '')
        setStartAt(toInputDate(d.activity.start_at))
        setEndAt(toInputDate(d.activity.end_at))
        setSessionSeconds(`${d.activity.session_seconds || 30}`)
        setTeamTtl(`${d.activity.team_ttl_hours || 24}`)
        setClaimTtl(`${d.activity.claim_ttl_hours || 24}`)
      }
      const map: Record<number, RewardDraft[]> = { 2: [], 3: [], 5: [] }
      d?.tiers?.forEach((t) => {
        map[t.member_count] = t.rewards || []
      })
      setRewards(map)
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

  const totalStock = useMemo(
    () =>
      Object.values(rewards)
        .flat()
        .reduce((s, r) => s + (r.initial_stock || 0), 0),
    [rewards]
  )

  const addReward = () => {
    const tier = Number(activeTier)
    if (!draft.title.trim()) {
      Taro.showToast({ title: '请填写奖品名称', icon: 'none' })
      return
    }
    setRewards((r) => ({ ...r, [tier]: [...r[tier], { ...draft }] }))
    setDraft({ kind: 'cash', title: '', amount_cent: 0, min_spend_cent: 0, initial_stock: 10, weight: 50, validity_days: 7 })
  }

  const removeReward = (tier: number, idx: number) => {
    setRewards((r) => ({ ...r, [tier]: r[tier].filter((_, i) => i !== idx) }))
  }

  const buildPayload = () => {
    const all: (RewardDraft & { member_count: number })[] = []
    Object.entries(rewards).forEach(([k, list]) => {
      list.forEach((r) => all.push({ ...r, member_count: Number(k) }))
    })
    return {
      title: title.trim() || '组队摇券',
      subtitle: subtitle.trim(),
      start_at: startAt ? new Date(startAt).toISOString() : null,
      end_at: endAt ? new Date(endAt).toISOString() : null,
      team_ttl_hours: Number(teamTtl) || 24,
      claim_ttl_hours: Number(claimTtl) || 24,
      session_seconds: Number(sessionSeconds) || 30,
      tier_member_counts: [2, 3, 5],
      rewards: all.map((r) => ({
        member_count: r.member_count,
        kind: r.kind,
        title: r.title.trim(),
        subtitle: r.subtitle || '',
        amount_cent: r.kind === 'cash' ? yuanToCent(`${r.amount_cent}`) : 0,
        min_spend_cent: yuanToCent(`${r.min_spend_cent}`),
        discount_bps: r.discount_bps || 0,
        discount_cap_cent: yuanToCent(`${r.discount_cap_cent}`),
        product_names: r.product_names || [],
        validity_days: r.validity_days || 7,
        initial_stock: r.initial_stock || 0,
        weight: r.weight || 1,
        enabled: true,
      })),
    }
  }

  const handleSave = async () => {
    if (!merchantId) return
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
      <View className="px-5 py-5 pb-10">
        <View className="flex flex-row items-center gap-2 mb-4">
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

        {/* 模块开关 */}
        <Card className="mb-4">
          <CardContent className="p-4 flex flex-row items-center justify-between">
            <View>
              <Text className="block text-sm font-semibold text-foreground">模块开关</Text>
              <Text className="block text-xs text-muted-foreground mt-1">
                开启后，用户可在门店页发起组队摇券
              </Text>
            </View>
            <Switch checked={!!activity?.enabled} onCheckedChange={handleToggle} />
          </CardContent>
        </Card>

        {/* 基础设置 */}
        <Card className="mb-4">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">活动设置</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 flex flex-col gap-3">
            <View>
              <Text className="block text-xs text-muted-foreground mb-1">活动标题</Text>
              <Input value={title} onInput={(e) => setTitle(e.detail.value)} placeholder="如：好券，热乎出炉" />
            </View>
            <View>
              <Text className="block text-xs text-muted-foreground mb-1">活动副标题</Text>
              <Input value={subtitle} onInput={(e) => setSubtitle(e.detail.value)} placeholder="如：组队摇一摇，券券到手" />
            </View>
            <View className="flex flex-row gap-3">
              <View className="flex-1">
                <Text className="block text-xs text-muted-foreground mb-1">开始时间</Text>
                <Input value={startAt} onInput={(e) => setStartAt(e.detail.value)} placeholder="2026-01-01T00:00" />
              </View>
              <View className="flex-1">
                <Text className="block text-xs text-muted-foreground mb-1">结束时间</Text>
                <Input value={endAt} onInput={(e) => setEndAt(e.detail.value)} placeholder="2026-12-31T23:59" />
              </View>
            </View>
            <View className="flex flex-row gap-3">
              <View className="flex-1">
                <Text className="block text-xs text-muted-foreground mb-1">摇券时长（秒）</Text>
                <Input type="number" value={sessionSeconds} onInput={(e) => setSessionSeconds(e.detail.value)} />
              </View>
              <View className="flex-1">
                <Text className="block text-xs text-muted-foreground mb-1">组队有效期（小时）</Text>
                <Input type="number" value={teamTtl} onInput={(e) => setTeamTtl(e.detail.value)} />
              </View>
              <View className="flex-1">
                <Text className="block text-xs text-muted-foreground mb-1">领取有效期（小时）</Text>
                <Input type="number" value={claimTtl} onInput={(e) => setClaimTtl(e.detail.value)} />
              </View>
            </View>
          </CardContent>
        </Card>

        {/* 奖池配置 */}
        <Card className="mb-4">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">奖池配置（共 {totalStock} 份）</CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <Tabs value={activeTier} onValueChange={setActiveTier}>
              <TabsList className="w-full mb-3">
                <TabsTrigger value="2" className="flex-1">2人池</TabsTrigger>
                <TabsTrigger value="3" className="flex-1">3人池</TabsTrigger>
                <TabsTrigger value="5" className="flex-1">5人池</TabsTrigger>
              </TabsList>
            </Tabs>

            <View className="flex flex-col gap-2 mb-4">
              {(rewards[tier] || []).length === 0 && (
                <Text className="block text-xs text-muted-foreground py-3 text-center">
                  {tier}人池还没有奖品，在下方添加
                </Text>
              )}
              {(rewards[tier] || []).map((r, i) => (
                <View key={i} className="bg-muted rounded-xl px-3 py-2 flex flex-row items-center gap-2">
                  <Badge className="bg-white border-none text-primary">
                    <Text className="text-xs">{KIND_LABEL[r.kind]}</Text>
                  </Badge>
                  <View className="flex-1">
                    <Text className="block text-sm font-semibold text-foreground">{r.title}</Text>
                    <Text className="block text-xs text-muted-foreground">
                      {r.kind === 'cash' && `满${centToYuan(yuanToCent(`${r.min_spend_cent}`))}减${centToYuan(yuanToCent(`${r.amount_cent}`))}`}
                      {r.kind === 'goods' && '商品券（到店核销）'}
                      {r.kind === 'item_discount' && `指定商品${r.discount_bps ? (10000 - r.discount_bps) / 1000 : ''}折`}
                      {` · 库存${r.remaining_stock ?? r.initial_stock ?? 0} · 权重${r.weight ?? 1}`}
                    </Text>
                  </View>
                  <View onClick={() => removeReward(tier, i)}>
                    <Trash2 size={16} color="#8E8E9A" />
                  </View>
                </View>
              ))}
            </View>

            {/* 新增奖品 */}
            <View className="bg-muted rounded-2xl p-3">
              <Text className="block text-xs font-semibold text-muted-foreground mb-2">添加奖品到 {tier} 人池</Text>
              <View className="flex flex-row gap-2 mb-2">
                {(['cash', 'goods', 'item_discount'] as const).map((k) => (
                  <View
                    key={k}
                    onClick={() => setDraft((d) => ({ ...d, kind: k }))}
                    className={`flex-1 rounded-full py-2 items-center ${draft.kind === k ? 'bg-primary' : 'bg-white'}`}
                  >
                    <Text className={`text-xs font-semibold ${draft.kind === k ? 'text-white' : 'text-foreground'}`}>
                      {KIND_LABEL[k]}
                    </Text>
                  </View>
                ))}
              </View>
              <Input
                className="mb-2"
                value={draft.title}
                onInput={(e) => setDraft((d) => ({ ...d, title: e.detail.value }))}
                placeholder={draft.kind === 'cash' ? '如：10元现金券' : draft.kind === 'goods' ? '如：招牌奶茶' : '如：招牌烤鱼8折'}
              />
              <View className="flex flex-row gap-2 mb-2">
                {draft.kind === 'cash' && (
                  <>
                    <Input
                      className="flex-1"
                      type="digit"
                      value={`${draft.amount_cent ?? ''}`}
                      onInput={(e) => setDraft((d) => ({ ...d, amount_cent: Number(e.detail.value) || 0 }))}
                      placeholder="面额(元)"
                    />
                    <Input
                      className="flex-1"
                      type="digit"
                      value={`${draft.min_spend_cent ?? ''}`}
                      onInput={(e) => setDraft((d) => ({ ...d, min_spend_cent: Number(e.detail.value) || 0 }))}
                      placeholder="门槛(元)"
                    />
                  </>
                )}
                {draft.kind === 'item_discount' && (
                  <Input
                    className="flex-1"
                    type="number"
                    value={draft.discount_bps ? `${(10000 - draft.discount_bps) / 1000}` : ''}
                    onInput={(e) => {
                      const z = Number(e.detail.value)
                      setDraft((d) => ({ ...d, discount_bps: z > 0 && z < 10 ? Math.round(10000 - z * 1000) : 0 }))
                    }}
                    placeholder="折扣(如8填8)"
                  />
                )}
                <Input
                  className="flex-1"
                  type="number"
                  value={`${draft.initial_stock ?? ''}`}
                  onInput={(e) => setDraft((d) => ({ ...d, initial_stock: Number(e.detail.value) || 0 }))}
                  placeholder="库存"
                />
                <Input
                  className="flex-1"
                  type="number"
                  value={`${draft.weight ?? ''}`}
                  onInput={(e) => setDraft((d) => ({ ...d, weight: Number(e.detail.value) || 1 }))}
                  placeholder="权重"
                />
              </View>
              {draft.kind === 'item_discount' && (
                <Input
                  className="mb-2"
                  value={(draft.product_names || []).join('、')}
                  onInput={(e) =>
                    setDraft((d) => ({
                      ...d,
                      product_names: e.detail.value.split(/[、,，]/).map((s) => s.trim()).filter(Boolean),
                    }))
                  }
                  placeholder="指定商品名，用顿号分隔"
                />
              )}
              <Button className="w-full rounded-full bg-foreground text-white h-10 text-sm" onClick={addReward}>
                <Plus size={15} color="#fff" />
                <Text className="text-white text-sm ml-1">添加奖品</Text>
              </Button>
            </View>
          </CardContent>
        </Card>

        {/* 操作按钮 */}
        <View className="flex flex-row gap-3">
          <Button
            className="flex-1 h-12 rounded-full bg-white border border-border text-foreground text-sm"
            disabled={saving}
            onClick={handleSave}
          >
            <Power size={15} color="#2F3542" />
            <Text className="text-foreground text-sm ml-1">{saving ? '保存中…' : '保存草稿'}</Text>
          </Button>
          <Button
            className="flex-1 h-12 rounded-full bg-primary text-white text-sm font-bold"
            disabled={saving}
            onClick={handlePublish}
          >
            <Send size={15} color="#fff" />
            <Text className="text-white text-sm ml-1">保存并发布</Text>
          </Button>
        </View>
        {activity?.enabled && (
          <Button
            className="w-full mt-3 h-11 rounded-full bg-white border border-[#EF4444] text-[#EF4444] text-sm"
            onClick={handleTerminate}
          >
            <CircleStop size={15} color="#EF4444" />
            <Text className="text-[#EF4444] text-sm ml-1">紧急终止活动</Text>
          </Button>
        )}
      </View>
    </ScrollView>
  )
}
