import { useEffect, useState } from 'react'
import { View, Text, Image, ScrollView } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { Gift, Trophy, MapPin, Sparkles, Ticket, ChevronRight, CircleQuestionMark } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
} from '@/components/ui/alert-dialog'
import {
  getLoginUser,
  getMerchants,
  getRecords,
  getRules,
  type MerchantCard,
} from '@/lib/match-game'

export default function MatchGamePickerPage() {
  const [loading, setLoading] = useState(true)
  const [merchants, setMerchants] = useState<MerchantCard[]>([])
  const [remaining, setRemaining] = useState(0)
  const [enabled, setEnabled] = useState(true)
  const [recent, setRecent] = useState<any[]>([])
  const [rules, setRules] = useState<any>(null)
  const [showRules, setShowRules] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  const load = async () => {
    const user = getLoginUser()
    if (!user) {
      setLoading(false)
      setErrMsg('请先登录后再参与活动')
      return
    }
    setLoading(true)
    setErrMsg('')
    try {
      let loc: { lat?: number; lng?: number } = {}
      try {
        const pos = await Taro.getLocation({ type: 'gcj02' })
        loc = { lat: pos.latitude, lng: pos.longitude }
      } catch (e) {
        console.log('[match-game] 未授权定位，按默认排序展示')
      }
      const [list, records] = await Promise.all([
        getMerchants(user.user_id, loc),
        getRecords(user.user_id, 1, 3).catch(() => ({ total: 0, list: [] })),
      ])
      setMerchants(list.merchants || [])
      setRemaining(list.remaining || 0)
      setEnabled(!!list.enabled)
      setRecent(records.list || [])
      const r = await getRules().catch(() => null)
      setRules(r)
    } catch (e: any) {
      console.error('[match-game] 加载门店失败', e)
      setErrMsg(e?.message || '加载失败，请下拉重试')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useDidShow(() => {
    load()
  })

  const start = (m: MerchantCard) => {
    if (!enabled) {
      Taro.showToast({ title: '活动暂未开放', icon: 'none' })
      return
    }
    if (m.remaining <= 0) {
      Taro.showToast({ title: '该门店今日次数已用完', icon: 'none' })
      return
    }
    Taro.navigateTo({ url: `/pages/match-game-play/index?merchant_id=${m.merchant_id}` })
  }

  return (
    <View className="min-h-screen bg-background pb-6">
      {/* 活动头图 */}
      <View className="bg-gradient-to-br from-primary to-primary px-4 pb-6 pt-5">
        <View className="flex items-center justify-between">
          <View>
            <Text className="block text-xl font-bold text-primary-foreground">消消乐 · 翻牌赢奖品</Text>
            <Text className="mt-1 block text-sm text-primary-foreground opacity-90">
              限时翻牌配对，通关后到店领奖
            </Text>
          </View>
          <View
            className="flex h-11 w-11 items-center justify-center rounded-full"
            style={{ backgroundColor: 'rgba(255,255,255,0.22)' }}
            onClick={() => setShowRules(true)}
          >
            <CircleQuestionMark size={20} color="#fff" />
          </View>
        </View>

        <View className="mt-4 flex gap-3">
          <View
            className="flex-1 rounded-2xl px-3 py-3"
            style={{ backgroundColor: 'rgba(255,255,255,0.18)' }}
          >
            <Text className="block text-xs text-primary-foreground opacity-90">今日剩余次数</Text>
            <Text className="block text-2xl font-bold text-primary-foreground">{remaining}</Text>
          </View>
          <View
            className="flex-1 rounded-2xl px-3 py-3"
            style={{ backgroundColor: 'rgba(255,255,255,0.18)' }}
            onClick={() => Taro.navigateTo({ url: '/pages/match-game-records/index' })}
          >
            <Text className="block text-xs text-primary-foreground opacity-90">我的奖品</Text>
            <View className="flex items-center gap-1">
              <Text className="text-2xl font-bold text-primary-foreground">{recent.length}</Text>
              <ChevronRight size={16} color="#fff" />
            </View>
          </View>
        </View>
      </View>

      <View className="px-4">
        {/* 最近获奖 */}
        {recent.length > 0 && (
          <Card className="-mt-4 rounded-2xl border-none shadow-md">
            <CardContent className="p-3">
              <View className="mb-2 flex items-center gap-1">
                <Trophy size={16} color="#FF4757" />
                <Text className="block text-sm font-semibold text-foreground">最近获得</Text>
              </View>
              {recent.map((r) => (
                <View
                  key={r.id}
                  className="flex items-center justify-between border-t border-border py-2"
                >
                  <View className="flex items-center gap-2">
                    <Gift size={16} color="#FF8A5B" />
                    <Text className="block text-sm text-foreground">{r.prize_name || '奖品'}</Text>
                  </View>
                  <Text className="block text-xs text-muted-foreground">
                    {r.merchant?.name || ''}
                  </Text>
                </View>
              ))}
            </CardContent>
          </Card>
        )}

        <View className="mb-2 mt-4 flex items-center justify-between">
          <Text className="block text-base font-semibold text-foreground">可参与门店</Text>
          <Text className="block text-xs text-muted-foreground">
            每人每家店每日可玩 {rules?.per_merchant_daily_limit ?? 1} 次
          </Text>
        </View>

        {loading && (
          <View className="flex flex-col gap-3">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-28 w-full rounded-2xl" />
            ))}
          </View>
        )}

        {!loading && !!errMsg && (
          <Card className="rounded-2xl border-none">
            <CardContent className="flex flex-col items-center gap-3 p-6">
              <Ticket size={28} color="#9CA3AF" />
              <Text className="block text-sm text-muted-foreground">{errMsg}</Text>
              <Button size="sm" onClick={load}>
                <Text>重新加载</Text>
              </Button>
            </CardContent>
          </Card>
        )}

        {!loading && !errMsg && merchants.length === 0 && (
          <Card className="rounded-2xl border-none">
            <CardContent className="flex flex-col items-center gap-2 p-6">
              <Sparkles size={28} color="#9CA3AF" />
              <Text className="block text-sm text-muted-foreground">附近门店暂未开放消消乐</Text>
              <Text className="block text-xs text-muted-foreground">邀请常去的门店报名即可参与</Text>
            </CardContent>
          </Card>
        )}

        <ScrollView scrollY className="max-h-none">
          <View className="flex flex-col gap-3">
            {merchants.map((m) => (
              <Card key={m.merchant_id} className="rounded-2xl border-none shadow-sm">
                <CardContent className="p-3">
                  <View className="flex items-start gap-3">
                    {m.logo ? (
                      <Image
                        src={m.logo}
                        className="h-14 w-14 rounded-xl"
                        mode="aspectFill"
                        showMenuByLongpress
                      />
                    ) : (
                      <View className="flex h-14 w-14 items-center justify-center rounded-xl bg-secondary">
                        <Gift size={22} color="#FF4757" />
                      </View>
                    )}
                    <View className="flex-1">
                      <View className="flex items-center justify-between">
                        <Text className="block text-sm font-semibold text-foreground">{m.name}</Text>
                        <Badge variant={m.remaining > 0 ? 'default' : 'secondary'}>
                          <Text>{m.remaining > 0 ? `可玩 ${m.remaining} 次` : '今日已用完'}</Text>
                        </Badge>
                      </View>
                      <View className="mt-1 flex items-center gap-1">
                        <MapPin size={12} color="#9CA3AF" />
                        <Text className="block text-xs text-muted-foreground">
                          {m.address || '门店地址待完善'}
                          {m.distance_km != null ? ` · ${m.distance_km}km` : ''}
                        </Text>
                      </View>
                      <View className="mt-2 flex flex-wrap gap-1">
                        {m.prize_preview.slice(0, 3).map((p, idx) => (
                          <View
                            key={`${m.merchant_id}-${idx}`}
                            className="rounded-full bg-muted px-2 py-1"
                          >
                            <Text className="block text-xs text-foreground">{p.name}</Text>
                          </View>
                        ))}
                        {m.blindbox_enabled && (
                          <View className="rounded-full bg-secondary px-2 py-1">
                            <Text className="block text-xs text-primary">含盲盒</Text>
                          </View>
                        )}
                      </View>
                    </View>
                  </View>
                  <Button
                    className="mt-3 w-full"
                    size="sm"
                    disabled={!enabled || m.remaining <= 0}
                    onClick={() => start(m)}
                  >
                    <Text>{m.remaining > 0 ? '开始挑战' : '今日次数已用完'}</Text>
                  </Button>
                </CardContent>
              </Card>
            ))}
          </View>
        </ScrollView>

        <View className="mt-5 flex items-center justify-center" onClick={() => setShowRules(true)}>
          <Text className="block text-xs text-muted-foreground">查看玩法规则与中奖概率公示 ›</Text>
        </View>
      </View>

      <AlertDialog open={showRules} onOpenChange={setShowRules}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Text>玩法规则</Text>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Text className="block text-sm text-foreground">{rules?.rules_text}</Text>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <View className="mt-2 max-h-64 overflow-y-auto">
            <Text className="block text-xs text-muted-foreground">
              难度：{rules?.difficulty_label}（{rules?.pairs} 对牌）· 限时 {rules?.time_limit_sec} 秒
            </Text>
            <Text className="block text-xs text-muted-foreground">
              每日总次数 {rules?.daily_play_limit} 次，每家门店 {rules?.per_merchant_daily_limit} 次
            </Text>
            {(rules?.probability || []).map((p: any, i: number) => (
              <Text key={i} className="block text-xs text-muted-foreground">
                {p.name}：{p.probability}%
              </Text>
            ))}
            {(rules?.notes || []).map((n: string, i: number) => (
              <Text key={i} className="block text-xs text-muted-foreground">
                · {n}
              </Text>
            ))}
          </View>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setShowRules(false)}>
              <Text>我知道了</Text>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </View>
  )
}
