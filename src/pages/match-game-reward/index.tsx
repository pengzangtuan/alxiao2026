import { useEffect, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import { Gift, Ticket, Sparkles, Copy, ArrowRight } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { drawPrize, getLoginUser, type DrawResult } from '@/lib/match-game'

export default function MatchGameRewardPage() {
  const router = useRouter()
  const sessionId = router.params.session_id || ''
  const merchantId = Number(router.params.merchant_id || 0)
  const mode = router.params.mode === 'blindbox' ? 'blindbox' : 'guaranteed'

  const [loading, setLoading] = useState(true)
  const [drawing, setDrawing] = useState(true)
  const [result, setResult] = useState<DrawResult | null>(null)
  const [errMsg, setErrMsg] = useState('')

  useEffect(() => {
    const run = async () => {
      const user = getLoginUser()
      if (!user) {
        setErrMsg('请先登录')
        setLoading(false)
        setDrawing(false)
        return
      }
      try {
        const timer = setTimeout(() => setDrawing(false), 1200)
        const data = await drawPrize(sessionId, user.user_id, mode)
        clearTimeout(timer)
        setResult(data)
      } catch (e: any) {
        console.error('[match-game] 领奖失败', e)
        setErrMsg(e?.message || '领奖失败，请稍后重试')
      } finally {
        setDrawing(false)
        setLoading(false)
      }
    }
    run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, mode])

  const copyCode = () => {
    if (!result?.redemption_code) return
    Taro.setClipboardData({ data: result.redemption_code })
  }

  const prizeTypeText = (t?: string) =>
    t === 'product' ? '实物/商品券' : t === 'free_meal' ? '霸王餐免单' : '门店优惠券'

  return (
    <View className="min-h-screen bg-background px-4 pb-8 pt-8">
      <View className="flex flex-col items-center">
        <View className="flex h-16 w-16 items-center justify-center rounded-full bg-secondary">
          <Sparkles size={30} color="#FF4757" />
        </View>
        <Text className="mt-3 block text-lg font-bold text-foreground">
          {drawing ? '开奖中…' : result ? '恭喜获得奖品' : '领奖未完成'}
        </Text>
        <Text className="mt-1 block text-xs text-muted-foreground">
          {mode === 'blindbox' ? '盲盒抽奖' : '必得奖品'}
          {result?.is_fallback ? ' · 已自动回落为必得奖' : ''}
        </Text>
      </View>

      {loading || drawing ? (
        <View className="mt-6 flex flex-col gap-3">
          <Skeleton className="h-32 w-full rounded-2xl" />
          <Skeleton className="h-10 w-full rounded-full" />
        </View>
      ) : errMsg ? (
        <Card className="mt-6 rounded-2xl border-none">
          <CardContent className="flex flex-col items-center gap-3 p-6">
            <Text className="block text-sm text-muted-foreground">{errMsg}</Text>
            <Button size="sm" onClick={() => Taro.redirectTo({ url: '/pages/match-game-picker/index' })}>
              <Text>返回门店列表</Text>
            </Button>
          </CardContent>
        </Card>
      ) : (
        result && (
          <View className="mt-6 flex flex-col gap-3">
            <Card className="overflow-hidden rounded-2xl border-none shadow-md">
              <View className="h-2 w-full bg-gradient-to-r from-primary to-primary" />
              <CardContent className="p-4">
                <View className="flex items-center gap-3">
                  <View className="flex h-16 w-16 items-center justify-center rounded-2xl bg-secondary">
                    <Gift size={28} color="#FF4757" />
                  </View>
                  <View className="flex-1">
                    <Text className="block text-base font-bold text-foreground">
                      {result.prize_name || result.product_name}
                    </Text>
                    <Text className="mt-1 block text-xs text-muted-foreground">
                      {prizeTypeText(result.prize_type)}
                    </Text>
                  </View>
                  <Badge>
                    <Text>已到账</Text>
                  </Badge>
                </View>

                {!!result.redemption_code && (
                  <View
                    className="mt-3 flex items-center justify-between rounded-xl bg-muted px-3 py-2"
                    onClick={copyCode}
                  >
                    <View>
                      <Text className="block text-xs text-muted-foreground">核销码（到店出示）</Text>
                      <Text className="block text-sm font-semibold text-foreground">
                        {result.redemption_code}
                      </Text>
                    </View>
                    <View className="flex items-center gap-1">
                      <Copy size={14} color="#6B7280" />
                      <Text className="block text-xs text-muted-foreground">复制</Text>
                    </View>
                  </View>
                )}

                {result.prize_type === 'coupon' && (
                  <View className="mt-3 rounded-xl bg-muted px-3 py-2">
                    <Text className="block text-xs text-muted-foreground">
                      优惠券已放入「我的优惠券」，可在下单时抵扣
                      {result.discount_rate ? `（${result.discount_rate} 折）` : ''}
                    </Text>
                  </View>
                )}

                {result.refund_amount > 0 && (
                  <View className="mt-2 rounded-xl bg-muted px-3 py-2">
                    <Text className="block text-xs text-muted-foreground">
                      返现 ¥{result.refund_amount} 正在原路退回（
                      {result.refund_status === 'refunded' ? '已到账' : '处理中'}）
                    </Text>
                  </View>
                )}
              </CardContent>
            </Card>

            <Button
              className="w-full"
              onClick={() => Taro.navigateTo({ url: '/pages/coupons/index' })}
            >
              <Ticket size={16} color="#fff" />
              <Text>去我的卡包查看</Text>
            </Button>
            <Button
              variant="outline"
              className="w-full"
              onClick={() =>
                Taro.redirectTo({ url: `/pages/match-game-play/index?merchant_id=${merchantId}` })
              }
            >
              <Text>再来一局</Text>
              <ArrowRight size={16} color="#6B7280" />
            </Button>
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => Taro.redirectTo({ url: '/pages/match-game-picker/index' })}
            >
              <Text>返回门店列表</Text>
            </Button>
          </View>
        )
      )}
    </View>
  )
}
