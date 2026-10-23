import { useEffect, useRef, useState } from 'react'
import { View, Text, Image } from '@tarojs/components'
import Taro, { useRouter } from '@tarojs/taro'
import { Clock, MousePointerClick, Trophy, X } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  createSession,
  getLoginUser,
  getMerchantDetail,
  settleSession,
  type MatchGamePrize,
  type SessionData,
} from '@/lib/match-game'

/** 牌背占位图（用渐变 + 图标，不引入外部资源） */
function CardBack() {
  return (
    <View className="flex h-full w-full items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary">
      <Text className="block text-lg font-bold text-primary-foreground opacity-80">?</Text>
    </View>
  )
}

export default function MatchGamePlayPage() {
  const router = useRouter()
  const merchantId = Number(router.params.merchant_id || 0)

  const [loading, setLoading] = useState(true)
  const [session, setSession] = useState<SessionData | null>(null)
  const [merchantName, setMerchantName] = useState('')
  const [prizes, setPrizes] = useState<MatchGamePrize[]>([])
  const [flipped, setFlipped] = useState<number[]>([])
  const [matched, setMatched] = useState<number[]>([])
  const [moves, setMoves] = useState(0)
  const [timeLeft, setTimeLeft] = useState(90)
  const [peeking, setPeeking] = useState(true)
  const [locking, setLocking] = useState(false)
  const [finished, setFinished] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  const firstRef = useRef<number | null>(null)
  const lockRef = useRef(false)
  const startedAtRef = useRef<number>(Date.now())
  const finishedRef = useRef(false)
  const matchedRef = useRef<number[]>([])
  const movesRef = useRef(0)

  /** 结束牌局：结算 + 跳转结果页 */
  const finish = async (reason: 'win' | 'timeout') => {
    if (finishedRef.current || !session) return
    finishedRef.current = true
    setFinished(true)
    const durationMs = Date.now() - startedAtRef.current
    try {
      const res = await settleSession(session.session_id, {
        user_id: getLoginUser()?.user_id || '',
        matched: matchedRef.current,
        moves: movesRef.current,
        durationMs,
      })
      const status = reason === 'timeout' ? 'lost' : res.status
      Taro.redirectTo({
        url: `/pages/match-game-result/index?session_id=${session.session_id}&merchant_id=${merchantId}&status=${status}&pairs=${res.pairs_matched}&total=${res.total_pairs}&remain=${res.remain_play}&moves=${movesRef.current}&duration=${durationMs}`,
      })
    } catch (e: any) {
      console.error('[match-game] 结算失败', e)
      Taro.showToast({ title: e?.message || '结算失败', icon: 'none' })
      finishedRef.current = false
      setFinished(false)
    }
  }

  const startGame = async () => {
    const user = getLoginUser()
    if (!user) {
      Taro.showToast({ title: '请先登录', icon: 'none' })
      return
    }
    if (!merchantId) {
      setErrMsg('缺少门店信息')
      setLoading(false)
      return
    }
    setLoading(true)
    setErrMsg('')
    try {
      const detail = await getMerchantDetail(merchantId, user.user_id)
      setMerchantName(detail.merchant?.name || '')
      setPrizes([...(detail.guaranteed || []), ...(detail.blindbox || [])])

      const data = await createSession(user.user_id, merchantId)
      setSession(data)
      setTimeLeft(data.time_limit_sec)
      setPeeking((data.peek_ms || 800) > 0)
      startedAtRef.current = Date.now()
      finishedRef.current = false
      firstRef.current = null
      lockRef.current = false
      matchedRef.current = []
      movesRef.current = 0
      setMatched([])
      setFlipped([])
      setMoves(0)
      setTimeout(() => setPeeking(false), data.peek_ms || 800)
    } catch (e: any) {
      console.error('[match-game] 开局失败', e)
      setErrMsg(e?.message || '开局失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    startGame()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [merchantId])

  // 倒计时
  useEffect(() => {
    if (!session || finished || peeking) return
    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer)
          finish('timeout')
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.session_id, finished, peeking])

  const onFlip = (pos: number) => {
    if (!session || peeking || finished || lockRef.current) return
    if (flipped.includes(pos) || matched.includes(pos)) return

    const card = session.layout.find((l) => l.pos === pos)
    if (!card) return

    if (firstRef.current === null) {
      firstRef.current = pos
      setFlipped([pos])
      return
    }

    const firstPos = firstRef.current
    const firstCard = session.layout.find((l) => l.pos === firstPos)
    setFlipped([firstPos, pos])
    movesRef.current += 1
    setMoves(movesRef.current)

    if (firstCard && firstCard.pair_id === card.pair_id) {
      const nextMatched = [...matchedRef.current, firstPos, pos]
      matchedRef.current = nextMatched
      setMatched(nextMatched)
      firstRef.current = null
      if (nextMatched.length >= session.cards) {
        setTimeout(() => finish('win'), 260)
      }
      return
    }

    lockRef.current = true
    setLocking(true)
    setTimeout(() => {
      setFlipped([])
      firstRef.current = null
      lockRef.current = false
      setLocking(false)
    }, 620)
  }

  const exitGame = () => {
    Taro.showModal({
      title: '退出本局？',
      content: '中途退出不返还次数，确定离开吗？',
      success: (r) => {
        if (r.confirm) Taro.navigateBack()
      },
    })
  }

  const cardSize = session && session.cards >= 16 ? 'h-16 w-16' : 'h-20 w-20'

  return (
    <View className="flex min-h-screen flex-col bg-background">
      {/* 顶部信息 */}
      <View className="flex items-center justify-between px-4 pt-3">
        <View className="flex items-center gap-2">
          <Clock size={18} color={timeLeft <= 10 ? '#FF4757' : '#6B7280'} />
          <Text
            className={`block text-lg font-bold ${timeLeft <= 10 ? 'text-destructive' : 'text-foreground'}`}
          >
            {timeLeft}s
          </Text>
        </View>
        <Text className="block text-sm text-muted-foreground">{merchantName || '消消乐'}</Text>
        <View onClick={exitGame} className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
          <X size={16} color="#6B7280" />
        </View>
      </View>

      {/* 进度 */}
      <View className="mt-3 px-4">
        <Card className="rounded-2xl border-none shadow-sm">
          <CardContent className="p-3">
            <View className="flex items-center justify-between">
              <View className="flex items-center gap-1">
                <Trophy size={16} color="#FF8A5B" />
                <Text className="block text-sm font-semibold text-foreground">
                  已配对 {matched.length / 2}/{session?.pairs ?? 0}
                </Text>
              </View>
              <View className="flex items-center gap-1">
                <MousePointerClick size={14} color="#9CA3AF" />
                <Text className="block text-xs text-muted-foreground">翻牌 {moves} 次</Text>
              </View>
            </View>
            <View className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
              <View
                className="h-full rounded-full bg-primary"
                style={{
                  width: `${session ? Math.min(100, (matched.length / session.cards) * 100) : 0}%`,
                }}
              />
            </View>
          </CardContent>
        </Card>
      </View>

      {/* 棋盘 */}
      <View className="flex flex-1 flex-col items-center justify-center px-4">
        {loading && <Text className="block text-sm text-muted-foreground">正在发牌…</Text>}

        {!loading && !!errMsg && (
          <View className="flex flex-col items-center gap-3">
            <Text className="block text-sm text-muted-foreground">{errMsg}</Text>
            <Button size="sm" onClick={startGame}>
              <Text>重新开始</Text>
            </Button>
            <Button size="sm" variant="outline" onClick={() => Taro.navigateBack()}>
              <Text>返回门店列表</Text>
            </Button>
          </View>
        )}

        {!loading && !errMsg && session && (
          <View className="rounded-3xl bg-card p-3 shadow-md">
            <View className="flex flex-wrap justify-center gap-2">
              {session.layout.map((card) => {
                const isOpen =
                  peeking || flipped.includes(card.pos) || matched.includes(card.pos)
                const isDone = matched.includes(card.pos)
                return (
                  <View
                    key={card.pos}
                    className={`${cardSize} overflow-hidden rounded-xl`}
                    style={{
                      opacity: isDone ? 0.55 : 1,
                      transform: isDone ? 'scale(0.96)' : 'scale(1)',
                      transition: 'all 200ms ease',
                    }}
                    onClick={() => onFlip(card.pos)}
                  >
                    {isOpen ? (
                      <View className="flex h-full w-full flex-col items-center justify-center bg-card">
                        {card.image_url ? (
                          <Image
                            src={card.image_url}
                            className="h-full w-full rounded-xl"
                            mode="aspectFill"
                            showMenuByLongpress
                          />
                        ) : (
                          <>
                            <Trophy size={20} color="#FF4757" />
                            <Text className="mt-1 block px-1 text-center text-xs text-foreground">
                              {card.name.slice(0, 4)}
                            </Text>
                          </>
                        )}
                      </View>
                    ) : (
                      <CardBack />
                    )}
                  </View>
                )
              })}
            </View>
          </View>
        )}
      </View>

      {/* 底部提示 */}
      <View className="px-4 pb-6">
        <View className="flex items-center justify-center gap-1">
          <Text className="block text-xs text-muted-foreground">
            {peeking
              ? '记住牌面位置，即将开始'
              : locking
                ? '不是同一对，再看一眼…'
                : `共 ${session?.pairs ?? 0} 对牌，配对完即可通关`}
          </Text>
        </View>
        {prizes.length > 0 && (
          <View className="mt-2 flex flex-wrap justify-center gap-1">
            {prizes.slice(0, 4).map((p) => (
              <View key={p.id} className="rounded-full bg-muted px-2 py-1">
                <Text className="block text-xs text-muted-foreground">{p.name}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  )
}
