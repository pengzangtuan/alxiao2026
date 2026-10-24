import { useCallback, useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { ChevronLeft, Gift, Ticket, Store } from 'lucide-react-taro'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'
import { getNavSafeAreaTop } from '@/lib/utils'

interface RecordItem {
  id: string
  prizeName: string
  prizeType: string | null
  redemptionCode: string
  mode: string
  merchantId: number
  merchantName: string
  createdAt: string
}

export default function MatchGameRecordsPage() {
  const [list, setList] = useState<RecordItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    try {
      const userId = (await ensureLogin()) || ''
      const res = await Network.request({
        url: `/api/match-game/records?user_id=${encodeURIComponent(userId)}&size=30`,
      })
      console.log('[MatchGame] 记录响应:', res.data)
      setList(res.data?.data?.list || [])
      setTotal(res.data?.data?.total || 0)
    } catch (error) {
      console.error('[MatchGame] 记录加载失败:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useDidShow(() => {
    load()
  })

  const formatDate = (value: string) => {
    if (!value) return ''
    const date = new Date(value)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }

  return (
    <View className="min-h-screen bg-[#FFF7F5]">
      <View
        className="px-4 pb-4 flex flex-row items-center"
        style={{ paddingTop: getNavSafeAreaTop(), background: '#FFFFFF' }}
      >
        <View className="flex items-center justify-center" style={{ width: 36, height: 36 }} onClick={() => Taro.navigateBack()}>
          <ChevronLeft size={22} color="#3D2B2B" />
        </View>
        <Text className="block text-[#3D2B2B] font-semibold flex-1 text-center" style={{ fontSize: 16 }}>
          我的消消乐记录
        </Text>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView scrollY className="flex-1">
        <View className="px-4 py-4 pb-10">
          <Text className="block text-[#9A8F8F] mb-3" style={{ fontSize: 12 }}>
            累计通关领奖 {total} 次
          </Text>

          {loading ? (
            <View className="bg-white px-4 py-10 flex flex-col items-center" style={{ borderRadius: 20 }}>
              <Text className="block text-[#9A8F8F]" style={{ fontSize: 12 }}>
                正在加载…
              </Text>
            </View>
          ) : null}

          {!loading && list.length === 0 ? (
            <View className="bg-white px-6 py-12 flex flex-col items-center" style={{ borderRadius: 20 }}>
              <View
                className="flex items-center justify-center mb-3"
                style={{ width: 64, height: 64, borderRadius: 32, background: '#FFF1F2' }}
              >
                <Gift size={28} color="#FF4757" />
              </View>
              <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 15 }}>
                还没有中奖记录
              </Text>
              <Text className="block text-[#9A8F8F] mt-1 text-center" style={{ fontSize: 12 }}>
                去游戏大厅挑一家门店，通关就能领奖品
              </Text>
            </View>
          ) : null}

          {list.map(item => (
            <View
              key={item.id}
              className="bg-white px-4 py-4 mb-3"
              style={{ borderRadius: 20, boxShadow: '0 8px 20px rgba(61,43,43,0.06)' }}
            >
              <View className="flex flex-row items-center">
                <View
                  className="flex items-center justify-center"
                  style={{ width: 44, height: 44, borderRadius: 14, background: item.prizeType === 'coupon' ? '#FFF6E4' : '#FFF1F2' }}
                >
                  {item.prizeType === 'coupon' ? <Ticket size={20} color="#F08A00" /> : <Gift size={20} color="#FF4757" />}
                </View>
                <View className="flex-1 ml-3">
                  <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 14 }}>
                    {item.prizeName || '奖品'}
                  </Text>
                  <View className="flex flex-row items-center mt-1">
                    <Store size={11} color="#B9AEAE" />
                    <Text className="block text-[#B9AEAE] ml-1" style={{ fontSize: 11 }}>
                      {item.merchantName || '门店'} · {formatDate(item.createdAt)}
                    </Text>
                  </View>
                </View>
                <View
                  style={{ paddingLeft: 10, paddingRight: 10, paddingTop: 4, paddingBottom: 4, borderRadius: 999, background: '#FFF7F5' }}
                >
                  <Text className="block text-[#FF4757]" style={{ fontSize: 10 }}>
                    {item.mode === 'blindbox' ? '盲盒' : '必得'}
                  </Text>
                </View>
              </View>
              {item.redemptionCode ? (
                <View className="mt-3 flex flex-row items-center justify-between px-3 py-2" style={{ background: '#FFF7F5', borderRadius: 12 }}>
                  <Text className="block text-[#9A8F8F]" style={{ fontSize: 11 }}>
                    核销码
                  </Text>
                  <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 13, letterSpacing: 1 }}>
                    {item.redemptionCode}
                  </Text>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  )
}
