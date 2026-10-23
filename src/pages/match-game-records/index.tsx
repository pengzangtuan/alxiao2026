import { useEffect, useState } from 'react'
import { View, Text, Image } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { Gift, Ticket, ChevronRight, Inbox } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { getLoginUser, getRecords } from '@/lib/match-game'

export default function MatchGameRecordsPage() {
  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<any[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [errMsg, setErrMsg] = useState('')

  const load = async (nextPage = 1) => {
    const user = getLoginUser()
    if (!user) {
      setErrMsg('请先登录后查看')
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const data = await getRecords(user.user_id, nextPage, 20)
      setList(nextPage === 1 ? data.list : [...list, ...data.list])
      setTotal(data.total)
      setPage(nextPage)
    } catch (e: any) {
      console.error('[match-game] 记录加载失败', e)
      setErrMsg(e?.message || '加载失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <View className="min-h-screen bg-background px-4 pb-8 pt-4">
      <View className="mb-3 flex items-center justify-between">
        <Text className="block text-base font-semibold text-foreground">我的获奖记录</Text>
        <Text className="block text-xs text-muted-foreground">共 {total} 份</Text>
      </View>

      {loading && list.length === 0 && (
        <View className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-2xl" />
          ))}
        </View>
      )}

      {!loading && list.length === 0 && (
        <Card className="rounded-2xl border-none">
          <CardContent className="flex flex-col items-center gap-2 p-8">
            <Inbox size={30} color="#9CA3AF" />
            <Text className="block text-sm text-muted-foreground">
              {errMsg || '还没有获奖记录，去玩一局吧'}
            </Text>
            <Button
              size="sm"
              onClick={() => Taro.redirectTo({ url: '/pages/match-game-picker/index' })}
            >
              <Text>去玩消消乐</Text>
            </Button>
          </CardContent>
        </Card>
      )}

      <View className="flex flex-col gap-3">
        {list.map((item) => (
          <Card key={item.id} className="rounded-2xl border-none shadow-sm">
            <CardContent className="p-3">
              <View className="flex items-center gap-3">
                {item.merchant?.logo ? (
                  <Image
                    src={item.merchant.logo}
                    className="h-12 w-12 rounded-xl"
                    mode="aspectFill"
                    showMenuByLongpress
                  />
                ) : (
                  <View className="flex h-12 w-12 items-center justify-center rounded-xl bg-secondary">
                    <Gift size={20} color="#FF4757" />
                  </View>
                )}
                <View className="flex-1">
                  <View className="flex items-center justify-between">
                    <Text className="block text-sm font-semibold text-foreground">
                      {item.prize_name || '奖品'}
                    </Text>
                    <Badge variant={item.is_fallback ? 'secondary' : 'default'}>
                      <Text>{item.mode === 'blindbox' ? '盲盒' : '必得'}</Text>
                    </Badge>
                  </View>
                  <Text className="mt-1 block text-xs text-muted-foreground">
                    {item.merchant?.name || '门店'} · {String(item.created_at || '').slice(0, 16).replace('T', ' ')}
                  </Text>
                  <View className="mt-1 flex items-center gap-2">
                    {!!item.redemption_code && (
                      <Text className="block text-xs text-primary">核销码 {item.redemption_code}</Text>
                    )}
                    {item.prize_type === 'coupon' && (
                      <View
                        className="flex items-center gap-1"
                        onClick={() => Taro.navigateTo({ url: '/pages/coupons/index' })}
                      >
                        <Ticket size={12} color="#6B7280" />
                        <Text className="block text-xs text-muted-foreground">去卡包</Text>
                        <ChevronRight size={12} color="#9CA3AF" />
                      </View>
                    )}
                  </View>
                </View>
              </View>
            </CardContent>
          </Card>
        ))}
      </View>

      {list.length > 0 && list.length < total && (
        <Button
          variant="outline"
          className="mt-4 w-full"
          disabled={loading}
          onClick={() => load(page + 1)}
        >
          <Text>{loading ? '加载中…' : '加载更多'}</Text>
        </Button>
      )}
    </View>
  )
}
