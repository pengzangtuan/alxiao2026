import { useCallback, useState } from 'react'
import { View, Text, Image } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import { ArrowLeft, Gift, PartyPopper, Sparkles } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'
import { getNavSafeAreaTop } from '@/lib/utils'

/** 与系统抽奖一致的 3D 粘土盲盒图（七牛对象存储） */
const BOX_IMAGES = [
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9201.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9202.png',
  'https://pzt.pzt2026.top/qiniu/202609/%E7%9B%B2%E7%9B%9203.png',
]

interface DrawReward {
  is_winner?: boolean
  prize_name?: string
  prize_type?: string
  redemption_code?: string
  refund_amount?: number
  merchantName?: string
  ruleHint?: string
  message?: string
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/**
 * 消消乐盲盒抽奖：与系统抽奖同形态（粘土盲盒 → 摇动 → 爆开 → 出奖）。
 * 抽奖结果写入系统抽奖记录，可在「我的抽奖记录」里按「游戏」标签查看。
 */
export default function MatchGameDraw() {
  const router = useRouter()
  const sessionId = String(router.params?.sessionId || '')
  const merchantName = decodeURIComponent(String(router.params?.merchantName || '消消乐门店'))
  const level = Number(router.params?.level) || 1
  const mode: 'guaranteed' | 'blindbox' =
    String(router.params?.mode || '') === 'guaranteed' ? 'guaranteed' : 'blindbox'

  const [stage, setStage] = useState<'idle' | 'opening' | 'result'>('idle')
  const [selectedBox, setSelectedBox] = useState<number | null>(null)
  const [exploding, setExploding] = useState(false)
  const [reward, setReward] = useState<DrawReward | null>(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const openBox = useCallback(
    async (index: number) => {
      if (busy) return
      if (!sessionId) {
        Taro.showToast({ title: '缺少对局信息，请回大厅重试', icon: 'none' })
        return
      }
      setBusy(true)
      setSelectedBox(index)
      setStage('opening')

      const requestDraw = async (): Promise<{ ok: boolean; data?: DrawReward; message?: string }> => {
        try {
          const userId = (await ensureLogin()) || ''
          const res = await Network.request({
            url: `/api/match-game/sessions/${sessionId}/draw`,
            method: 'POST',
            data: { user_id: userId, mode },
          })
          console.log('[MatchGame] 盲盒抽奖响应:', res.data)
          if (res.data?.code !== 200) return { ok: false, message: res.data?.message || '开盒失败' }
          return { ok: true, data: res.data?.data as DrawReward }
        } catch (error) {
          console.error('[MatchGame] 盲盒抽奖失败:', error)
          return { ok: false, message: '网络异常，请稍后再开' }
        }
      }

      const pending = requestDraw()
      await delay(420)
      setExploding(true)
      const result = await pending
      await delay(520)
      if (result.ok) {
        setReward(result.data || null)
      } else {
        setErrorMsg(result.message || '开盒失败')
      }
      setStage('result')
      setBusy(false)
    },
    [busy, mode, sessionId],
  )

  const goRecords = () => {
    Taro.redirectTo({ url: '/pages/lottery-records/index' })
  }

  const goLobby = () => {
    Taro.redirectTo({ url: '/pages/match-game/lobby/index' })
  }

  const safeTop = getNavSafeAreaTop()

  return (
    <View className="min-h-screen" style={{ background: '#FFF6F2' }}>
      {/* 顶部导航 */}
      <View style={{ paddingTop: safeTop }}>
        <View className="flex flex-row items-center justify-between px-4" style={{ height: 44 }}>
          <View onClick={goLobby} style={{ padding: 4 }}>
            <ArrowLeft size={20} color="#3D2B2B" />
          </View>
          <Text className="block text-[#3D2B2B] font-bold" style={{ fontSize: 16 }}>
            消消乐盲盒
          </Text>
          <View style={{ width: 28 }} />
        </View>
      </View>

      <View className="px-4 pb-8">
        <View className="flex flex-col items-center mt-2">
          <View className="clay-tag flex flex-row items-center" style={{ paddingTop: 5, paddingBottom: 5 }}>
            <Sparkles size={13} color="#FFF3B0" />
            <Text className="block text-white font-black ml-1" style={{ fontSize: 11 }}>
              系统同款盲盒
            </Text>
          </View>
          <Text className="block text-[#3D2B2B] font-black mt-2" style={{ fontSize: 20 }}>
            {mode === 'guaranteed' ? '领取第 5 关必得奖品' : '开盲盒 抽好礼'}
          </Text>
          <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 12 }}>
            {merchantName} · 第 {level} 关 · 今日 1 次机会
          </Text>
        </View>

        {/* 盲盒区（3 选 1，视觉与系统抽奖一致） */}
        <View
          className="bg-white mt-4"
          style={{ borderRadius: 24, padding: '16px 12px', boxShadow: '0 10px 24px rgba(255,71,87,0.10)' }}
        >
          <View className="grid grid-cols-3" style={{ gap: 8 }}>
            {BOX_IMAGES.map((img, index) => {
              const isSelected = selectedBox === index
              const isOpening = stage === 'opening'
              const dimmed = isOpening && !isSelected
              const openingThis = isOpening && isSelected
              return (
                <View
                  key={index}
                  style={{ opacity: dimmed ? 0.25 : 1, transition: 'opacity 0.4s', transform: 'scale(0.9)' }}
                  onClick={() => openBox(index)}
                >
                  <View
                    className={
                      openingThis && !exploding
                        ? 'clay-box-shake'
                        : openingThis
                          ? 'clay-box-burst'
                          : 'clay-box-float'
                    }
                    style={{ position: 'relative', animationDelay: `${index * 0.3}s` }}
                  >
                    <View className="rounded-xl overflow-hidden">
                      <Image src={img} className="w-full h-auto" style={{ display: 'block' }} mode="widthFix" />
                    </View>
                  </View>
                </View>
              )
            })}
          </View>
          <View className="flex flex-row justify-center items-center mt-2" style={{ gap: 4 }}>
            <Gift size={12} color="#E8A33D" />
            <Text className="block text-[#E8A33D] font-bold" style={{ fontSize: 11 }}>
              {stage === 'idle' ? '点一个盲盒，开启你的奖品' : '正在开盒，请稍候…'}
            </Text>
          </View>
        </View>

        <View className="mt-4 px-1">
          <Text className="block text-[#9A8F8F]" style={{ fontSize: 11, lineHeight: '17px' }}>
            抽到的奖品会进入「我的抽奖记录」，凭兑换码到门店核销；每天通过消消乐最多抽 1 次。
          </Text>
        </View>
      </View>

      {/* 开盒结果 */}
      <Dialog open={stage === 'result'} onOpenChange={() => undefined}>
        <DialogContent className="bg-white" style={{ borderRadius: 24, width: '86%' }}>
          <View className="flex flex-col items-center">
            <View
              className="flex items-center justify-center"
              style={{ width: 52, height: 52, borderRadius: 26, background: errorMsg ? '#F5F2F2' : '#FFF1EC' }}
            >
              {errorMsg ? <Gift size={24} color="#9A8F8F" /> : <PartyPopper size={24} color="#FF4757" />}
            </View>
            <Text className="block text-[#3D2B2B] font-bold mt-3" style={{ fontSize: 17 }}>
              {errorMsg ? '这次没开成' : reward?.prize_name || '恭喜中奖'}
            </Text>
            <Text className="block text-[#9A8F8F] mt-1 text-center" style={{ fontSize: 12, lineHeight: '18px' }}>
              {errorMsg || reward?.ruleHint || '奖品已到账，可在抽奖记录里查看'}
            </Text>
          </View>

          {!errorMsg && reward?.redemption_code ? (
            <View className="mt-3" style={{ background: '#FFF7F8', borderRadius: 14, padding: '10px 12px' }}>
              <Text className="block text-[#9A8F8F]" style={{ fontSize: 11 }}>
                兑换码（到店出示核销）
              </Text>
              <Text className="block text-[#B4433D] font-black mt-1" style={{ fontSize: 16, letterSpacing: 1 }}>
                {reward.redemption_code}
              </Text>
            </View>
          ) : null}

          <Button className="w-full mt-4" style={{ borderRadius: 999, background: '#FF4757' }} onClick={goRecords}>
            <Text className="block text-white font-semibold" style={{ fontSize: 14 }}>
              查看我的奖品
            </Text>
          </Button>
          <View className="w-full mt-2" onClick={goLobby}>
            <Text className="block text-center text-[#9A8F8F]" style={{ fontSize: 12 }}>
              回游戏大厅
            </Text>
          </View>
        </DialogContent>
      </Dialog>
    </View>
  )
}
