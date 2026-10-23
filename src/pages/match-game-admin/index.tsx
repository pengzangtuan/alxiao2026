import { useEffect, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { Settings, ClipboardCheck, ChartColumn, Check, X } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Skeleton } from '@/components/ui/skeleton'
import {
  auditEnrollment,
  getAdminConfig,
  getAdminEnrollments,
  getLoginUser,
  saveAdminConfig,
} from '@/lib/match-game'

const DIFFICULTIES = [
  { key: 'easy', label: '轻松（4 对）' },
  { key: 'standard', label: '标准（6 对）' },
  { key: 'hard', label: '挑战（8 对）' },
  { key: 'expert', label: '大师（10 对）' },
]

export default function MatchGameAdminPage() {
  const [tab, setTab] = useState<'config' | 'audit' | 'stats'>('config')
  const [loading, setLoading] = useState(true)
  const [errMsg, setErrMsg] = useState('')
  const [config, setConfig] = useState<any>(null)
  const [stats, setStats] = useState<any>(null)
  const [enrollments, setEnrollments] = useState<any[]>([])
  const [auditStatus, setAuditStatus] = useState<'pending' | 'approved' | 'all'>('pending')
  const [saving, setSaving] = useState(false)

  const user = getLoginUser()
  const isAdmin = user?.role === 'admin'

  const loadConfig = async () => {
    if (!user) return
    try {
      const res = await getAdminConfig(user.user_id)
      setConfig(res.config)
      setStats(res.stats)
    } catch (e: any) {
      setErrMsg(e?.message || '加载失败')
    }
  }

  const loadEnrollments = async (status = auditStatus) => {
    if (!user) return
    try {
      const res = await getAdminEnrollments(user.user_id, { status, page: 1 })
      setEnrollments(res.list || [])
    } catch (e: any) {
      console.error('[match-game] 报名列表失败', e)
    }
  }

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false)
      setErrMsg('仅平台管理员可进入')
      return
    }
    Promise.all([loadConfig(), loadEnrollments('pending')]).finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const patch = (key: string, value: any) => setConfig((prev: any) => ({ ...prev, [key]: value }))

  const save = async () => {
    if (!user || !config) return
    setSaving(true)
    try {
      const next = await saveAdminConfig({ ...config, admin_user_id: user.user_id })
      setConfig(next)
      Taro.showToast({ title: '配置已保存并生效', icon: 'success' })
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '保存失败', icon: 'none' })
    } finally {
      setSaving(false)
    }
  }

  const audit = async (row: any, action: 'approve' | 'reject') => {
    if (!user) return
    let reason = ''
    if (action === 'reject') {
      const res = await Taro.showModal({
        title: '驳回原因',
      })
      if (!res.confirm) return
      reason = '奖品不符合要求，请更换后重新提交'
    }
    try {
      await auditEnrollment(row.id, { action, reason, admin_user_id: user.user_id })
      Taro.showToast({ title: action === 'approve' ? '已开通' : '已驳回', icon: 'none' })
      loadEnrollments()
    } catch (e: any) {
      Taro.showToast({ title: e?.message || '操作失败', icon: 'none' })
    }
  }

  if (loading) {
    return (
      <View className="min-h-screen bg-background p-4">
        <Skeleton className="h-28 w-full rounded-2xl" />
        <Skeleton className="mt-3 h-40 w-full rounded-2xl" />
      </View>
    )
  }

  return (
    <View className="min-h-screen bg-background px-4 pb-8 pt-4">
      {!!errMsg && (
        <Card className="rounded-2xl border-none">
          <CardContent className="p-6">
            <Text className="block text-center text-sm text-muted-foreground">{errMsg}</Text>
          </CardContent>
        </Card>
      )}

      {isAdmin && !errMsg && (
        <>
          <View className="mb-3 flex gap-2">
            {[
              { key: 'config', label: '玩法配置', icon: Settings },
              { key: 'audit', label: '门店审核', icon: ClipboardCheck },
              { key: 'stats', label: '数据看板', icon: ChartColumn },
            ].map((t) => (
              <Button
                key={t.key}
                size="sm"
                variant={tab === t.key ? 'default' : 'outline'}
                className="flex-1"
                onClick={() => setTab(t.key as any)}
              >
                <t.icon size={14} color={tab === t.key ? '#fff' : '#6B7280'} />
                <Text>{t.label}</Text>
              </Button>
            ))}
          </View>

          {tab === 'config' && config && (
            <>
              <Card className="rounded-2xl border-none shadow-sm">
                <CardContent className="p-4">
                  <View className="flex items-center justify-between">
                    <View>
                      <Text className="block text-sm font-semibold text-foreground">活动总开关</Text>
                      <Text className="block text-xs text-muted-foreground">
                        关闭后所有门店立即停止参与
                      </Text>
                    </View>
                    <Switch
                      checked={!!config.enabled}
                      onCheckedChange={(v) => patch('enabled', v)}
                    />
                  </View>
                </CardContent>
              </Card>

              <Card className="mt-3 rounded-2xl border-none shadow-sm">
                <CardContent className="p-4">
                  <Text className="block text-sm font-semibold text-foreground">难度（牌对数）</Text>
                  <View className="mt-2 flex flex-wrap gap-2">
                    {DIFFICULTIES.map((d) => (
                      <Button
                        key={d.key}
                        size="sm"
                        variant={config.difficulty === d.key ? 'default' : 'outline'}
                        onClick={() => patch('difficulty', d.key)}
                      >
                        <Text>{d.label}</Text>
                      </Button>
                    ))}
                  </View>
                  <Text className="mt-2 block text-xs text-muted-foreground">
                    牌数 = 对数 × 2，牌太多会显著降低通关率
                  </Text>
                </CardContent>
              </Card>

              <Card className="mt-3 rounded-2xl border-none shadow-sm">
                <CardContent className="p-4">
                  <View className="flex items-center justify-between">
                    <Text className="block text-sm text-foreground">单局时长（秒）</Text>
                    <View className="flex items-center gap-3">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => patch('timeLimitSec', Math.max(20, Number(config.timeLimitSec) - 10))}
                      >
                        <Text>-</Text>
                      </Button>
                      <Text className="block text-base font-semibold text-foreground">
                        {config.timeLimitSec}
                      </Text>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => patch('timeLimitSec', Math.min(300, Number(config.timeLimitSec) + 10))}
                      >
                        <Text>+</Text>
                      </Button>
                    </View>
                  </View>
                  <View className="mt-3 flex items-center justify-between">
                    <Text className="block text-sm text-foreground">每人每日总次数</Text>
                    <View className="flex items-center gap-3">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => patch('dailyPlayLimit', Math.max(1, Number(config.dailyPlayLimit) - 1))}
                      >
                        <Text>-</Text>
                      </Button>
                      <Text className="block text-base font-semibold text-foreground">
                        {config.dailyPlayLimit}
                      </Text>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => patch('dailyPlayLimit', Math.min(20, Number(config.dailyPlayLimit) + 1))}
                      >
                        <Text>+</Text>
                      </Button>
                    </View>
                  </View>
                  <View className="mt-3 flex items-center justify-between">
                    <View>
                      <Text className="block text-sm text-foreground">开放盲盒</Text>
                      <Text className="block text-xs text-muted-foreground">
                        关闭后只能领必得奖品
                      </Text>
                    </View>
                    <Switch
                      checked={!!config.blindboxEnabled}
                      onCheckedChange={(v) => patch('blindboxEnabled', v)}
                    />
                  </View>
                  <View className="mt-3 flex items-center justify-between">
                    <View>
                      <Text className="block text-sm text-foreground">盲盒未中自动保底</Text>
                      <Text className="block text-xs text-muted-foreground">
                        建议开启，避免顾客空手而归
                      </Text>
                    </View>
                    <Switch
                      checked={!!config.blindboxFallbackToGuaranteed}
                      onCheckedChange={(v) => patch('blindboxFallbackToGuaranteed', v)}
                    />
                  </View>
                </CardContent>
              </Card>

              <Card className="mt-3 rounded-2xl border-none shadow-sm">
                <CardContent className="p-4">
                  <Label>
                    <Text className="block text-sm font-semibold text-foreground">玩法说明文案</Text>
                  </Label>
                  <View className="mt-2 rounded-xl bg-muted p-3">
                    <Textarea
                      value={config.rulesText}
                      style={{ width: '100%', minHeight: '80px', backgroundColor: 'transparent' }}
                      onInput={(e) => patch('rulesText', e.detail.value)}
                    />
                  </View>
                </CardContent>
              </Card>

              <Button className="mt-4 w-full" disabled={saving} onClick={save}>
                <Text>{saving ? '保存中…' : '保存并生效'}</Text>
              </Button>
            </>
          )}

          {tab === 'audit' && (
            <>
              <View className="mb-3 flex gap-2">
                {[
                  { key: 'pending', label: '待审核' },
                  { key: 'approved', label: '已通过' },
                  { key: 'all', label: '全部' },
                ].map((s) => (
                  <Button
                    key={s.key}
                    size="sm"
                    variant={auditStatus === s.key ? 'default' : 'outline'}
                    className="flex-1"
                    onClick={() => {
                      setAuditStatus(s.key as any)
                      loadEnrollments(s.key as any)
                    }}
                  >
                    <Text>{s.label}</Text>
                  </Button>
                ))}
              </View>

              {enrollments.length === 0 && (
                <Card className="rounded-2xl border-none">
                  <CardContent className="p-6">
                    <Text className="block text-center text-sm text-muted-foreground">
                      暂无报名记录
                    </Text>
                  </CardContent>
                </Card>
              )}

              <View className="flex flex-col gap-3">
                {enrollments.map((row) => (
                  <Card key={row.id} className="rounded-2xl border-none shadow-sm">
                    <CardContent className="p-3">
                      <View className="flex items-center justify-between">
                        <Text className="block text-sm font-semibold text-foreground">
                          {row.merchant?.name || `门店 ${row.merchant_id}`}
                        </Text>
                        <Badge variant={row.enroll_status === 'approved' ? 'default' : 'secondary'}>
                          <Text>
                            {row.enroll_status === 'approved'
                              ? '已通过'
                              : row.enroll_status === 'pending'
                                ? '待审核'
                                : '已驳回'}
                          </Text>
                        </Badge>
                      </View>
                      <Text className="mt-1 block text-xs text-muted-foreground">
                        {row.contact || '未填写联系人'} · {row.phone || '未填电话'}
                      </Text>
                      <Text className="mt-1 block text-xs text-muted-foreground">
                        必得 {row.guaranteed_count} 份 · 盲盒 {row.blindbox_count} 份
                      </Text>
                      {row.enroll_status === 'pending' && (
                        <View className="mt-3 flex gap-2">
                          <Button size="sm" className="flex-1" onClick={() => audit(row, 'approve')}>
                            <Check size={14} color="#fff" />
                            <Text>通过</Text>
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="flex-1"
                            onClick={() => audit(row, 'reject')}
                          >
                            <X size={14} color="#6B7280" />
                            <Text>驳回</Text>
                          </Button>
                        </View>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </View>
            </>
          )}

          {tab === 'stats' && stats && (
            <>
              <View className="flex flex-wrap gap-3">
                {[
                  { label: '已开通门店', value: stats.approved_merchants },
                  { label: '待审核门店', value: stats.pending_merchants },
                  { label: '累计开局', value: stats.sessions },
                  { label: '通关局数', value: stats.wins },
                  { label: '发奖份数', value: stats.draws },
                  { label: '通关率', value: `${stats.win_rate}%` },
                ].map((s) => (
                  <Card key={s.label} className="w-1/2 flex-1 rounded-2xl border-none shadow-sm">
                    <CardContent className="p-4">
                      <Text className="block text-xs text-muted-foreground">{s.label}</Text>
                      <Text className="mt-1 block text-xl font-bold text-foreground">{s.value}</Text>
                    </CardContent>
                  </Card>
                ))}
              </View>
              <Button
                variant="outline"
                className="mt-4 w-full"
                onClick={() => {
                  loadConfig()
                  Taro.showToast({ title: '已刷新', icon: 'none' })
                }}
              >
                <Text>刷新数据</Text>
              </Button>
            </>
          )}
        </>
      )}
    </View>
  )
}
