import { useCallback, useEffect, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro, { useRouter, useShareAppMessage } from '@tarojs/taro'
import { HandHeart, PartyPopper, Sparkles, Gift, ChevronRight, Users } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'
import { getNavSafeAreaTop } from '@/lib/utils'
import { buildAssistPath } from '@/lib/match-game/share'

interface AssistResult {
  added: boolean
  reason?: 'invalid' | 'expired' | 'self' | 'repeat' | 'full'
  bonus?: number
  maxBonus?: number
  sharerName?: string
  message?: string
}

const REASON_TITLE: Record<string, string> = {
  invalid: '助力链接已失效',
  expired: '这份邀请已过期',
  self: '不能给自己助力',
  repeat: '今天已经助力过啦',
  full: '好友今日助力已满',
}

export default function MatchGameAssistPage() {
  const router = useRouter()
  const token = String(router.params.token || '')
  const code = String(router.params.code || '').toUpperCase()
  const sharerId = String(router.params.sharer_id || '')
  const [loading, setLoading] = useState(true)
  const [result, setResult] = useState<AssistResult | null>(null)

  const assist = useCallback(async () => {
    if (!token && !code && !sharerId) {
      setLoading(false)
      setResult({ added: false, reason: 'invalid', message: '缺少助力参数，请让好友重新分享' })
      return
    }
    try {
      // 好友首次打开小程序时需要静默登录，偶发失败则重试一次
      let helperId = (await ensureLogin()) || ''
      if (!helperId) {
        await new Promise((resolve) => setTimeout(resolve, 800))
        helperId = (await ensureLogin()) || ''
      }
      console.log('[MatchGame] 发起助力', { token, code, sharerId, helperId })
      const res = await Network.request({
        url: '/api/match-game/assist',
        method: 'POST',
        data: { token, code, sharer_id: sharerId, helper_id: helperId },
      })
      console.log('[MatchGame] 助力响应:', res.data)
      setResult(res.data?.data || { added: false, message: res.data?.msg || '助力失败' })
    } catch (error) {
      console.error('[MatchGame] 助力失败:', error)
      setResult({ added: false, message: '助力失败，请稍后重试' })
    } finally {
      setLoading(false)
    }
  }, [token, code, sharerId])

  useEffect(() => {
    assist()
  }, [assist])

  useShareAppMessage(() => {
    // 二次转发继续沿用原助力参数，避免链路断掉
    const path = buildAssistPath({ uid: sharerId, token, code })
    console.log('[MatchGame] 助力页转发 path:', path)
    return {
      title: '一起玩消消乐，通关领门店奖品',
      path,
    }
  })

  const goLobby = () => {
    Taro.redirectTo({ url: '/pages/match-game/lobby/index' })
  }

  const added = !!result?.added
  const title = added ? '助力成功' : loading ? '正在助力…' : REASON_TITLE[String(result?.reason || '')] || '助力未完成'

  return (
    <View
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'linear-gradient(180deg,#FF6E7F 0%,#FF4757 38%,#FFF7F5 38%)',
      }}
    >
      <View className="px-4" style={{ paddingTop: getNavSafeAreaTop() + 12 }}>
        <Text className="block text-white text-center font-semibold" style={{ fontSize: 15 }}>
          好友助力
        </Text>
      </View>

      <View className="px-4 mt-6">
        <View
          className="bg-white px-5 py-6 flex flex-col items-center"
          style={{ borderRadius: 24, boxShadow: '0 16px 34px rgba(255,71,87,0.16)' }}
        >
          <View
            className="flex items-center justify-center"
            style={{
              width: 76,
              height: 76,
              borderRadius: 38,
              background: added ? '#FFF1F2' : '#FFF7E6',
            }}
          >
            {added ? <PartyPopper size={36} color="#FF4757" /> : loading ? <Sparkles size={34} color="#D48806" /> : <HandHeart size={34} color="#D48806" />}
          </View>

          <Text className="block text-[#3D2B2B] font-bold mt-4" style={{ fontSize: 20 }}>
            {title}
          </Text>
          <Text className="block text-[#9A8F8F] mt-2 text-center" style={{ fontSize: 13, lineHeight: '20px' }}>
            {loading
              ? '正在为你和好友连接，请稍候…'
              : result?.message || (added ? `已为 ${result?.sharerName || '好友'} 助力，可玩次数 +1` : '助力没有成功')}
          </Text>

          {added ? (
            <View className="w-full mt-4 px-4 py-3" style={{ background: '#FFF7F5', borderRadius: 16 }}>
              <View className="flex flex-row items-center">
                <Gift size={15} color="#FF4757" />
                <Text className="block text-[#3D2B2B] ml-2 font-semibold" style={{ fontSize: 13 }}>
                  {result?.sharerName || '好友'} 今日已获助力 {result?.bonus ?? 1}/{result?.maxBonus ?? 3} 次
                </Text>
              </View>
              <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                每天最多帮同一位好友助力 1 次，明天还可以再来
              </Text>
            </View>
          ) : null}

          {!loading && !added ? (
            <View className="w-full mt-4 px-4 py-3" style={{ background: '#FFF7F5', borderRadius: 16 }}>
              <View className="flex flex-row items-center">
                <Users size={15} color="#9A8F8F" />
                <Text className="block text-[#6B5B5B] ml-2" style={{ fontSize: 12 }}>
                  玩法：好友闯关次数用完时分享卡片给你，你打开即可为他 +1 次游玩机会
                </Text>
              </View>
            </View>
          ) : null}

          <Button className="w-full mt-5 bg-[#FF4757]" style={{ borderRadius: 999 }} onClick={goLobby}>
            <View className="flex flex-row items-center justify-center">
              <Text className="block text-white font-semibold" style={{ fontSize: 15 }}>
                我也要玩消消乐
              </Text>
              <ChevronRight size={16} color="#FFFFFF" />
            </View>
          </Button>

          {!loading && !added && !result?.reason ? (
            <Button
              className="w-full mt-3 border-0"
              style={{ borderRadius: 999, background: '#FFF1F2' }}
              onClick={() => {
                setLoading(true)
                setResult(null)
                void assist()
              }}
            >
              <Text className="block font-semibold" style={{ fontSize: 14, color: '#FF4757' }}>
                重新助力
              </Text>
            </Button>
          ) : null}
        </View>

        {added ? (
          <View className="mt-4 flex flex-row items-center justify-center">
            <Text className="block text-[#9A8F8F]" style={{ fontSize: 12 }}>
              感谢帮忙，好友可以继续闯关啦
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  )
}
