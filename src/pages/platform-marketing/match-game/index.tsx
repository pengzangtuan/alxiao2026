import { useCallback, useEffect, useMemo, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { Settings2, ShieldCheck, Check, X, RefreshCw, Info, Users, TrendingUp } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'
import { MatchGameAdManager } from '@/components/match-game/ad-manager'

type DifficultyValue = 'easy' | 'normal' | 'hard'

interface GameConfig {
  enabled: boolean
  difficulty: DifficultyValue
  dailyPlayLimit: number
}

interface LevelItem {
  level: number
  name: string
  boardRows: number
  boardCols: number
  colorCount: number
  moveLimit: number
  targetCount: number
  rewardTag: string
}

interface EnrollmentItem {
  id: string
  merchantId: number
  merchantName: string
  enrollStatus: string
  enrollAt: string
  guaranteedPrizeIds: string[]
  blindboxPrizeIds: string[]
  dailyPlayLimit: number
  rejectReason?: string
}

const DIFFICULTY_OPTIONS: { value: DifficultyValue; label: string; description: string }[] = [
  { value: 'easy', label: '简单', description: '步数更充裕、目标更少，适合新手引流' },
  { value: 'normal', label: '标准', description: '系统推荐，5 关难度均衡递增' },
  { value: 'hard', label: '困难', description: '步数收紧、目标更多，适合进阶挑战' },
]

const DEFAULT_CONFIG: GameConfig = {
  enabled: true,
  difficulty: 'normal',
  dailyPlayLimit: 3,
}

/** 系统设计的 5 个关卡基准参数（与后端 DEFAULT_MATCH_GAME_LEVELS 严格对齐） */
const BASE_LEVELS: LevelItem[] = [
  { level: 1, name: '轻松入门', boardRows: 7, boardCols: 7, colorCount: 4, moveLimit: 30, targetCount: 2, rewardTag: '热身局，熟悉棋盘基本都能过关' },
  { level: 2, name: '小试身手', boardRows: 7, boardCols: 7, colorCount: 4, moveLimit: 28, targetCount: 3, rewardTag: '三个收集目标，开始要挑颜色' },
  { level: 3, name: '渐入佳境', boardRows: 7, boardCols: 7, colorCount: 4, moveLimit: 24, targetCount: 3, rewardTag: '目标拉高，连锁才够用' },
  { level: 4, name: '高手过招', boardRows: 7, boardCols: 7, colorCount: 4, moveLimit: 23, targetCount: 3, rewardTag: '步数收紧，每次交换都要算' },
  { level: 5, name: '挑战极限', boardRows: 7, boardCols: 7, colorCount: 5, moveLimit: 26, targetCount: 2, rewardTag: '五色上阵，通关就是高手' },
]

/** 3 档难度整体作用于 5 个关卡（与后端 applyMatchGameDifficulty 严格对齐） */
const applyDifficulty = (difficulty: DifficultyValue): LevelItem[] => {
  return BASE_LEVELS.map((lv) => {
    if (difficulty === 'normal') return { ...lv }
    if (difficulty === 'easy') {
      return { ...lv, moveLimit: lv.moveLimit + 4, colorCount: Math.max(4, lv.colorCount - 1) }
    }
    return { ...lv, moveLimit: Math.max(10, lv.moveLimit - 3), colorCount: Math.min(5, lv.colorCount + 1) }
  })
}

const STATUS_TEXT: Record<string, string> = {
  none: '未报名',
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
}

const formatTime = (value?: string) => {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export default function PlatformMatchGamePage() {
  const [operatorId, setOperatorId] = useState('')
  const [config, setConfig] = useState<GameConfig>(DEFAULT_CONFIG)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)
  const [list, setList] = useState<EnrollmentItem[]>([])
  const [processing, setProcessing] = useState('')
  const previewLevels = useMemo(() => applyDifficulty(config.difficulty), [config.difficulty])

  const loadConfig = useCallback(async (operator: string) => {
    if (!operator) return
    try {
      const res = await Network.request({ url: `/api/match-game/admin/config?operator_id=${encodeURIComponent(operator)}` })
      console.log('[PlatformMatchGame] 全局配置:', res.data)
      const data = res.data?.data
      if (data) {
        setConfig({ ...DEFAULT_CONFIG, ...data })
      }
    } catch (error) {
      console.error('[PlatformMatchGame] 加载全局配置失败:', error)
    }
  }, [])

  const loadEnrollments = useCallback(async (operator: string) => {
    if (!operator) return
    setLoading(true)
    try {
      const res = await Network.request({
        url: `/api/match-game/admin/enrollments?status=pending&size=50&operator_id=${encodeURIComponent(operator)}`,
      })
      console.log('[PlatformMatchGame] 待审核报名:', res.data)
      setList(res.data?.data?.list || [])
    } catch (error) {
      console.error('[PlatformMatchGame] 加载报名列表失败:', error)
      Taro.showToast({ title: '仅平台管理员可查看报名', icon: 'none' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    ensureLogin()
      .then((uid) => {
        const operator = uid || ''
        setOperatorId(operator)
        loadConfig(operator)
        loadEnrollments(operator)
      })
      .catch((error) => console.error('[PlatformMatchGame] 获取登录态失败:', error))
  }, [loadConfig, loadEnrollments])

  const saveConfig = async () => {
    if (saving || !operatorId) return
    setSaving(true)
    try {
      const res = await Network.request({
        url: '/api/match-game/admin/config',
        method: 'PUT',
        data: {
          operator_id: operatorId,
          enabled: config.enabled,
          difficulty: config.difficulty,
          dailyPlayLimit: Number(config.dailyPlayLimit) || 3,
        },
      })
      console.log('[PlatformMatchGame] 保存全局配置:', res.data)
      if (res.data?.code === 200) {
        Taro.showToast({ title: '已保存', icon: 'success' })
        if (res.data?.data) setConfig({ ...DEFAULT_CONFIG, ...res.data.data })
      } else {
        Taro.showToast({ title: res.data?.msg || '保存失败', icon: 'none' })
      }
    } catch (error) {
      console.error('[PlatformMatchGame] 保存全局配置失败:', error)
      Taro.showToast({ title: '保存失败', icon: 'none' })
    } finally {
      setSaving(false)
    }
  }

  const audit = async (item: EnrollmentItem, action: 'approve' | 'reject') => {
    if (processing) return
    setProcessing(item.id)
    try {
      const res = await Network.request({
        url: `/api/match-game/admin/enrollments/${item.id}/audit`,
        method: 'POST',
        data: { action, reason: action === 'reject' ? '奖品或门店信息不完整' : '', operator_id: operatorId },
      })
      console.log('[PlatformMatchGame] 审核结果:', res.data)
      if (res.data?.code === 200) {
        Taro.showToast({ title: action === 'approve' ? '已通过' : '已驳回', icon: 'none' })
        loadEnrollments(operatorId)
      } else {
        Taro.showToast({ title: res.data?.msg || '操作失败', icon: 'none' })
      }
    } catch (error) {
      console.error('[PlatformMatchGame] 审核失败:', error)
      Taro.showToast({ title: '操作失败，请重试', icon: 'none' })
    } finally {
      setProcessing('')
    }
  }

  const numberField = (label: string, key: keyof GameConfig, hint: string) => (
    <View className="flex flex-row items-center justify-between mb-3">
      <View className="flex-1 pr-2">
        <Text className="block text-[#2B2B2B]" style={{ fontSize: 13 }}>
          {label}
        </Text>
        <Text className="block text-[#B9AEAE] mt-1" style={{ fontSize: 10 }}>
          {hint}
        </Text>
      </View>
      <View style={{ width: 96, borderRadius: 12, border: '1px solid #F0DCDC', background: '#FFF9F7', overflow: 'hidden' }}>
        <Input
          type="number"
          value={String(config[key] ?? '')}
          onInput={(event) => setConfig((prev) => ({ ...prev, [key]: Number(event.detail.value) || 0 }))}
          className="h-11 border-0 bg-transparent px-0 py-0 items-center"
          style={{ textAlign: 'center', fontSize: 16, fontWeight: 700, color: '#FF4757' }}
        />
      </View>
    </View>
  )

  return (
    <View className="min-h-screen bg-[#F7F4F4]">
      <View className="px-4 pt-4 pb-8">
          {/* 系统参数 */}
          <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
            <View className="flex flex-row items-center mb-3">
              <Settings2 size={15} color="#FF4757" />
              <Text className="block text-[#2B2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
                消消乐系统参数
              </Text>
              <View className="ml-auto">
                <Switch checked={config.enabled} onCheckedChange={(checked) => setConfig((prev) => ({ ...prev, enabled: checked }))} />
              </View>
            </View>
            <Text className="block text-[#9A8F8F] mb-3" style={{ fontSize: 11 }}>
              {config.enabled ? '活动已开启，玩家可在游戏大厅进入' : '活动已关闭，全部接口返回「活动未开启」'}
            </Text>
            {/* 难度等级（3 档，整体作用于下方 5 个关卡） */}
            <View className="mb-3">
              <Text className="block text-[#2B2B2B] mb-1" style={{ fontSize: 13 }}>
                游戏难度等级
              </Text>
              <Text className="block text-[#B9AEAE] mb-2" style={{ fontSize: 10 }}>
                3 个难度档位整体作用于下方 5 个关卡，5 个关卡参数由系统设计
              </Text>
              <View className="flex flex-row" style={{ gap: 8 }}>
                {DIFFICULTY_OPTIONS.map((option) => {
                  const active = config.difficulty === option.value
                  return (
                    <View
                      key={option.value}
                      onClick={() => setConfig((prev) => ({ ...prev, difficulty: option.value }))}
                      className="flex-1 flex items-center justify-center"
                      style={{
                        height: 48,
                        borderRadius: 12,
                        border: active ? '2px solid #FF4757' : '1px solid #F0DCDC',
                        background: active ? '#FFF1EC' : '#FFF9F7',
                      }}
                    >
                      <Text className="block font-semibold" style={{ fontSize: 14, color: active ? '#FF4757' : '#2B2B2B' }}>
                        {option.label}
                      </Text>
                    </View>
                  )
                })}
              </View>
              <Text className="block text-[#9A8F8F] mt-2" style={{ fontSize: 10 }}>
                {DIFFICULTY_OPTIONS.find((option) => option.value === config.difficulty)?.description}
              </Text>
            </View>
            {numberField('全平台每日可玩次数', 'dailyPlayLimit', '每人在所有门店的每日总次数')}
            <Button
              className="w-full mt-1"
              style={{ borderRadius: 999, background: saving ? '#E9E2E2' : '#FF4757' }}
              disabled={saving}
              onClick={saveConfig}
            >
              <Text className="block text-white" style={{ fontSize: 13 }}>
                {saving ? '保存中…' : '保存系统参数'}
              </Text>
            </Button>
          </View>

          {/* 难度梯度 */}
          {previewLevels.length ? (
            <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
              <View className="flex flex-row items-center mb-1">
                <TrendingUp size={15} color="#FF4757" />
                <Text className="block text-[#2B2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
                  五级难度梯度
                </Text>
              </View>
              <Text className="block text-[#9A8F8F] mb-2" style={{ fontSize: 11 }}>
                每轮从第 1 关开始，过关直接进下一关（不消耗次数）；第 1-4 关通关得盲盒领奖机会，第 5 关通关直领必得奖品
              </Text>
              {previewLevels.map(item => (
                <View
                  key={item.level}
                  className="flex flex-row items-center py-2"
                  style={{ borderTop: '1px solid #F7F0F0' }}
                >
                  <View
                    className="flex items-center justify-center"
                    style={{ width: 26, height: 26, borderRadius: 13, background: '#FFF1EC' }}
                  >
                    <Text className="block text-[#FF4757] font-bold" style={{ fontSize: 12 }}>
                      {item.level}
                    </Text>
                  </View>
                  <View className="ml-2" style={{ flex: 1 }}>
                    <Text className="block text-[#2B2B2B] font-semibold" style={{ fontSize: 13 }}>
                      {item.name}
                    </Text>
                    <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                      {item.rewardTag}
                    </Text>
                  </View>
                  <Text className="block text-[#6B5B5B]" style={{ fontSize: 11 }}>
                    {item.boardRows}×{item.boardCols} · {item.colorCount} 色 · {item.moveLimit} 步 · {item.targetCount} 目标
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          {/* 报名审核 */}
          <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
            <View className="flex flex-row items-center mb-2">
              <ShieldCheck size={15} color="#FF4757" />
              <Text className="block text-[#2B2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
                商家报名审核
              </Text>
              <View className="ml-auto flex flex-row items-center" onClick={() => loadEnrollments(operatorId)}>
                <RefreshCw size={13} color="#9A8F8F" />
                <Text className="block text-[#9A8F8F] ml-1" style={{ fontSize: 11 }}>
                  刷新
                </Text>
              </View>
            </View>
            <View className="flex flex-row items-center mb-3">
              <Users size={12} color="#9A8F8F" />
              <Text className="block text-[#9A8F8F] ml-1" style={{ fontSize: 11 }}>
                待审核 {list.length} 家 · 通过后门店才会出现在游戏大厅
              </Text>
            </View>

            {loading ? (
              <Text className="block text-[#9A8F8F] text-center py-3" style={{ fontSize: 12 }}>
                加载中…
              </Text>
            ) : null}

            {!loading && list.length === 0 ? (
              <View className="flex flex-col items-center py-6">
                <Text className="block text-[#B9AEAE]" style={{ fontSize: 12 }}>
                  暂无待审核报名
                </Text>
              </View>
            ) : null}

            {list.map((item) => (
              <View key={item.id} className="py-3" style={{ borderTop: '1px solid #F5EEEE' }}>
                <View className="flex flex-row items-center justify-between">
                  <Text className="block text-[#2B2B2B] font-semibold" style={{ fontSize: 14 }}>
                    {item.merchantName || `门店#${item.merchantId}`}
                  </Text>
                  <Badge style={{ backgroundColor: '#FFF6E4', color: '#F08A00', fontSize: 10, borderRadius: 999 }}>
                    {STATUS_TEXT[item.enrollStatus] || item.enrollStatus}
                  </Badge>
                </View>
                <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                  必得奖池 {item.guaranteedPrizeIds?.length || 0} 个 · 盲盒奖池 {item.blindboxPrizeIds?.length || 0} 个 · 每日{' '}
                  {item.dailyPlayLimit || 0} 次 · {formatTime(item.enrollAt)}
                </Text>
                <View className="flex flex-row mt-2">
                  <View className="flex-1 pr-2">
                    <Button
                      className="w-full"
                      style={{ borderRadius: 999, background: '#FF4757' }}
                      disabled={processing === item.id}
                      onClick={() => audit(item, 'approve')}
                    >
                      <View className="flex flex-row items-center justify-center">
                        <Check size={13} color="#FFFFFF" />
                        <Text className="block text-white ml-1" style={{ fontSize: 12 }}>
                          通过
                        </Text>
                      </View>
                    </Button>
                  </View>
                  <View className="flex-1">
                    <Button
                      className="w-full bg-white"
                      style={{ borderRadius: 999, border: '1px solid #F3E7E7' }}
                      disabled={processing === item.id}
                      onClick={() => audit(item, 'reject')}
                    >
                      <View className="flex flex-row items-center justify-center">
                        <X size={13} color="#9A8F8F" />
                        <Text className="block text-[#6B5B5B] ml-1" style={{ fontSize: 12 }}>
                          驳回
                        </Text>
                      </View>
                    </Button>
                  </View>
                </View>
              </View>
            ))}
          </View>

          <MatchGameAdManager platform />

          {/* 说明 */}
          <View className="bg-white px-4 py-4" style={{ borderRadius: 20 }}>
            <View className="flex flex-row items-center mb-2">
              <Info size={13} color="#9A8F8F" />
              <Text className="block text-[#6B5B5B] font-semibold ml-2" style={{ fontSize: 12 }}>
                提醒说明
              </Text>
            </View>
            <Text className="block text-[#9A8F8F] leading-5" style={{ fontSize: 11 }}>
              商家提交报名后，系统会给平台管理员推送站内通知；如已在「消息模板」配置微信订阅消息模板，管理员授权后会同时收到微信提醒。
            </Text>
          </View>
      </View>
    </View>
  )
}
