import { useCallback, useEffect, useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { ChevronLeft, Check, RotateCcw, ShieldCheck, Save, Store, Gift } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'
import { getNavSafeAreaTop } from '@/lib/utils'

interface PrizeOption {
  id: string
  name: string
  prize_type: string
  stock: number
  product_name?: string | null
}

interface MerchantConfig {
  merchantId: number
  merchantName: string
  enrollStatus: 'none' | 'pending' | 'approved' | 'rejected'
  rejectReason: string
  enabled: boolean
  guaranteedPrizeIds: string[]
  blindboxPrizeIds: string[]
  dailyPlayLimit: number
  dailyPrizeLimit: number
}

interface EnrollmentItem {
  id: string
  merchantId: number
  merchantName: string
  enrollStatus: string
  contact: string
  phone: string
  note: string
  createdAt: string
}

const STATUS_TEXT: Record<string, string> = {
  none: '未报名',
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
}

export default function MerchantGamePage() {
  const [tab, setTab] = useState<'config' | 'audit'>('config')
  const [userId, setUserId] = useState('')
  const [merchantId, setMerchantId] = useState('1')
  const [config, setConfig] = useState<MerchantConfig | null>(null)
  const [prizes, setPrizes] = useState<PrizeOption[]>([])
  const [guaranteedIds, setGuaranteedIds] = useState<string[]>([])
  const [blindboxIds, setBlindboxIds] = useState<string[]>([])
  const [dailyPlayLimit, setDailyPlayLimit] = useState('2')
  const [saving, setSaving] = useState(false)
  const [enrollments, setEnrollments] = useState<EnrollmentItem[]>([])
  const [globalLimit, setGlobalLimit] = useState('3')

  const loadConfig = useCallback(async (id: string) => {
    try {
      const res = await Network.request({ url: `/api/match-game/merchant/config/${id}` })
      console.log('[MerchantGame] 配置响应:', res.data)
      const data = res.data?.data
      if (!data) return
      setConfig(data)
      setGuaranteedIds(data.guaranteedPrizeIds || [])
      setBlindboxIds(data.blindboxPrizeIds || [])
      setDailyPlayLimit(String(data.dailyPlayLimit ?? 2))
    } catch (error) {
      console.error('[MerchantGame] 配置加载失败:', error)
    }
  }, [])

  const loadPrizes = useCallback(async (id: string) => {
    try {
      const res = await Network.request({ url: `/api/prizes?merchant_id=${id}` })
      const raw = res.data?.data ?? res.data
      const list = Array.isArray(raw) ? raw : raw?.list || []
      setPrizes(list)
    } catch (error) {
      console.error('[MerchantGame] 奖品加载失败:', error)
    }
  }, [])

  const loadEnrollments = useCallback(async (operatorId?: string) => {
    try {
      const operator = operatorId || Taro.getStorageSync('matchGameOperatorId') || ''
      if (!operator) return
      const res = await Network.request({ url: `/api/match-game/admin/enrollments?status=pending&operator_id=${encodeURIComponent(operator)}` })
      console.log('[MerchantGame] 待审核列表:', res.data)
      setEnrollments(res.data?.data?.list || [])
    } catch (error) {
      console.error('[MerchantGame] 待审核列表加载失败:', error)
    }
  }, [])

  useEffect(() => {
    const stored = Taro.getStorageSync('matchGameMerchantId')
    const id = stored ? String(stored) : '1'
    setMerchantId(id)
    loadConfig(id)
    loadPrizes(id)
    ensureLogin()
      .then(uid => {
        const operator = uid || ''
        setUserId(operator)
        Taro.setStorageSync('matchGameOperatorId', operator)
        loadEnrollments(operator)
      })
      .catch(error => console.error('[MerchantGame] 获取当前账号失败:', error))
  }, [loadConfig, loadPrizes, loadEnrollments])

  const togglePool = (mode: 'guaranteed' | 'blindbox', id: string) => {
    if (mode === 'guaranteed') {
      setGuaranteedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
    } else {
      setBlindboxIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
    }
  }

  const saveConfig = async () => {
    if (saving) return
    if (!guaranteedIds.length) {
      Taro.showToast({ title: '请至少选择一个必得奖品', icon: 'none' })
      return
    }
    setSaving(true)
    try {
      const res = await Network.request({
        url: `/api/match-game/merchant/config/${merchantId}`,
        method: 'PUT',
        data: {
          guaranteed_prize_ids: guaranteedIds,
          blindbox_prize_ids: blindboxIds,
          daily_play_limit: Number(dailyPlayLimit) || 1,
          operatorId: userId,
        },
      })
      console.log('[MerchantGame] 保存响应:', res.data)
      if (res.data?.code === 200) {
        Taro.showToast({ title: '已保存', icon: 'success' })
        loadConfig(merchantId)
      } else {
        Taro.showToast({ title: res.data?.message || '保存失败', icon: 'none' })
      }
    } catch (error) {
      console.error('[MerchantGame] 保存失败:', error)
      Taro.showToast({ title: '保存失败', icon: 'none' })
    } finally {
      setSaving(false)
    }
  }

  const enroll = async () => {
    try {
      const res = await Network.request({
        url: '/api/match-game/merchant/enroll',
        method: 'POST',
        data: { merchantId: Number(merchantId), contact: '门店负责人', note: '提交消消乐活动报名', operatorId: userId },
      })
      console.log('[MerchantGame] 报名响应:', res.data)
      Taro.showToast({ title: res.data?.code === 200 ? '已提交，等待平台审核' : res.data?.message || '提交失败', icon: 'none' })
      loadConfig(merchantId)
      loadEnrollments(userId)
    } catch (error) {
      console.error('[MerchantGame] 报名失败:', error)
    }
  }

  const withdraw = async () => {
    try {
      await Network.request({
        url: '/api/match-game/merchant/enroll/withdraw',
        method: 'POST',
        data: { merchantId: Number(merchantId), operatorId: userId },
      })
      Taro.showToast({ title: '已撤回报名', icon: 'none' })
      loadConfig(merchantId)
    } catch (error) {
      console.error('[MerchantGame] 撤回失败:', error)
    }
  }

  const audit = async (id: string, action: 'approve' | 'reject') => {
    try {
      const res = await Network.request({
        url: `/api/match-game/admin/enrollments/${id}/audit`,
        method: 'POST',
        data: { action, reason: action === 'reject' ? '奖品或信息不完整' : '', operator_id: userId },
      })
      console.log('[MerchantGame] 审核响应:', res.data)
      Taro.showToast({ title: action === 'approve' ? '已通过' : '已驳回', icon: 'none' })
      loadEnrollments(userId)
    } catch (error) {
      console.error('[MerchantGame] 审核失败:', error)
    }
  }

  const renderPrizeChip = (mode: 'guaranteed' | 'blindbox', prize: PrizeOption) => {
    const active = (mode === 'guaranteed' ? guaranteedIds : blindboxIds).includes(prize.id)
    return (
      <View
        key={`${mode}-${prize.id}`}
        className="flex flex-row items-center mr-2 mb-2 px-3 py-2"
        style={{
          borderRadius: 999,
          background: active ? '#FFF1F2' : '#F7F4F4',
          border: active ? '1px solid #FF4757' : '1px solid transparent',
        }}
        onClick={() => togglePool(mode, prize.id)}
      >
        <Text className="block" style={{ fontSize: 12, color: active ? '#FF4757' : '#6B5B5B' }}>
          {prize.product_name || prize.name}
        </Text>
        <Text className="block ml-1" style={{ fontSize: 10, color: active ? '#FF8A3D' : '#B9AEAE' }}>
          存{Number(prize.stock) || 0}
        </Text>
      </View>
    )
  }

  return (
    <View className="min-h-screen bg-[#FFF7F5]">
      <View className="px-4 pb-3 bg-white" style={{ paddingTop: getNavSafeAreaTop() }}>
        <View className="flex flex-row items-center" style={{ height: 36 }}>
          <View className="flex items-center justify-center" style={{ width: 36, height: 36 }} onClick={() => Taro.navigateBack()}>
            <ChevronLeft size={22} color="#3D2B2B" />
          </View>
          <Text className="block text-[#3D2B2B] font-semibold flex-1 text-center" style={{ fontSize: 16 }}>
            消消乐活动配置
          </Text>
          <View style={{ width: 36 }} />
        </View>
        <View className="flex flex-row mt-2" style={{ background: '#F7F2F2', borderRadius: 999, padding: 3 }}>
          {[
            { key: 'config' as const, label: '门店配置', icon: Store },
            { key: 'audit' as const, label: '报名审核', icon: ShieldCheck }
          ].map(item => {
            const active = tab === item.key
            return (
              <View
                key={item.key}
                className="flex flex-row items-center justify-center"
                style={{
                  flex: 1,
                  paddingTop: 8,
                  paddingBottom: 8,
                  borderRadius: 999,
                  background: active ? '#FFFFFF' : 'transparent',
                }}
                onClick={() => setTab(item.key)}
              >
                <item.icon size={14} color={active ? '#FF4757' : '#9A8F8F'} />
                <Text className="block ml-1" style={{ fontSize: 13, color: active ? '#FF4757' : '#9A8F8F' }}>
                  {item.label}
                </Text>
              </View>
            )
          })}
        </View>
      </View>

      <ScrollView scrollY className="flex-1">
        <View className="px-4 py-4 pb-10">
          {tab === 'config' ? (
            <>
              <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
                <Text className="block text-[#3D2B2B] font-semibold mb-2" style={{ fontSize: 14 }}>
                  门店 ID
                </Text>
                <View className="flex flex-row items-center">
                  <View className="flex-1">
                    <Input
                      className="bg-[#F7F4F4] border-0"
                      value={merchantId}
                      onInput={e => setMerchantId(String(e.detail.value))}
                      placeholder="输入门店 ID 后点加载"
                    />
                  </View>
                  <Button
                    className="ml-2 bg-[#FF4757] text-white"
                    style={{ borderRadius: 999 }}
                    onClick={() => {
                      Taro.setStorageSync('matchGameMerchantId', merchantId)
                      loadConfig(merchantId)
                      loadPrizes(merchantId)
                    }}
                  >
                    <Text className="block text-white" style={{ fontSize: 13 }}>
                      加载
                    </Text>
                  </Button>
                </View>
                {config ? (
                  <View className="flex flex-row items-center mt-3">
                    <Text className="block text-[#6B5B5B]" style={{ fontSize: 13 }}>
                      {config.merchantName || `门店 ${config.merchantId}`}
                    </Text>
                    <View
                      className="ml-2"
                      style={{
                        paddingLeft: 10,
                        paddingRight: 10,
                        paddingTop: 3,
                        paddingBottom: 3,
                        borderRadius: 999,
                        background: config.enrollStatus === 'approved' ? '#E9FBF0' : '#FFF6E4',
                      }}
                    >
                      <Text
                        className="block"
                        style={{ fontSize: 11, color: config.enrollStatus === 'approved' ? '#22C55E' : '#F08A00' }}
                      >
                        {STATUS_TEXT[config.enrollStatus] || config.enrollStatus}
                      </Text>
                    </View>
                  </View>
                ) : null}
                {config?.enrollStatus === 'rejected' && config.rejectReason ? (
                  <Text className="block text-[#FF4757] mt-2" style={{ fontSize: 11 }}>
                    驳回原因：{config.rejectReason}
                  </Text>
                ) : null}
                <View className="flex flex-row mt-3">
                  {config?.enrollStatus === 'approved' ? (
                    <Button className="flex-1 bg-white" style={{ borderRadius: 999, border: '1px solid #F3E7E7' }} onClick={withdraw}>
                      <Text className="block text-[#6B5B5B]" style={{ fontSize: 13 }}>
                        暂停活动
                      </Text>
                    </Button>
                  ) : (
                    <Button className="flex-1 bg-[#FF4757] text-white" style={{ borderRadius: 999 }} onClick={enroll}>
                      <Text className="block text-white" style={{ fontSize: 13 }}>
                        {config?.enrollStatus === 'pending' ? '重新提交报名' : '提交活动报名'}
                      </Text>
                    </Button>
                  )}
                </View>
              </View>

              <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
                <View className="flex flex-row items-center mb-2">
                  <Gift size={14} color="#FF4757" />
                  <Text className="block text-[#3D2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
                    必得奖品池（通关必得）
                  </Text>
                </View>
                <Text className="block text-[#9A8F8F] mb-2" style={{ fontSize: 11 }}>
                  按勾选顺序优先发放，库存为 0 自动跳过
                </Text>
                <View className="flex flex-row flex-wrap">{prizes.map(prize => renderPrizeChip('guaranteed', prize))}</View>
              </View>

              <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
                <View className="flex flex-row items-center mb-2">
                  <Gift size={14} color="#F08A00" />
                  <Text className="block text-[#3D2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
                    盲盒奖池（按概率抽取）
                  </Text>
                </View>
                <Text className="block text-[#9A8F8F] mb-2" style={{ fontSize: 11 }}>
                  可留空；盲盒抽空会回落到必得池，保证不空手
                </Text>
                <View className="flex flex-row flex-wrap">{prizes.map(prize => renderPrizeChip('blindbox', prize))}</View>
              </View>

              <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
                <Text className="block text-[#3D2B2B] font-semibold mb-2" style={{ fontSize: 14 }}>
                  单店每日可玩次数
                </Text>
                <Input
                  className="bg-[#F7F4F4] border-0"
                  type="number"
                  value={dailyPlayLimit}
                  onInput={e => setDailyPlayLimit(String(e.detail.value))}
                  placeholder="例如 2"
                />
              </View>

              <Button
                className="w-full bg-[#FF4757] text-white"
                style={{ borderRadius: 999 }}
                onClick={saveConfig}
                disabled={saving}
              >
                <View className="flex flex-row items-center justify-center">
                  <Save size={15} color="#FFFFFF" />
                  <Text className="block text-white font-semibold ml-2" style={{ fontSize: 14 }}>
                    {saving ? '保存中…' : '保存配置'}
                  </Text>
                </View>
              </Button>
            </>
          ) : (
            <>
              <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
                <View className="flex flex-row items-center justify-between">
                  <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 14 }}>
                    待审核报名（{enrollments.length}）
                  </Text>
                  <View className="flex flex-row items-center" onClick={() => loadEnrollments(userId)}>
                    <RotateCcw size={13} color="#9A8F8F" />
                    <Text className="block text-[#9A8F8F] ml-1" style={{ fontSize: 11 }}>
                      刷新
                    </Text>
                  </View>
                </View>
                {enrollments.length === 0 ? (
                  <Text className="block text-[#9A8F8F] mt-3" style={{ fontSize: 12 }}>
                    暂时没有待审核的门店
                  </Text>
                ) : null}
                {enrollments.map(item => (
                  <View key={item.id} className="mt-3 pb-3" style={{ borderBottom: '1px solid #F7F2F2' }}>
                    <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 13 }}>
                      {item.merchantName || `门店 ${item.merchantId}`}
                    </Text>
                    <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                      {item.contact || '未填写联系人'} · {item.note || '无备注'}
                    </Text>
                    <View className="flex flex-row mt-2">
                      <Button
                        className="flex-1 bg-[#FF4757] text-white mr-2"
                        style={{ borderRadius: 999 }}
                        onClick={() => audit(item.id, 'approve')}
                      >
                        <View className="flex flex-row items-center justify-center">
                          <Check size={14} color="#FFFFFF" />
                          <Text className="block text-white ml-1" style={{ fontSize: 12 }}>
                            通过
                          </Text>
                        </View>
                      </Button>
                      <Button
                        className="flex-1 bg-white"
                        style={{ borderRadius: 999, border: '1px solid #F3E7E7' }}
                        onClick={() => audit(item.id, 'reject')}
                      >
                        <Text className="block text-[#6B5B5B]" style={{ fontSize: 12 }}>
                          驳回
                        </Text>
                      </Button>
                    </View>
                  </View>
                ))}
              </View>

              <View className="bg-white px-4 py-4" style={{ borderRadius: 20 }}>
                <Text className="block text-[#3D2B2B] font-semibold mb-2" style={{ fontSize: 14 }}>
                  平台每日总次数上限
                </Text>
                <Input
                  className="bg-[#F7F4F4] border-0"
                  type="number"
                  value={globalLimit}
                  onInput={e => setGlobalLimit(String(e.detail.value))}
                  placeholder="例如 3"
                />
                <Button
                  className="w-full mt-3 bg-[#FF4757] text-white"
                  style={{ borderRadius: 999 }}
                  onClick={async () => {
                    try {
                      const res = await Network.request({
                        url: '/api/match-game/admin/config',
                        method: 'PUT',
                        data: { dailyPlayLimit: Number(globalLimit) || 3, operator_id: userId },
                      })
                      console.log('[MerchantGame] 全局配置响应:', res.data)
                      Taro.showToast({ title: '已保存', icon: 'success' })
                    } catch (error) {
                      console.error('[MerchantGame] 全局配置保存失败:', error)
                    }
                  }}
                >
                  <Text className="block text-white" style={{ fontSize: 13 }}>
                    保存全局参数
                  </Text>
                </Button>
              </View>
            </>
          )}
        </View>
      </ScrollView>
    </View>
  )
}
