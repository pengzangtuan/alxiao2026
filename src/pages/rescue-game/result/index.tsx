import { useState } from 'react'
import Taro, { useLoad } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import { ChevronLeft, RotateCcw, House, Gift, PartyPopper, CircleAlert } from 'lucide-react-taro'
import { getNavSafeAreaTop } from '@/lib/utils'

const TUAN_BALL = {
  background: 'radial-gradient(circle at 35% 30%, #FFF6C8 0%, #FFD447 45%, #F0A51A 100%)',
  boxShadow: 'inset -4px -6px 10px rgba(190, 110, 10, 0.35), 0 8px 18px rgba(245, 166, 35, 0.38)',
}

const LEVEL_NAMES = ['', '初次营救', '龙影逼近', '火线告急', '五色围城', '团团危在旦夕']

interface RewardItem {
  label: string
  value: string
}

export default function RescueResult() {
  const [status, setStatus] = useState<'won' | 'lost'>('won')
  const [level, setLevel] = useState(1)
  const [duration, setDuration] = useState(0)
  const [hpLeft, setHpLeft] = useState(0)
  const [rewards, setRewards] = useState<RewardItem[]>([])

  useLoad((opts) => {
    setStatus(opts?.status === 'lost' ? 'lost' : 'won')
    setLevel(Number(opts?.level || 1))
    setDuration(Number(opts?.duration || 0))
    setHpLeft(Number(opts?.hpLeft || 0))
    try {
      const raw = opts?.reward ? JSON.parse(decodeURIComponent(opts.reward)) : null
      if (raw && Array.isArray(raw.items)) setRewards(raw.items)
    } catch (e) {
      console.warn('[Rescue] reward 解析失败', e)
    }
  })

  const won = status === 'won'
  const backToIndex = () => Taro.redirectTo({ url: '/pages/rescue-game/index/index' })
  const retry = () => Taro.redirectTo({ url: `/pages/rescue-game/play/index?level=${level}` })

  return (
    <View
      className="min-h-screen flex flex-col"
      style={{ background: won ? 'linear-gradient(180deg, #FFF7D6 0%, #FFFDF0 100%)' : 'linear-gradient(180deg, #EDE9E0 0%, #F7F5F0 100%)' }}
    >
      {/* 顶部导航 */}
      <View className="w-full flex flex-row items-center px-3" style={{ paddingTop: getNavSafeAreaTop(), height: 44 }}>
        <View className="w-9 h-9 rounded-full flex items-center justify-center" onClick={backToIndex}>
          <ChevronLeft size={24} color="#5A4632" />
        </View>
        <Text className="block flex-1 text-center text-base font-bold text-[#5A4632]">对局结算</Text>
        <View className="w-9 h-9" />
      </View>

      {/* 团团形象 */}
      <View className="flex flex-col items-center pt-6">
        <View className="relative">
          <View
            className="w-32 h-32 rounded-full flex items-center justify-center"
            style={won ? TUAN_BALL : { ...TUAN_BALL, filter: 'saturate(0.5) brightness(0.82)' }}
          >
            {won ? (
              <View className="flex flex-col items-center mt-1">
                <View className="flex flex-row" style={{ gap: '12px' }}>
                  <View className="w-4 h-5 bg-[#3D2E1B] rounded-full relative">
                    <View className="absolute top-1 left-1 w-2 h-2 bg-white rounded-full" />
                  </View>
                  <View className="w-4 h-5 bg-[#3D2E1B] rounded-full relative">
                    <View className="absolute top-1 left-1 w-2 h-2 bg-white rounded-full" />
                  </View>
                </View>
                <View className="w-10 h-4 border-b-2 border-[#3D2E1B] rounded-b-full mt-2" />
                <View className="flex flex-row mt-1" style={{ gap: '12px' }}>
                  <View className="w-3 h-2 bg-[#FF8FB3] rounded-full opacity-80" />
                  <View className="w-3 h-2 bg-[#FF8FB3] rounded-full opacity-80" />
                </View>
              </View>
            ) : (
              <View className="flex flex-col items-center mt-1">
                <View className="flex flex-row" style={{ gap: '14px' }}>
                  <View className="w-4 h-4 bg-[#3D2E1B] rounded-full relative">
                    <View className="absolute top-1 left-1 w-1 h-1 bg-white rounded-full" />
                  </View>
                  <View className="w-4 h-4 bg-[#3D2E1B] rounded-full relative">
                    <View className="absolute top-1 left-1 w-1 h-1 bg-white rounded-full" />
                  </View>
                </View>
                <View className="w-6 h-6 bg-[#3D2E1B] rounded-full mt-2" />
                <View className="flex flex-row mt-1" style={{ gap: '12px' }}>
                  <View className="w-3 h-2 bg-[#FF8FB3] rounded-full opacity-40" />
                  <View className="w-3 h-2 bg-[#FF8FB3] rounded-full opacity-40" />
                </View>
              </View>
            )}
          </View>
          <View className="absolute -top-2 -right-3">
            {won ? <PartyPopper size={34} color="#FF8FB3" /> : <CircleAlert size={34} color="#E8A93A" />}
          </View>
        </View>

        <Text className="block text-2xl font-black mt-4" style={{ color: won ? '#E8443A' : '#7A7361' }}>
          {won ? '解救成功！' : '团团被吃掉啦'}
        </Text>
        <Text className="block text-sm mt-1" style={{ color: '#8A7552' }}>
          {won ? '团团安全啦，巨龙被击退！' : '巨龙太强了，差一点点就救到团团'}
        </Text>
      </View>

      {/* 通关信息 + 奖励 */}
      <View className="px-6 mt-6">
        <View className="rounded-2xl p-4" style={{ background: '#FFFFFF', boxShadow: '0 6px 18px rgba(245, 166, 35, 0.15)' }}>
          <View className="flex flex-row justify-between">
            <Text className="block text-sm text-[#8A7552]">关卡</Text>
            <Text className="block text-sm font-bold text-[#5A4632]">第{level}关·{LEVEL_NAMES[level] || ''}</Text>
          </View>
          <View className="flex flex-row justify-between mt-2">
            <Text className="block text-sm text-[#8A7552]">用时</Text>
            <Text className="block text-sm font-bold text-[#5A4632]">{Math.round(duration / 1000)}秒</Text>
          </View>
          <View className="flex flex-row justify-between mt-2">
            <Text className="block text-sm text-[#8A7552]">{won ? '剩余龙血' : '龙血剩余'}</Text>
            <Text className="block text-sm font-bold text-[#5A4632]">{Math.max(0, hpLeft)}</Text>
          </View>
        </View>

        {won && (
          <View className="rounded-2xl p-4 mt-3" style={{ background: '#FFF6E0', boxShadow: '0 6px 18px rgba(245, 166, 35, 0.12)' }}>
            <View className="flex flex-row items-center">
              <Gift size={18} color="#E8A93A" />
              <Text className="block text-sm font-bold text-[#5A4632] ml-2">通关奖励</Text>
            </View>
            <View className="flex flex-row flex-wrap mt-2" style={{ gap: '8px' }}>
              {rewards.length > 0 ? (
                rewards.map((item, i) => (
                  <View key={i} className="px-3 py-2 rounded-full" style={{ background: '#FFFFFF' }}>
                    <Text className="block text-xs font-bold text-[#E8443A]">
                      {item.label} {item.value}
                    </Text>
                  </View>
                ))
              ) : (
                <Text className="block text-xs text-[#A08B66]">本关为演示关卡，暂无实体奖励</Text>
              )}
            </View>
          </View>
        )}
      </View>

      {/* 按钮 */}
      <View className="px-6 mt-auto pt-6" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }}>
        <View className="flex flex-row" style={{ gap: '12px' }}>
          <View
            className="flex-1 rounded-2xl py-3 flex flex-row items-center justify-center"
            style={{ background: '#FFFFFF', boxShadow: 'inset 0 0 0 2px #E8DCC0' }}
            onClick={backToIndex}
          >
            <House size={18} color="#8A7552" />
            <Text className="block text-base font-bold text-[#8A7552] ml-2">返回关卡</Text>
          </View>
          <View
            className="flex-1 rounded-2xl py-3 flex flex-row items-center justify-center"
            style={{ background: 'linear-gradient(90deg, #4CA8FF, #2E90FA)', boxShadow: '0 6px 16px rgba(76, 168, 255, 0.35)' }}
            onClick={retry}
          >
            <RotateCcw size={18} color="#FFFFFF" />
            <Text className="block text-base font-bold text-white ml-2">{won ? '再来一局' : '再试一次'}</Text>
          </View>
        </View>
      </View>
    </View>
  )
}
