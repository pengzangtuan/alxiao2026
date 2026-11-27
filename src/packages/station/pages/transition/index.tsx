import { useState, useRef } from 'react'
import Taro, { useLoad } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import { Package, ChevronRight, ShieldCheck, MapPin } from 'lucide-react-taro'
import {
  QUERY_TYPE_LABEL,
  getMiniProgramTarget,
  loadStationConfig,
  recordQuery,
  type QueryType,
} from '../../lib/station-config'
import './index.css'

/**
 * 查件渠道说明页（合规版）
 *
 * 跳转方案（符合微信运营规范）：
 * - 不使用 web-view、不提供外部 H5 链接、不做自动跳转
 * - 仅在用户主动点击按钮后，通过 Taro.navigateToMiniProgram 跳转官方小程序
 *   （微信规范要求 navigateToMiniProgram 必须由用户点击行为触发）
 * - appId 未配置 / 跳转失败时给出中性提示，不引导用户离开微信生态
 */

/** 跳转防连点间隔（毫秒） */
const JUMP_DEBOUNCE_MS = 800

const StationTransitionPage = () => {
  const [queryType, setQueryType] = useState<QueryType>('pdd')
  /** 跳转防连点时间戳 */
  const lastJumpRef = useRef(0)
  /** 上一次跳转是否失败（用于展示中性重试提示） */
  const [jumpFailed, setJumpFailed] = useState(false)

  const isMiniProgramEnv = [Taro.ENV_TYPE.WEAPP, Taro.ENV_TYPE.TT].includes(Taro.getEnv() as any)
  const label = QUERY_TYPE_LABEL[queryType]
  const station = loadStationConfig()

  useLoad((options) => {
    setQueryType(options?.type === 'cainiao' ? 'cainiao' : 'pdd')
  })

  /** 统一跳转出口：仅由用户点击按钮触发 */
  const doJump = () => {
    const now = Date.now()
    if (now - lastJumpRef.current < JUMP_DEBOUNCE_MS) return
    lastJumpRef.current = now
    recordQuery()

    const target = getMiniProgramTarget(queryType)

    // appId 未配置（如菜鸟裹裹暂未配置）→ 中性提示，不提供外部链接
    if (!target.appId) {
      Taro.showToast({ title: `${label}查件渠道暂未开通，请前往驿站前台咨询`, icon: 'none' })
      return
    }

    // H5 开发预览无 navigateToMiniProgram 能力 → 中性提示
    if (!isMiniProgramEnv) {
      Taro.showToast({ title: 'H5 预览暂不支持跳转小程序', icon: 'none' })
      return
    }

    Taro.navigateToMiniProgram({
      appId: target.appId,
      // path 为空 = 跳对方小程序首页（查件相关 path 未公开，配置后可直达）
      ...(target.path ? { path: target.path } : {}),
      fail: () => {
        setJumpFailed(true)
        Taro.showToast({ title: '跳转未完成，可稍后重试或前往驿站前台咨询', icon: 'none' })
      },
    })
  }

  return (
    <View className="flex flex-col w-full min-h-screen bg-white px-6 pt-12 pb-10">
      {/* ===== 渠道说明卡 ===== */}
      <View className="flex flex-col items-center flex-1 justify-center">
        <View
          className="w-full rounded-3xl px-6 py-8 flex flex-col items-center station-card-pulse"
          style={{ background: 'linear-gradient(160deg, #FFF6EC 0%, #FFEFE0 100%)' }}
        >
          <View
            className="w-20 h-20 rounded-3xl flex items-center justify-center shadow-sm"
            style={{ background: 'linear-gradient(135deg, #FFB347 0%, #FF6B35 100%)' }}
          >
            <Package size={36} color="#FFFFFF" />
          </View>
          <Text className="block text-xl font-bold text-gray-900 mt-5">{label}包裹查询</Text>
          <Text className="block text-sm text-gray-500 mt-3 text-center leading-relaxed">
            为保障查询体验与信息安全，{'\n'}包裹查询将在「{label}」官方小程序内完成。
          </Text>
        </View>

        {/* 明示跳转去向 + 用户主动触发 */}
        <View className="w-full mt-8">
          <Button
            className="w-full h-auto py-4 rounded-full flex flex-row items-center justify-center shadow-lg"
            style={{ background: 'linear-gradient(135deg, #FF8A3D 0%, #FF6B35 100%)' }}
            onClick={doJump}
          >
            <Text className="text-base font-bold text-white">前往{label}官方小程序查件</Text>
            <ChevronRight size={18} color="#FFFFFF" />
          </Button>
          {jumpFailed && (
            <Text className="block text-xs text-gray-400 text-center mt-3">
              跳转未完成？请确认网络后重试，或前往驿站前台查询
            </Text>
          )}
        </View>

        {/* 合规说明 */}
        <View className="w-full mt-8 rounded-2xl bg-gray-50 px-5 py-4">
          <View className="flex flex-row items-center gap-2">
            <ShieldCheck size={14} color="#2FB86B" />
            <Text className="block text-xs font-semibold text-gray-700">安全说明</Text>
          </View>
          <Text className="block text-xs text-gray-400 mt-2 leading-relaxed">
            · 本页面不会收集您的手机号或取件码{'\n'}· 查询操作均在官方小程序内完成{'\n'}· 点击上方按钮即代表您同意跳转
          </Text>
        </View>
      </View>

      {/* ===== 底部：驿站信息 + 返回 ===== */}
      <View className="flex flex-col items-center mt-6">
        <View className="flex flex-row items-center gap-1">
          <MapPin size={12} color="#9CA3AF" />
          <Text className="text-xs text-gray-400">
            {station.name}（{station.code}）
          </Text>
        </View>
        <Text
          className="text-xs text-[#FF6B35] mt-3"
          onClick={() => Taro.navigateBack({ delta: 1 }).catch(() => undefined)}
        >
          返回驿站
        </Text>
      </View>
    </View>
  )
}

export default StationTransitionPage
