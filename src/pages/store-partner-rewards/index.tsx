import { useCallback, useEffect, useState } from 'react'
import Taro from '@tarojs/taro'
import { Text, View } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Network } from '@/network'
import './index.css'

type RewardItem = {
  id: string
  order_no: string
  created_at: string
  merchant_name: string
  order_amount: number
  reward_amount: number
  level_text: string
  status_text: string
  status: string
}

type StoreOption = { merchant_id: number; merchant_name: string }

const STATUS_FILTERS = [
  { key: '', label: '全部状态' },
  { key: 'frozen', label: '观察中' },
  { key: 'available', label: '可提现' },
  { key: 'withdrawn', label: '已提现' },
]

export default function StorePartnerRewardsPage() {
  const [rewards, setRewards] = useState<RewardItem[]>([])
  const [stores, setStores] = useState<StoreOption[]>([])
  const [merchantId, setMerchantId] = useState<string>('')
  const [status, setStatus] = useState<string>('')
  const [keyword, setKeyword] = useState('')
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    const uid = Taro.getStorageSync('user_id') || Taro.getStorageSync('userId') || ''
    if (!uid) {
      return
    }
    setLoading(true)
    try {
      const query: string[] = []
      if (merchantId) query.push(`merchant_id=${merchantId}`)
      if (status) query.push(`status=${status}`)
      if (keyword.trim()) query.push(`order_no=${encodeURIComponent(keyword.trim())}`)
      const suffix = query.length ? `?${query.join('&')}` : ''
      const res = await Network.request({ url: `/api/distribution/store/my/${uid}/rewards${suffix}`, method: 'GET' })
      console.log('[StorePartnerRewards] response', res)
      const payload = res?.data?.data || {}
      setRewards(payload.list || [])
      if (!merchantId) setStores(payload.stores || [])
    } catch (error) {
      console.error('[StorePartnerRewards] load error', error)
    } finally {
      setLoading(false)
    }
  }, [keyword, merchantId, status])

  useEffect(() => {
    load()
  }, [load])

  return (
    <View className="min-h-screen bg-[#faf7f2] px-4 py-5">
      <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm">
        <CardContent className="p-5">
          <Text className="block text-2xl font-bold text-[#202027]">奖励明细</Text>
          <Text className="mt-2 block text-sm text-[#77747d]">每条奖励都对应一笔订单，状态变化可追踪。</Text>
          <View className="mt-4 rounded-2xl border border-[#e6e1d9] px-4 py-3">
            <Input className="w-full" value={keyword} onInput={(event) => setKeyword(event.detail.value)} placeholder="搜索订单号" confirmType="search" onConfirm={load} />
          </View>
          <View className="mt-4 flex gap-2 overflow-hidden">
            <Text className={`partner-chip ${merchantId === '' ? 'partner-chip--active' : ''}`} onClick={() => setMerchantId('')}>全部门店</Text>
            {stores.map((store) => (
              <Text
                key={store.merchant_id}
                className={`partner-chip ${String(store.merchant_id) === merchantId ? 'partner-chip--active' : ''}`}
                onClick={() => setMerchantId(String(store.merchant_id))}
              >
                {store.merchant_name}
              </Text>
            ))}
          </View>
          <View className="mt-3 flex gap-2 overflow-hidden">
            {STATUS_FILTERS.map((item) => (
              <Text key={item.key} className={`partner-chip ${item.key === status ? 'partner-chip--active' : ''}`} onClick={() => setStatus(item.key)}>{item.label}</Text>
            ))}
          </View>
          <Button className="mt-4 w-full rounded-2xl bg-[#ff563f] text-white" disabled={loading} onClick={load}>查询</Button>
        </CardContent>
      </Card>

      <View className="mt-4 space-y-3">
        {rewards.length === 0 ? (
          <Text className="block py-10 text-center text-sm text-[#77747d]">{loading ? '正在加载…' : '还没有奖励记录，先去分享门店活动吧。'}</Text>
        ) : rewards.map((item) => (
          <Card key={item.id} className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm">
            <CardContent className="p-5">
              <View className="flex items-start justify-between">
                <View className="flex-1">
                  <Text className="block font-bold text-[#202027]">{item.merchant_name}</Text>
                  <Text className="mt-1 block text-xs text-[#77747d]">订单 {item.order_no}</Text>
                  <Text className="mt-1 block text-xs text-[#77747d]">{item.created_at?.slice(0, 16).replace('T', ' ')}</Text>
                </View>
                <View className="items-end">
                  <Text className="block text-xl font-bold text-[#d5543f]">+¥ {Number(item.reward_amount || 0).toFixed(2)}</Text>
                  <Text className="mt-1 block text-xs text-[#77747d]">{item.level_text}</Text>
                </View>
              </View>
              <View className="mt-3 flex items-center justify-between border-t border-[#eee9e1] pt-3">
                <Text className="text-xs text-[#77747d]">订单金额 ¥ {Number(item.order_amount || 0).toFixed(2)}</Text>
                <Text className="rounded-full bg-[#fff7f1] px-3 py-1 text-xs font-semibold text-[#b84b35]">{item.status_text}</Text>
              </View>
            </CardContent>
          </Card>
        ))}
      </View>
    </View>
  )
}
