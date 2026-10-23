import { useCallback, useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import Taro, { useDidShow, useShareAppMessage } from '@tarojs/taro'
import {
  Sprout,
  Gift,
  Users,
  Puzzle,
  Sparkles,
  ChevronRight,
  Trophy,
  Coins,
  Ticket,
  ListChecks,
  Info,
  PartyPopper
} from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import AppTabBar from '@/components/app-tab-bar'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'

type GameStatus = 'open' | 'soon'

interface GameRules {
  steps: string[]
  rewards: string[]
  notes: string[]
}

interface GameItem {
  id: string
  name: string
  tagline: string
  reward: string
  status: GameStatus
  gradient: string
  iconColor: string
  url?: string
  rules: GameRules
}

const GAMES: GameItem[] = [
  {
    id: 'orchard',
    name: '我的果园',
    tagline: '每天浇水种果树，成熟收获兑满减券',
    reward: '满减券 · 水滴',
    status: 'open',
    gradient: 'linear-gradient(135deg,#34D399,#10B981)',
    iconColor: '#10B981',
    url: '/pages/orchard/index',
    rules: {
      steps: [
        '每天进入果园签到浇水，水滴直接浇灌当前果树',
        '三餐时段可领免费水滴，做任务、邀请好友还能攒更多',
        '果树成熟后收获入库，用库存果树兑换满减券，再种下一棵'
      ],
      rewards: ['满减券（果园兑换中心）', '积分可按比例兑换水滴', '补浇卡每周期限量使用'],
      notes: [
        '漏浇可补浇，补浇卡用完也可用积分补浇',
        '消费核销每 1 元返 10 积分，撤销核销自动扣回',
        '果树共 6 个生长阶段，越靠后需要的成长值越多'
      ]
    }
  },
  {
    id: 'lottery',
    name: '下单抽奖',
    tagline: '下单即得抽奖机会，抽中直接当餐免单',
    reward: '霸王餐 · 折扣券',
    status: 'open',
    gradient: 'linear-gradient(135deg,#FF6B81,#FF4757)',
    iconColor: '#FF4757',
    url: '/pages/lottery-records/index',
    rules: {
      steps: [
        '购买套餐并支付成功，即获得该订单的抽奖机会',
        '在订单详情或「抽奖记录」里发起抽奖',
        '抽中霸王餐即当餐免单，中奖结果实时可查'
      ],
      rewards: ['霸王餐（当餐免单）', '折扣券 / 加赠菜品', '未中奖也有参与记录可查'],
      notes: [
        '每个订单的抽奖次数以下单页展示为准',
        '中奖后请到店出示核销码，由商家核销使用',
        '抽奖记录可在「我的 - 抽奖记录」随时查看'
      ]
    }
  },
  {
    id: 'team',
    name: '组队抽奖',
    tagline: '当团长必得奖，队友进队人人有奖',
    reward: '团长奖 · 加码奖',
    status: 'open',
    gradient: 'linear-gradient(135deg,#A78BFA,#8B5CF6)',
    iconColor: '#8B5CF6',
    url: '/pages/lottery-records/index',
    rules: {
      steps: [
        '下单后在支付成功弹窗选择「组队抽」，成为团长',
        '把队伍分享给好友，好友进队一起拆盒',
        '满员后自动开奖，团长与队员分别从各自奖池抽取'
      ],
      rewards: ['团长必得「团长奖」', '有概率升档「团长加码奖」', '队员从队员奖池抽取，人人有份'],
      notes: [
        '团长奖库存独立，数量有限先到先得',
        '队伍人数与开奖时间以活动页展示为准',
        '组队订单需整队处理，不支持单人单独退款'
      ]
    }
  },
  {
    id: 'match3',
    name: '消消乐',
    tagline: '限步消除团子，通关领指定奖品或抽奖机会',
    reward: '指定奖品 · 抽奖机会',
    status: 'soon',
    gradient: 'linear-gradient(135deg,#FBBF24,#F97316)',
    iconColor: '#F59E0B',
    rules: {
      steps: [
        '从游戏大厅进入活动页，点击「开始挑战」消耗一次机会',
        '在限定步数内交换相邻团子，三个同色连成一线即消除',
        '步数用完前达成收集目标即通关，立刻领奖'
      ],
      rewards: ['通关必得商家指定奖品', '或获得一次抽奖机会（以商家配置为准）'],
      notes: [
        '每日可玩次数、是否需核销订单参与，由商家在活动里配置',
        '奖品到店出示券码兑换，每人限领次数以活动规则为准',
        '该玩法正在开发中，上线后会在大厅显示「进行中」'
      ]
    }
  }
]

export default function GameHallPage() {
  const [freeMealCount, setFreeMealCount] = useState(0)
  const [winCount, setWinCount] = useState(0)
  const [points, setPoints] = useState(0)
  const [rulesGame, setRulesGame] = useState<GameItem | null>(null)
  const [userId, setUserId] = useState('')

  const loadData = useCallback(async (uid: string) => {
    if (!uid) return
    try {
      const [recordRes, userRes] = await Promise.all([
        Network.request({ url: `/api/lottery/user/${uid}` }),
        Network.request({ url: `/api/users/${uid}` })
      ])
      console.log('[GameHall] lottery records:', recordRes.data)
      console.log('[GameHall] user:', userRes.data)

      const records = (recordRes.data as any)?.data
      if (Array.isArray(records)) {
        const winners = records.filter((r: any) => r.is_winner)
        setWinCount(winners.length)
        setFreeMealCount(winners.filter((r: any) => r.prize_type === 'free_meal').length)
      }
      const user = (userRes.data as any)?.data
      if (user) setPoints(Number(user.points || 0))
    } catch (error) {
      console.error('[GameHall] load data failed:', error)
    }
  }, [])

  useDidShow(() => {
    const uid = String(Taro.getStorageSync('user_id') || '')
    if (uid) {
      setUserId(uid)
      loadData(uid)
      return
    }
    // 未登录：走静默登录，保证大厅数据可展示（游客也能先逛）
    ensureLogin()
      .then((newUid) => {
        setUserId(newUid)
        loadData(newUid)
      })
      .catch((error) => console.error('[GameHall] silent login failed:', error))
  })

  useShareAppMessage(() => ({
    title: '游戏大厅上线啦！玩小游戏赢霸王餐',
    path: '/pages/tuantuan/index'
  }))

  const openGame = (game: GameItem) => {
    if (game.status === 'soon') {
      setRulesGame(game)
      Taro.showToast({ title: '正在开发中，先看看玩法', icon: 'none' })
      return
    }
    if (!game.url) return
    if (!userId) {
      Taro.showToast({ title: '请先登录后再玩', icon: 'none' })
      return
    }
    Taro.navigateTo({ url: game.url }).catch((error) => {
      console.error('[GameHall] open game failed:', error)
      Taro.showToast({ title: '页面打开失败，请重试', icon: 'none' })
    })
  }

  const quickEntries = [
    {
      key: 'tasks',
      title: '做任务攒水',
      desc: '团购 · 分享 · 邀请',
      gradient: 'linear-gradient(135deg,#F97316,#FB923C)',
      icon: <ListChecks size={18} color="#FFFFFF" />,
      url: '/pages/orchard-tasks/index'
    },
    {
      key: 'coupons',
      title: '领券中心',
      desc: '果树兑换满减券',
      gradient: 'linear-gradient(135deg,#FF4757,#FB7185)',
      icon: <Ticket size={18} color="#FFFFFF" />,
      url: '/pages/orchard-coupons/index'
    },
    {
      key: 'rewards',
      title: '我的奖励',
      desc: '中奖记录与奖品',
      gradient: 'linear-gradient(135deg,#8B5CF6,#A78BFA)',
      icon: <Trophy size={18} color="#FFFFFF" />,
      url: '/pages/lottery-records/index'
    }
  ]

  return (
    <View className="min-h-screen bg-gray-50 pb-32">
      {/* ============ 顶部：游戏大厅头部 ============ */}
      <View
        className="relative overflow-hidden px-4 pt-6 pb-8"
        style={{ background: 'linear-gradient(160deg,#FF4757 0%,#FF6B81 52%,#FF9F43 100%)' }}
      >
        <View
          className="absolute rounded-full"
          style={{ width: '45%', height: 0, paddingBottom: '45%', top: '-18%', right: '-12%', backgroundColor: 'rgba(255,255,255,0.14)' }}
        />
        <View
          className="absolute rounded-full"
          style={{ width: '28%', height: 0, paddingBottom: '28%', bottom: '-12%', left: '-8%', backgroundColor: 'rgba(255,255,255,0.1)' }}
        />

        <View className="relative flex items-center justify-between">
          <View className="flex-1">
            <View className="flex items-center">
              <Text className="block text-xs font-bold tracking-widest" style={{ color: 'rgba(255,255,255,0.85)' }}>
                GAME HALL
              </Text>
              <View className="rounded-full px-2 py-1 ml-2" style={{ backgroundColor: 'rgba(255,255,255,0.22)' }}>
                <Text className="block text-xs font-bold" style={{ color: '#fff' }}>赢霸王餐</Text>
              </View>
            </View>
            <Text className="block text-2xl font-black mt-1" style={{ color: '#fff', textShadow: '0 2px 8px rgba(194,24,51,0.35)' }}>
              游戏大厅
            </Text>
            <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.9)' }}>
              玩小游戏赚奖励，每天都有新玩法
            </Text>
          </View>
          <View
            className="rounded-full flex items-center justify-center"
            style={{ width: 44, height: 44, backgroundColor: 'rgba(255,255,255,0.22)' }}
            onClick={() => Taro.navigateTo({ url: '/pages/lottery-records/index' })}
          >
            <Trophy size={22} color="#FFFFFF" />
          </View>
        </View>

        {/* 战绩三宫格 */}
        <View
          className="relative rounded-2xl mt-5 px-2 py-3 flex flex-row"
          style={{ backgroundColor: 'rgba(255,255,255,0.18)' }}
        >
          {[
            { icon: <PartyPopper size={16} color="#fff" />, value: freeMealCount, label: '累计中霸王餐' },
            { icon: <Gift size={16} color="#fff" />, value: winCount, label: '累计中奖' },
            { icon: <Coins size={16} color="#fff" />, value: points, label: '我的积分' }
          ].map((item) => (
            <View key={item.label} className="flex-1 flex flex-col items-center">
              <View className="flex flex-row items-center">
                {item.icon}
                <Text className="block text-lg font-black ml-1" style={{ color: '#fff' }}>
                  {item.value}
                </Text>
              </View>
              <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.85)' }}>
                {item.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* ============ 今日主推：果园 ============ */}
      <View className="px-4 -mt-5">
        <View
          className="rounded-3xl p-4"
          style={{
            background: 'linear-gradient(135deg,#34D399,#10B981)',
            boxShadow: '0 12px 28px -16px rgba(16,185,129,0.85)'
          }}
          onClick={() => openGame(GAMES[0])}
        >
          <View className="flex flex-row items-center">
            <View
              className="rounded-2xl flex items-center justify-center"
              style={{ width: 48, height: 48, backgroundColor: 'rgba(255,255,255,0.22)' }}
            >
              <Sprout size={26} color="#FFFFFF" />
            </View>
            <View className="flex-1 ml-3">
              <View className="flex flex-row items-center">
                <Text className="block text-base font-black" style={{ color: '#fff' }}>今日必玩 · 我的果园</Text>
                <View className="rounded-full px-2 py-1 ml-2" style={{ backgroundColor: 'rgba(255,255,255,0.26)' }}>
                  <Text className="block text-xs font-bold" style={{ color: '#fff' }}>签到浇水</Text>
                </View>
              </View>
              <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.92)' }}>
                浇水养树 → 成熟收获 → 兑换满减券
              </Text>
            </View>
            <ChevronRight size={20} color="#FFFFFF" />
          </View>
          <View className="flex flex-row items-center mt-3 rounded-full px-3 py-2" style={{ backgroundColor: 'rgba(255,255,255,0.18)' }}>
            <Sparkles size={14} color="#FFFBEB" />
            <Text className="block text-xs ml-2 flex-1" style={{ color: 'rgba(255,255,255,0.92)' }}>
              今日浇水还有额外水滴，别错过
            </Text>
            <Text className="block text-xs font-bold" style={{ color: '#fff' }}>去浇水</Text>
          </View>
        </View>
      </View>

      {/* ============ 全部小游戏 ============ */}
      <View className="px-4 mt-6">
        <View className="flex flex-row items-center justify-between mb-3">
          <View className="flex flex-row items-center">
            <View
              className="rounded-2xl bg-white flex items-center justify-center"
              style={{ width: 32, height: 32, boxShadow: '0 4px 12px -6px rgba(0,0,0,0.12)' }}
            >
              <Puzzle size={18} color="#FF4757" />
            </View>
            <Text className="block text-lg font-black ml-2" style={{ color: '#1c1917' }}>全部小游戏</Text>
          </View>
          <Text className="block text-xs font-bold" style={{ color: '#78716c' }}>共 {GAMES.length} 款</Text>
        </View>

        {GAMES.map((game) => (
          <View
            key={game.id}
            className="bg-white rounded-3xl p-4 mb-3"
            style={{ boxShadow: '0 10px 26px -18px rgba(0,0,0,0.3)' }}
            onClick={() => openGame(game)}
          >
            <View className="flex flex-row items-start">
              <View
                className="rounded-2xl flex items-center justify-center"
                style={{ width: 56, height: 56, background: game.gradient }}
              >
                {game.id === 'orchard' ? <Sprout size={28} color="#fff" /> : null}
                {game.id === 'lottery' ? <Gift size={28} color="#fff" /> : null}
                {game.id === 'team' ? <Users size={28} color="#fff" /> : null}
                {game.id === 'match3' ? <Puzzle size={28} color="#fff" /> : null}
              </View>
              <View className="flex-1 ml-3">
                <View className="flex flex-row items-center">
                  <Text className="block text-base font-black" style={{ color: '#1c1917' }}>{game.name}</Text>
                  <View
                    className="rounded-full px-2 py-1 ml-2"
                    style={{ backgroundColor: game.status === 'open' ? 'rgba(16,185,129,0.12)' : 'rgba(120,113,108,0.12)' }}
                  >
                    <Text className="block text-xs font-bold" style={{ color: game.status === 'open' ? '#059669' : '#78716c' }}>
                      {game.status === 'open' ? '进行中' : '即将上线'}
                    </Text>
                  </View>
                </View>
                <Text className="block text-xs mt-1 leading-5" style={{ color: '#78716c' }}>
                  {game.tagline}
                </Text>
                <View className="flex flex-row items-center mt-2">
                  <View
                    className="rounded-full px-2 py-1 flex flex-row items-center"
                    style={{ backgroundColor: 'rgba(255,71,87,0.08)' }}
                  >
                    <Coins size={12} color={game.iconColor} />
                    <Text className="block text-xs font-bold ml-1" style={{ color: game.iconColor }}>{game.reward}</Text>
                  </View>
                </View>
              </View>
              <View
                className="flex flex-col items-end"
                onClick={(e) => {
                  e.stopPropagation()
                  setRulesGame(game)
                }}
              >
                <View className="flex flex-row items-center rounded-full px-2 py-1" style={{ backgroundColor: 'rgba(0,0,0,0.04)' }}>
                  <Info size={12} color="#78716c" />
                  <Text className="block text-xs ml-1" style={{ color: '#78716c' }}>规则</Text>
                </View>
              </View>
            </View>

            <View
              className="mt-3 rounded-full flex flex-row items-center justify-center"
              style={{
                height: 38,
                background: game.status === 'open' ? game.gradient : 'rgba(0,0,0,0.06)'
              }}
            >
              <Text className="block text-sm font-bold" style={{ color: game.status === 'open' ? '#fff' : '#9CA3AF' }}>
                {game.status === 'open' ? '立即去玩' : '查看玩法'}
              </Text>
              <ChevronRight size={16} color={game.status === 'open' ? '#fff' : '#9CA3AF'} />
            </View>
          </View>
        ))}
      </View>

      {/* ============ 快捷入口 ============ */}
      <View className="px-4 mt-3 flex flex-row" style={{ gap: 10 }}>
        {quickEntries.map((entry) => (
          <View
            key={entry.key}
            className="flex-1 rounded-3xl p-3"
            style={{ background: entry.gradient }}
            onClick={() => {
              if (!userId) {
                Taro.showToast({ title: '请先登录', icon: 'none' })
                return
              }
              Taro.navigateTo({ url: entry.url })
            }}
          >
            <View className="rounded-xl flex items-center justify-center" style={{ width: 30, height: 30, backgroundColor: 'rgba(255,255,255,0.22)' }}>
              {entry.icon}
            </View>
            <Text className="block text-sm font-black mt-2" style={{ color: '#fff' }}>{entry.title}</Text>
            <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.88)' }}>{entry.desc}</Text>
          </View>
        ))}
      </View>

      {/* ============ 更多玩法预告 ============ */}
      <View className="px-4 mt-5">
        <View className="bg-white rounded-3xl p-4" style={{ boxShadow: '0 10px 26px -18px rgba(0,0,0,0.25)' }}>
          <View className="flex flex-row items-center">
            <View className="rounded-xl flex items-center justify-center" style={{ width: 30, height: 30, backgroundColor: 'rgba(255,71,87,0.08)' }}>
              <Sparkles size={16} color="#FF4757" />
            </View>
            <Text className="block text-sm font-black ml-2" style={{ color: '#1c1917' }}>更多玩法正在路上</Text>
          </View>
          <Text className="block text-xs mt-2 leading-5" style={{ color: '#78716c' }}>
            转盘、拼团、集卡等营销玩法会陆续加入游戏大厅，玩得越多攒得越多，霸王餐中奖机会也越大。
          </Text>
          <View className="flex flex-row mt-3" style={{ gap: 8 }}>
            {['幸运转盘', '集卡抽奖', '签到打卡'].map((name) => (
              <View key={name} className="rounded-full px-3 py-1" style={{ backgroundColor: '#F5F5F4' }}>
                <Text className="block text-xs" style={{ color: '#A8A29E' }}>{name} · 敬请期待</Text>
              </View>
            ))}
          </View>
        </View>
      </View>

      {/* ============ 玩法规则弹层 ============ */}
      <Dialog open={!!rulesGame} onOpenChange={(open) => { if (!open) setRulesGame(null) }}>
        <DialogContent className="rounded-3xl border-0 bg-white p-5" style={{ width: '88%' }}>
          {rulesGame ? (
            <View className="w-full">
              <View className="flex flex-row items-center">
                <View
                  className="rounded-xl flex items-center justify-center"
                  style={{ width: 36, height: 36, background: rulesGame.gradient }}
                >
                  {rulesGame.id === 'orchard' ? <Sprout size={20} color="#fff" /> : null}
                  {rulesGame.id === 'lottery' ? <Gift size={20} color="#fff" /> : null}
                  {rulesGame.id === 'team' ? <Users size={20} color="#fff" /> : null}
                  {rulesGame.id === 'match3' ? <Puzzle size={20} color="#fff" /> : null}
                </View>
                <View className="flex-1 ml-2">
                  <Text className="block text-base font-black" style={{ color: '#1c1917' }}>
                    {rulesGame.name} · 玩法规则
                  </Text>
                  <Text className="block text-xs mt-1" style={{ color: '#A8A29E' }}>{rulesGame.tagline}</Text>
                </View>
              </View>

              <ScrollView scrollY className="mt-3" style={{ maxHeight: '52vh' }}>
                <View className="mb-3">
                  <Text className="block text-xs font-black mb-2" style={{ color: '#FF4757' }}>怎么玩</Text>
                  {rulesGame.rules.steps.map((step, index) => (
                    <View key={step} className="flex flex-row items-start mb-2">
                      <View
                        className="rounded-full flex items-center justify-center"
                        style={{ width: 18, height: 18, backgroundColor: 'rgba(255,71,87,0.1)', marginTop: 2 }}
                      >
                        <Text className="block text-xs font-black" style={{ color: '#FF4757' }}>{index + 1}</Text>
                      </View>
                      <Text className="block text-xs leading-5 ml-2 flex-1" style={{ color: '#57534e' }}>{step}</Text>
                    </View>
                  ))}
                </View>

                <View className="mb-3">
                  <Text className="block text-xs font-black mb-2" style={{ color: '#F59E0B' }}>能拿什么</Text>
                  {rulesGame.rules.rewards.map((reward) => (
                    <View key={reward} className="flex flex-row items-center mb-2">
                      <Sparkles size={12} color="#F59E0B" />
                      <Text className="block text-xs leading-5 ml-2 flex-1" style={{ color: '#57534e' }}>{reward}</Text>
                    </View>
                  ))}
                </View>

                <View>
                  <Text className="block text-xs font-black mb-2" style={{ color: '#78716c' }}>规则说明</Text>
                  {rulesGame.rules.notes.map((note) => (
                    <Text key={note} className="block text-xs leading-5 mb-1" style={{ color: '#A8A29E' }}>
                      · {note}
                    </Text>
                  ))}
                </View>
              </ScrollView>

              <View className="mt-4">
                <Button
                  className="w-full rounded-full"
                  style={{ background: rulesGame.gradient, color: '#fff' }}
                  onClick={() => {
                    const game = rulesGame
                    setRulesGame(null)
                    if (game && game.status === 'open') openGame(game)
                  }}
                >
                  <Text className="text-sm font-bold text-white">
                    {rulesGame.status === 'open' ? '我知道了，去玩' : '我知道了'}
                  </Text>
                </Button>
              </View>
            </View>
          ) : null}
        </DialogContent>
      </Dialog>

      <AppTabBar current="/pages/tuantuan/index" />
    </View>
  )
}
