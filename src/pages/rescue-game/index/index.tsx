import Taro from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import { ChevronLeft, ChevronRight, Lock, Check, Star } from 'lucide-react-taro'
import { getNavSafeAreaTop } from '@/lib/utils'
import { isLocalAuthed, requireLoginAuth } from '@/lib/auth/session'

interface LevelMeta {
  level: number
  name: string
  rows: number
  cols: number
  colors: number
  stars: number
}

const LEVEL_META: LevelMeta[] = [
  { level: 1, name: '初次营救', rows: 7, cols: 6, colors: 4, stars: 1 },
  { level: 2, name: '龙影逼近', rows: 7, cols: 6, colors: 4, stars: 2 },
  { level: 3, name: '火线告急', rows: 7, cols: 6, colors: 4, stars: 3 },
  { level: 4, name: '五色围城', rows: 7, cols: 7, colors: 5, stars: 4 },
  { level: 5, name: '团团危在旦夕', rows: 7, cols: 7, colors: 5, stars: 5 },
]

// 团团立体圆球：径向渐变 + 内阴影，Tailwind 无法表达，用少量内联样式
const TUAN_BALL = {
  background: 'radial-gradient(circle at 35% 30%, #FFF6C8 0%, #FFD447 45%, #F0A51A 100%)',
  boxShadow: 'inset -4px -6px 10px rgba(190, 110, 10, 0.35), 0 8px 18px rgba(245, 166, 35, 0.38)',
}

export default function RescueIndex() {
  const progress = (() => {
    const cached = Taro.getStorageSync('rescue_progress') as { unlocked: number; passed: number[] } | null
    return cached || { unlocked: 1, passed: [] }
  })()

  const handleEnter = (level: number) => {
    if (level > progress.unlocked) {
      Taro.showToast({ title: '先通关上一关哦', icon: 'none' })
      return
    }
    if (!isLocalAuthed()) {
      requireLoginAuth({ redirectTo: '/pages/rescue-game/index/index' })
      return
    }
    Taro.navigateTo({ url: `/pages/rescue-game/play/index?level=${level}` })
  }

  return (
    <View className="min-h-screen flex flex-col" style={{ background: 'linear-gradient(180deg, #FFF7D6 0%, #FFFDF0 100%)' }}>
      {/* 顶部导航 */}
      <View className="w-full flex flex-row items-center px-4" style={{ paddingTop: getNavSafeAreaTop(), height: 44 }}>
        <View className="w-9 h-9 rounded-full flex items-center justify-center" onClick={() => Taro.navigateBack()}>
          <ChevronLeft size={24} color="#5A4632" />
        </View>
        <Text className="block flex-1 text-center text-lg font-bold text-[#5A4632]">解救团团</Text>
        <View className="w-9 h-9" />
      </View>

      {/* 团团形象 + 标题 */}
      <View className="flex flex-col items-center px-6 pt-4">
        <View className="w-28 h-28 rounded-full flex items-center justify-center" style={TUAN_BALL}>
          <View className="flex flex-col items-center">
            <View className="flex flex-row" style={{ gap: '14px' }}>
              <View className="w-4 h-5 bg-[#3D2E1B] rounded-full relative">
                <View className="absolute top-1 left-1 w-2 h-2 bg-white rounded-full" />
              </View>
              <View className="w-4 h-5 bg-[#3D2E1B] rounded-full relative">
                <View className="absolute top-1 left-1 w-2 h-2 bg-white rounded-full" />
              </View>
            </View>
            <View className="w-9 h-4 border-b-2 border-[#3D2E1B] rounded-b-full mt-2" />
            <View className="flex flex-row mt-1" style={{ gap: '12px' }}>
              <View className="w-3 h-2 bg-[#FF8FB3] rounded-full opacity-80" />
              <View className="w-3 h-2 bg-[#FF8FB3] rounded-full opacity-80" />
            </View>
          </View>
        </View>
        <Text className="block text-2xl font-extrabold text-[#5A4632] mt-3">解救团团</Text>
        <Text className="block text-sm text-[#8A7552] mt-2 text-center">开走小车给炮台补弹，挡住巨龙救出团团！</Text>
      </View>

      {/* 关卡列表 */}
      <View className="flex-1 flex flex-col px-4 mt-5 pb-8" style={{ gap: '12px' }}>
        {LEVEL_META.map((meta) => {
          const isPassed = progress.passed.includes(meta.level)
          const isUnlocked = meta.level <= progress.unlocked
          const isCurrent = meta.level === progress.unlocked && !isPassed

          return (
            <View
              key={meta.level}
              className="flex flex-row items-center rounded-2xl px-4 py-4"
              style={{
                background: isUnlocked ? '#FFFFFF' : '#F1E8D2',
                boxShadow: isUnlocked ? '0 6px 16px rgba(245, 166, 35, 0.16)' : 'none',
              }}
              onClick={() => handleEnter(meta.level)}
            >
              {/* 关卡序号圆 */}
              <View
                className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
                style={{
                  background: isUnlocked ? 'radial-gradient(circle at 35% 30%, #FFE58A 0%, #FFC93C 55%, #F0A51A 100%)' : '#D8CDB4',
                }}
              >
                {isPassed ? (
                  <Check size={22} color="#FFFFFF" />
                ) : isUnlocked ? (
                  <Text className="block text-lg font-extrabold text-white">{meta.level}</Text>
                ) : (
                  <Lock size={20} color="#A89A7C" />
                )}
              </View>

              {/* 关卡信息 */}
              <View className="flex-1 flex flex-col ml-3">
                <View className="flex flex-row items-center">
                  <Text className="block text-base font-bold text-[#5A4632]">第{meta.level}关·{meta.name}</Text>
                  {isCurrent && (
                    <Text className="block text-xs font-bold text-white bg-[#FF8FB3] rounded-full px-2 py-1 ml-2">可挑战</Text>
                  )}
                </View>
                <View className="flex flex-row items-center mt-1">
                  <Text className="block text-xs text-[#A08B66]">{meta.rows}×{meta.cols} 棋盘 · {meta.colors} 色炮台</Text>
                </View>
                {/* 难度星级 */}
                <View className="flex flex-row items-center mt-1" style={{ gap: '3px' }}>
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} size={13} color={i < meta.stars ? '#FFB340' : '#E4D8BE'} />
                  ))}
                </View>
              </View>

              {isUnlocked ? <ChevronRight size={20} color="#C9B68C" /> : null}
            </View>
          )
        })}
      </View>
    </View>
  )
}
