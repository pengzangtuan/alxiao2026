import { useEffect, useMemo, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import { Gift, Check, Send, Power, Dices } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  enrollMerchant,
  getLoginUser,
  getMerchantConfig,
  offlineMerchant,
  saveMerchantConfig,
} from '@/lib/match-game'

export default function MatchGameTenantPage() {
  const router = useRouter()
  const [merchantId, setMerchantId] = useState<number>(0)
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<any>(null)
  const [errMsg, setErrMsg] = useState('')

  const [contact, setContact] = useState('')
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')

  const [guaranteedIds, setGuaranteedIds] = useState<string[]>([])
  const [blindboxIds, setBlindboxIds] = useState<string[]>([])
  const [dailyLimit, setDailyLimit] = useState(1)
  const [saving, setSaving] = useState(false)
  const [autoApprove, setAutoApprove] = useState(false)

  const user = useMemo(() => getLoginUser(), [])

  const load = async (mid: number) => {
    if (!user) {
      setErrMsg('请先登录商家账号')
      setLoading(false)
      return
    }
    setLoading(true)
    setErrMsg('')
    try {
      const res = await getMerchantConfig(mid, user.user_id)
      setData(res)
      setGuaranteedIds(res.brief?.guaranteed_prize_ids || [])
      setBlindboxIds(res.brief?.blindbox_prize_ids || [])
      setDailyLimit(Number(res.brief?.daily_play_limit || 1))
      setContact(res.enroll?.contact || '')
      setPhone(res.enroll?.phone || '')
    } catch (e: any) {
      console.error('[match-game] 读取门店配置失败', e)
      setErrMsg(e?.message || '读取失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const fromRouter = Number(router.params.merchant_id || 0)
    const mid = fromRouter || Number(user?.merchant_id || 0)
    setMerchantId(mid)
    if (mid) load(mid)
    else {
      setLoading(false)
      setErrMsg('当前账号未绑定门店，请联系平台开通商家权限')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const toggle = (id: string, list: string[], setter: (v: string[]) => void) => {
    if (list.includes(id)) setter(list.filter((x) => x !== id))
    else setter([...list, id])
  }

  const submitEnroll = async () => {
    if (!user || !merchantId) return
    try {
      await enrollMerchant({
        merchant_id: merchantId,
        user_id: user.user_id,
        contact,
        phone,
        note,
      })
      Taro.showToast({ title: '报名已提交，等待平台审核', icon: 'none' })
      load(merchantId)
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '提交失败', icon: 'none' })
    }
  }

  const save = async () => {
    if (!user || !merchantId) return
    if (!guaranteedIds.length && !blindboxIds.length) {
      Taro.showToast({ title: '请至少勾选一份奖品', icon: 'none' })
      return
    }
    setSaving(true)
    try {
      await saveMerchantConfig(merchantId, {
        user_id: user.user_id,
        guaranteed_prize_ids: guaranteedIds,
        blindbox_prize_ids: blindboxIds,
        daily_play_limit: dailyLimit,
      })
      Taro.showToast({ title: '奖品配置已保存', icon: 'success' })
      load(merchantId)
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '保存失败', icon: 'none' })
    } finally {
      setSaving(false)
    }
  }

  const goOffline = () => {
    if (!user || !merchantId) return
    Taro.showModal({
      title: '下线活动？',
      content: '下线后顾客无法再参与，已发出的奖品不受影响',
      success: async (r) => {
        if (!r.confirm) return
        try {
          await offlineMerchant(merchantId, user.user_id)
          Taro.showToast({ title: '已下线', icon: 'none' })
          load(merchantId)
        } catch (e: any) {
          Taro.showToast({ title: e?.message || '操作失败', icon: 'none' })
        }
      },
    })
  }

  const status = data?.enroll?.status || 'none'
  const prizes = (data?.prizes || []) as any[]

  const statusText =
    status === 'approved'
      ? data?.enroll?.enabled
        ? '已开通'
        : '已下线'
      : status === 'pending'
        ? '待审核'
        : status === 'rejected'
          ? '已驳回'
          : '未报名'

  if (loading) {
    return (
      <View className="min-h-screen bg-background p-4">
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="mt-3 h-40 w-full rounded-2xl" />
      </View>
    )
  }

  return (
    <View className="min-h-screen bg-background px-4 pb-8 pt-4">
      {!data ? (
        <Card className="rounded-2xl border-none">
          <CardContent className="flex flex-col items-center gap-2 p-6">
            <Text className="block text-sm text-muted-foreground">{errMsg}</Text>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className="rounded-2xl border-none shadow-sm">
            <CardContent className="p-4">
              <View className="flex items-center justify-between">
                <Text className="block text-base font-semibold text-foreground">
                  {data.merchant?.name}
                </Text>
                <Badge variant={status === 'approved' ? 'default' : 'secondary'}>
                  <Text>{statusText}</Text>
                </Badge>
              </View>
              <Text className="mt-1 block text-xs text-muted-foreground">
                {data.playable ? '顾客正在参与中，继续配置可提升吸引力' : '按提示完成配置即可开通'}
              </Text>
              {status === 'rejected' && !!data?.enroll?.reject_reason && (
                <View className="mt-2 rounded-xl bg-muted px-3 py-2">
                  <Text className="block text-xs text-destructive">
                    驳回原因：{data.enroll.reject_reason}
                  </Text>
                </View>
              )}
            </CardContent>
          </Card>

          {(status === 'none' || status === 'rejected') && (
            <Card className="mt-3 rounded-2xl border-none shadow-sm">
              <CardContent className="p-4">
                <Text className="block text-sm font-semibold text-foreground">报名开通消消乐</Text>
                <View className="mt-3">
                  <Label>
                    <Text className="block text-xs text-muted-foreground">联系人</Text>
                  </Label>
                  <View className="mt-1 rounded-xl bg-muted px-3 py-2">
                    <Input
                      value={contact}
                      placeholder="请输入联系人姓名"
                      onInput={(e) => setContact(e.detail.value)}
                    />
                  </View>
                </View>
                <View className="mt-3">
                  <Label>
                    <Text className="block text-xs text-muted-foreground">联系电话</Text>
                  </Label>
                  <View className="mt-1 rounded-xl bg-muted px-3 py-2">
                    <Input
                      value={phone}
                      type="number"
                      placeholder="方便平台审核联系"
                      onInput={(e) => setPhone(e.detail.value)}
                    />
                  </View>
                </View>
                <View className="mt-3">
                  <Label>
                    <Text className="block text-xs text-muted-foreground">备注</Text>
                  </Label>
                  <View className="mt-1 rounded-xl bg-muted px-3 py-2">
                    <Input
                      value={note}
                      placeholder="可填写活动诉求"
                      onInput={(e) => setNote(e.detail.value)}
                    />
                  </View>
                </View>
                <Button className="mt-4 w-full" onClick={submitEnroll}>
                  <Send size={16} color="#fff" />
                  <Text>提交报名</Text>
                </Button>
              </CardContent>
            </Card>
          )}

          {status === 'pending' && (
            <Card className="mt-3 rounded-2xl border-none">
              <CardContent className="p-4">
                <Text className="block text-sm text-foreground">报名已提交，平台审核通过后即可配置奖品</Text>
                <Text className="mt-1 block text-xs text-muted-foreground">
                  审核一般 1 个工作日内完成
                </Text>
              </CardContent>
            </Card>
          )}

          {status === 'approved' && (
            <>
              <Card className="mt-3 rounded-2xl border-none shadow-sm">
                <CardContent className="p-4">
                  <View className="flex items-center gap-2">
                    <Gift size={16} color="#FF4757" />
                    <Text className="block text-sm font-semibold text-foreground">
                      必得奖品（通关必给）
                    </Text>
                  </View>
                  <Text className="mt-1 block text-xs text-muted-foreground">
                    顾客选择「直接领奖」时发放，建议选成本可控的引流品
                  </Text>
                  <View className="mt-2 flex flex-col gap-2">
                    {prizes.length === 0 && (
                      <Text className="block text-xs text-muted-foreground">
                        门店还没有奖品，请先在小程序后台创建奖品
                      </Text>
                    )}
                    {prizes.map((p) => {
                      const checked = guaranteedIds.includes(p.id)
                      return (
                        <View
                          key={p.id}
                          className={`flex items-center justify-between rounded-xl px-3 py-2 ${checked ? 'bg-secondary' : 'bg-muted'}`}
                          onClick={() => toggle(p.id, guaranteedIds, setGuaranteedIds)}
                        >
                          <View>
                            <Text className="block text-sm text-foreground">{p.name}</Text>
                            <Text className="block text-xs text-muted-foreground">
                              库存 {p.stock} · {p.prize_type}
                            </Text>
                          </View>
                          {checked ? (
                            <Check size={18} color="#FF4757" />
                          ) : (
                            <View className="h-4 w-4 rounded-full border border-border" />
                          )}
                        </View>
                      )
                    })}
                  </View>
                </CardContent>
              </Card>

              <Card className="mt-3 rounded-2xl border-none shadow-sm">
                <CardContent className="p-4">
                  <View className="flex items-center gap-2">
                    <Dices size={16} color="#FF8A5B" />
                    <Text className="block text-sm font-semibold text-foreground">盲盒奖品（概率池）</Text>
                  </View>
                  <Text className="mt-1 block text-xs text-muted-foreground">
                    按奖品权重随机，未中时自动回落为必得奖品
                  </Text>
                  <View className="mt-2 flex flex-col gap-2">
                    {prizes.map((p) => {
                      const checked = blindboxIds.includes(p.id)
                      return (
                        <View
                          key={p.id}
                          className={`flex items-center justify-between rounded-xl px-3 py-2 ${checked ? 'bg-secondary' : 'bg-muted'}`}
                          onClick={() => toggle(p.id, blindboxIds, setBlindboxIds)}
                        >
                          <View>
                            <Text className="block text-sm text-foreground">{p.name}</Text>
                            <Text className="block text-xs text-muted-foreground">
                              权重 {Number(p.probability || 0)} · 库存 {p.stock}
                            </Text>
                          </View>
                          {checked ? (
                            <Check size={18} color="#FF4757" />
                          ) : (
                            <View className="h-4 w-4 rounded-full border border-border" />
                          )}
                        </View>
                      )
                    })}
                  </View>
                </CardContent>
              </Card>

              <Card className="mt-3 rounded-2xl border-none shadow-sm">
                <CardContent className="p-4">
                  <View className="flex items-center justify-between">
                    <Text className="block text-sm font-semibold text-foreground">
                      每人每日可玩次数
                    </Text>
                    <View className="flex items-center gap-3">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDailyLimit(Math.max(1, dailyLimit - 1))}
                      >
                        <Text>-</Text>
                      </Button>
                      <Text className="block text-base font-semibold text-foreground">
                        {dailyLimit}
                      </Text>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDailyLimit(Math.min(10, dailyLimit + 1))}
                      >
                        <Text>+</Text>
                      </Button>
                    </View>
                  </View>
                  <View className="mt-3 flex items-center justify-between">
                    <View>
                      <Text className="block text-sm text-foreground">展示在门店首页</Text>
                      <Text className="block text-xs text-muted-foreground">
                        关闭后仅通过链接进入（原型演示开关）
                      </Text>
                    </View>
                    <Switch checked={autoApprove} onCheckedChange={setAutoApprove} />
                  </View>
                </CardContent>
              </Card>

              <Button className="mt-4 w-full" disabled={saving} onClick={save}>
                <Text>{saving ? '保存中…' : '保存奖品配置'}</Text>
              </Button>
              <Button variant="outline" className="mt-2 w-full" onClick={goOffline}>
                <Power size={16} color="#6B7280" />
                <Text>下线活动</Text>
              </Button>
            </>
          )}
        </>
      )}
    </View>
  )
}
