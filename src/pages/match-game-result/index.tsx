import { useEffect, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import { PartyPopper, Frown, Gift, Dices, RotateCcw, ListChecks } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { getMerchantDetail, getLoginUser, type MatchGamePrize } from '@/lib/match-game'

export default function MatchGameResultPage() {
  const router = useRouter()
  const sessionId = router.params.session_id || ''
  const merchantId = Number(router.params.merchant_id || 0)
  const status = router.params.status === 'won' ? 'won' : 'lost'
  const pairs = Number(router.params.pairs || 0)
  const total = Number(router.params.total || 0)
  const remain = Number(router.params.remain || 0)
  const moves = Number(router.params.moves || 0)

  const [guaranteed, setGuaranteed] = useState<MatchGamePrize[]>([])
  const [blindboxEnabled, setBlindboxEnabled] = useState(false)

  useEffect(() => {
    const user = getLoginUser()
    if (!user || !merchantId) return
    getMerchantDetail(merchantId, user.user_id)
      .then((d) => {
        setGuaranteed(d.guaranteed || [])
        setBlindboxEnabled(!!d.blindbox_enabled && (d.blindbox || []).length > 0)
      })
      .catch((e) => console.warn('[match-game] 结果页加载奖品失败', e))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [merchantId])

  const goReward = (mode: 'guaranteed' | 'blindbox') => {
    Taro.navigateTo({
      url: `/pages/match-game-reward/index?session_id=${sessionId}&merchant_id=${merchantId}&mode=${mode}`,
    })
  }

  return (
    <View className="min-h-screen bg-background px-4 pb-8 pt-10">
      <View className="flex flex-col items-center">
        <View
          className={`flex h-20 w-20 items-center justify-center rounded-full ${status === 'won' ? 'bg-secondary' : 'bg-muted'}`}
        >
          {status === 'won' ? (
            <PartyPopper size={38} color="#FF4757" />
          ) : (
            <Frown size={38} color="#9CA3AF" />
          )}
        </View>
        <Text className="mt-4 block text-xl font-bold text-foreground">
          {status === 'won' ? '通关成功！' : '这局没通关'}
        </Text>
        <Text className="mt-1 block text-sm text-muted-foreground">
          {status === 'won'
            ? `已配对 ${pairs}/${total} 对，用时很短哦`
            : `只完成 ${pairs}/${total} 对，再试一次吧`}
        </Text>

        <View className="mt-3 flex gap-2">
          <Badge variant="secondary">
            <Text>翻牌 {moves} 次</Text>
          </Badge>
          <Badge variant="secondary">
            <Text>今日剩余 {remain} 次</Text>
          </Badge>
        </View>
      </View>

      {status === 'won' ? (
        <View className="mt-6 flex flex-col gap-3">
          <Text className="block text-center text-sm text-muted-foreground">
            选一种领奖方式，马上开奖
          </Text>

          <Card
            className="rounded-2xl border-none shadow-sm"
            onClick={() => goReward('guaranteed')}
          >
            <CardContent className="flex items-center gap-3 p-4">
              <View className="flex h-12 w-12 items-center justify-center rounded-xl bg-secondary">
                <Gift size={22} color="#FF4757" />
              </View>
              <View className="flex-1">
                <Text className="block text-sm font-semibold text-foreground">直接领必得奖品</Text>
                <Text className="mt-1 block text-xs text-muted-foreground">
                  门店承诺的奖品 100% 到手
                  {guaranteed[0] ? `：${guaranteed[0].name}` : ''}
                </Text>
              </View>
              <Badge>
                <Text>稳</Text>
              </Badge>
            </CardContent>
          </Card>

          <Card
            className={`rounded-2xl border-none shadow-sm ${blindboxEnabled ? '' : 'opacity-60'}`}
            onClick={() => {
              if (!blindboxEnabled) {
                Taro.showToast({ title: '该门店暂未开放盲盒', icon: 'none' })
                return
              }
              goReward('blindbox')
            }}
          >
            <CardContent className="flex items-center gap-3 p-4">
              <View className="flex h-12 w-12 items-center justify-center rounded-xl bg-secondary">
                <Dices size={22} color="#FF8A5B" />
              </View>
              <View className="flex-1">
                <Text className="block text-sm font-semibold text-foreground">试试盲盒抽奖</Text>
                <Text className="mt-1 block text-xs text-muted-foreground">
                  有机会抽到更大奖品，没中也有必得奖兜底
                </Text>
              </View>
              <Badge variant="secondary">
                <Text>刺激</Text>
              </Badge>
            </CardContent>
          </Card>
        </View>
      ) : (
        <View className="mt-6 flex flex-col gap-3">
          <Card className="rounded-2xl border-none">
            <CardContent className="p-4">
              <Text className="block text-sm font-semibold text-foreground">下次这样更容易通关</Text>
              <Text className="mt-2 block text-xs text-muted-foreground">
                1. 开局有短暂预览，先记下相同牌面的位置
              </Text>
              <Text className="mt-1 block text-xs text-muted-foreground">
                2. 优先翻开看过的牌，减少无效翻牌
              </Text>
              <Text className="mt-1 block text-xs text-muted-foreground">
                3. 保持节奏，注意剩余时间
              </Text>
            </CardContent>
          </Card>
          {remain > 0 && (
            <Button
              className="w-full"
              onClick={() =>
                Taro.redirectTo({ url: `/pages/match-game-play/index?merchant_id=${merchantId}` })
              }
            >
              <RotateCcw size={16} color="#fff" />
              <Text>再玩一次</Text>
            </Button>
          )}
        </View>
      )}

      <View className="mt-6 flex flex-col gap-2">
        <Button
          variant="outline"
          className="w-full"
          onClick={() => Taro.navigateTo({ url: '/pages/match-game-records/index' })}
        >
          <ListChecks size={16} color="#6B7280" />
          <Text>我的获奖记录</Text>
        </Button>
        <Button
          variant="ghost"
          className="w-full"
          onClick={() => Taro.redirectTo({ url: '/pages/match-game-picker/index' })}
        >
          <Text>返回门店列表</Text>
        </Button>
      </View>
    </View>
  )
}
