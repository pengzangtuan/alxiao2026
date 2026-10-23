import { useCallback, useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import Taro, { useDidShow, useShareAppMessage } from '@tarojs/taro'
import { Sprout, Puzzle, Sparkles, ChevronRight, Trophy, Coins, Info, Gift, Ticket, CircleDot } from 'lucide-react-taro'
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
  softColor: string
  mainColor: string
  url?: string
  rules: GameRules
}

/** 大厅里的游戏配置：新增营销玩法时只改这里即可（hero 取第一项，其余进列表） */
const GAMES: GameItem[] = [
  {
    id: 'orchard',
    name: '我的果园',
    tagline: '浇水养树，成熟兑换满减券',
    reward: '满减券 · 水滴',
    status: 'open',
    gradient: 'linear-gradient(135deg,#FF9A8B 0%,#FF4757 100%)',
    softColor: '#FFEEF0',
    mainColor: '#FF4757',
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
    id: 'match3',
    name: '消消乐',
    tagline: '限步消除团子，通关领指定奖品或抽奖机会',
    reward: '指定奖品 · 抽奖机会',
    status: 'soon',
    gradient: 'linear-gradient(135deg,#FFD36E 0%,#FF9F1C 100%)',
    softColor: '#FFF6E4',
    mainColor: '#F08A00',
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

const getStatusBarHeight = () => {
  try {
    const info = Taro.getWindowInfo?.()
    return Number(info?.statusBarHeight || 0)
  } catch (error) {
    console.error('[GameHall] get window info failed:', error)
    return 0
  }
}

export default function GameHallPage() {
  const [freeMealCount, setFreeMealCount] = useState(0)
  const [winCount, setWinCount] = useState(0)
  const [points, setPoints] = useState(0)
  const [rulesGame, setRulesGame] = useState<GameItem | null>(null)
  const [userId, setUserId] = useState('')

  const statusBarHeight = getStatusBarHeight()
  const heroGame = GAMES[0]
  const restGames = GAMES.slice(1)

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
    // 未登录：静默登录，游客也能先逛大厅
    ensureLogin()
      .then((newUid) => {
        setUserId(newUid)
        loadData(newUid)
      })
      .catch((error) => console.error('[GameHall] silent login failed:', error))
  })

  useShareAppMessage(() => ({
    title: '团团游戏大厅上线啦，玩小游戏赢霸王餐',
    path: '/pages/tuantuan/index'
  }))

  const openGame = (game: GameItem, fromRules = false) => {
    if (game.status === 'soon') {
      if (!fromRules) setRulesGame(game)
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

  return (
    <View className="min-h-screen pb-32" style={{ backgroundColor: '#FFF6F7' }}>
      {/* ================= 沉浸式头部 ================= */}
      <View
        className="relative overflow-hidden px-5"
        style={{
          paddingTop: statusBarHeight + 14,
          paddingBottom: 56,
          background: 'linear-gradient(158deg,#FF7A8A 0%,#FF4757 58%,#FF6B5B 100%)',
          borderBottomLeftRadius: 34,
          borderBottomRightRadius: 34
        }}
      >
        <View
          className="absolute rounded-full"
          style={{ width: 190, height: 190, top: -70, right: -60, backgroundColor: 'rgba(255,255,255,0.14)' }}
        />
        <View
          className="absolute rounded-full"
          style={{ width: 84, height: 84, top: 96, right: 26, backgroundColor: 'rgba(255,255,255,0.12)' }}
        />
        <View
          className="absolute rounded-full"
          style={{ width: 140, height: 140, bottom: -70, left: -46, backgroundColor: 'rgba(255,255,255,0.1)' }}
        />

        <View className="relative">
          <View className="flex flex-row items-center">
            <View
              className="flex flex-row items-center rounded-full px-3 py-1"
              style={{ backgroundColor: 'rgba(255,255,255,0.24)' }}
            >
              <Sparkles size={12} color="#fff" />
              <Text className="block text-xs font-bold ml-1" style={{ color: '#fff' }}>
                团团游戏中心
              </Text>
            </View>
          </View>

          <View className="flex flex-row items-end justify-between mt-3">
            <View className="flex-1">
              <Text
                className="block text-3xl font-black"
                style={{ color: '#fff', letterSpacing: 1, textShadow: '0 3px 10px rgba(180,26,48,0.28)' }}
              >
                玩游戏 赢霸王餐
              </Text>
              <Text className="block text-sm mt-2" style={{ color: 'rgba(255,255,255,0.9)' }}>
                每局都有奖，越玩越上瘾
              </Text>
            </View>
            <View
              className="rounded-full flex items-center justify-center mb-1"
              style={{ width: 44, height: 44, backgroundColor: 'rgba(255,255,255,0.24)' }}
              onClick={() => Taro.navigateTo({ url: '/pages/lottery-records/index' })}
            >
              <Trophy size={21} color="#fff" />
            </View>
          </View>

          {/* 战绩条 */}
          <View
            className="flex flex-row items-center rounded-3xl mt-5"
            style={{ backgroundColor: 'rgba(255,255,255,0.2)', paddingTop: 14, paddingBottom: 14 }}
          >
            {[
              { icon: <Gift size={15} color="#fff" />, value: freeMealCount, label: '中霸王餐' },
              { icon: <Ticket size={15} color="#fff" />, value: winCount, label: '累计中奖' },
              { icon: <Coins size={15} color="#fff" />, value: points, label: '我的积分' }
            ].map((item, index) => (
              <View
                key={item.label}
                className="flex flex-1 flex-col items-center"
                style={{ borderRight: index < 2 ? '1px solid rgba(255,255,255,0.22)' : 'none' }}
              >
                <View className="flex flex-row items-center">
                  {item.icon}
                  <Text className="block text-xl font-black ml-1" style={{ color: '#fff' }}>
                    {item.value}
                  </Text>
                </View>
                <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.86)' }}>
                  {item.label}
                </Text>
              </View>
            ))}
          </View>
        </View>
      </View>

      {/* ================= 今日主推（唯一进行中的游戏） ================= */}
      <View className="px-4" style={{ marginTop: -36 }}>
        <View
          className="bg-white rounded-3xl p-4 gh-pop"
          style={{ boxShadow: '0 18px 34px -22px rgba(255,71,87,0.55)' }}
        >
          <View className="flex flex-row items-start">
            <View
              className="rounded-2xl flex items-center justify-center gh-float"
              style={{ width: 62, height: 62, background: heroGame.gradient }}
            >
              <Sprout size={30} color="#fff" />
            </View>
            <View className="flex-1 ml-3">
              <View className="flex flex-row items-center">
                <Text className="block text-lg font-black" style={{ color: '#2B1B1E' }}>
                  {heroGame.name}
                </Text>
                <View
                  className="rounded-full px-2 ml-2"
                  style={{ backgroundColor: heroGame.softColor, paddingTop: 2, paddingBottom: 2 }}
                >
                  <Text className="block text-xs font-bold" style={{ color: heroGame.mainColor }}>
                    进行中
                  </Text>
                </View>
              </View>
              <Text className="block text-xs mt-1" style={{ color: '#8C7B7E' }}>
                {heroGame.tagline}
              </Text>
              <View
                className="flex flex-row items-center rounded-full px-2 mt-2 self-start"
                style={{ backgroundColor: heroGame.softColor, paddingTop: 3, paddingBottom: 3 }}
              >
                <Gift size={11} color={heroGame.mainColor} />
                <Text className="block text-xs ml-1 font-bold" style={{ color: heroGame.mainColor }}>
                  {heroGame.reward}
                </Text>
              </View>
            </View>
            <View
              className="rounded-full px-2 py-1"
              style={{ backgroundColor: '#F6F2F3' }}
              onClick={() => setRulesGame(heroGame)}
            >
              <View className="flex flex-row items-center">
                <Info size={11} color="#8C7B7E" />
                <Text className="block text-xs ml-1" style={{ color: '#8C7B7E' }}>
                  规则
                </Text>
              </View>
            </View>
          </View>

          <View className="flex flex-row items-center justify-between mt-3">
            <View
              className="rounded-full px-2"
              style={{ backgroundColor: '#FFF3D6', paddingTop: 3, paddingBottom: 3 }}
            >
              <Text className="block text-xs font-bold" style={{ color: '#B77400' }}>
                每天可领免费水滴
              </Text>
            </View>
            <View
              className="relative overflow-hidden rounded-full flex flex-row items-center justify-center"
              style={{ width: 132, height: 40, background: heroGame.gradient }}
              onClick={() => openGame(heroGame, true)}
            >
              <View
                className="absolute gh-shine"
                style={{ width: 28, height: 60, backgroundColor: 'rgba(255,255,255,0.35)' }}
              />
              <Text className="block text-sm font-black" style={{ color: '#fff' }}>
                去浇水
              </Text>
              <ChevronRight size={15} color="#fff" />
            </View>
          </View>
        </View>
      </View>

      {/* ================= 更多小游戏 ================= */}
      <View className="px-4 mt-6">
        <View className="flex flex-row items-center justify-between">
          <View className="flex flex-row items-center">
            <View
              className="rounded-xl flex items-center justify-center"
              style={{ width: 26, height: 26, backgroundColor: '#FFE9EC' }}
            >
              <Puzzle size={14} color="#FF4757" />
            </View>
            <Text className="block text-base font-black ml-2" style={{ color: '#2B1B1E' }}>
              更多小游戏
            </Text>
          </View>
          <Text className="block text-xs" style={{ color: '#A39699' }}>
            共 {GAMES.length} 款
          </Text>
        </View>

        {restGames.map((game) => (
          <View
            key={game.id}
            className="bg-white rounded-3xl p-4 mt-3"
            style={{ boxShadow: '0 12px 26px -20px rgba(43,27,30,0.5)' }}
            onClick={() => openGame(game)}
          >
            <View className="flex flex-row items-start">
              <View
                className="rounded-2xl flex items-center justify-center"
                style={{ width: 54, height: 54, background: game.gradient }}
              >
                <Puzzle size={26} color="#fff" />
              </View>
              <View className="flex-1 ml-3">
                <View className="flex flex-row items-center">
                  <Text className="block text-base font-black" style={{ color: '#2B1B1E' }}>
                    {game.name}
                  </Text>
                  <View
                    className="rounded-full px-2 ml-2"
                    style={{ backgroundColor: game.softColor, paddingTop: 2, paddingBottom: 2 }}
                  >
                    <Text className="block text-xs font-bold" style={{ color: game.mainColor }}>
                      即将上线
                    </Text>
                  </View>
                </View>
                <Text className="block text-xs mt-1 leading-5" style={{ color: '#8C7B7E' }}>
                  {game.tagline}
                </Text>
                <View
                  className="flex flex-row items-center rounded-full px-2 mt-2 self-start"
                  style={{ backgroundColor: game.softColor, paddingTop: 3, paddingBottom: 3 }}
                >
                  <Gift size={11} color={game.mainColor} />
                  <Text className="block text-xs ml-1 font-bold" style={{ color: game.mainColor }}>
                    {game.reward}
                  </Text>
                </View>
              </View>
              <View
                className="rounded-full px-2 py-1"
                style={{ backgroundColor: '#F6F2F3' }}
                onClick={(event) => {
                  event.stopPropagation()
                  setRulesGame(game)
                }}
              >
                <View className="flex flex-row items-center">
                  <Info size={11} color="#8C7B7E" />
                  <Text className="block text-xs ml-1" style={{ color: '#8C7B7E' }}>
                    规则
                  </Text>
                </View>
              </View>
            </View>

            <View
              className="rounded-full flex flex-row items-center justify-center mt-3"
              style={{ height: 38, backgroundColor: '#F6F2F3' }}
            >
              <Text className="block text-sm font-bold" style={{ color: '#A39699' }}>
                查看玩法
              </Text>
              <ChevronRight size={15} color="#A39699" />
            </View>
          </View>
        ))}

        {/* 后续玩法占位 */}
        <View className="flex flex-row mt-3">
          {[
            { name: '幸运转盘', icon: <CircleDot size={18} color="#FF4757" /> },
            { name: '集卡抽奖', icon: <Ticket size={18} color="#FF4757" /> }
          ].map((item, index) => (
            <View
              key={item.name}
              className="flex-1 rounded-3xl flex flex-row items-center justify-center"
              style={{ backgroundColor: '#FFEFF1', height: 62, marginRight: index === 0 ? 12 : 0 }}
            >
              {item.icon}
              <Text className="block text-sm font-bold ml-2" style={{ color: '#FF8A96' }}>
                {item.name}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* ================= 玩法预告 ================= */}
      <View className="px-4 mt-4">
        <View
          className="rounded-3xl p-4"
          style={{ backgroundColor: '#FFFFFF', boxShadow: '0 12px 26px -22px rgba(43,27,30,0.4)' }}
        >
          <View className="flex flex-row items-center">
            <View
              className="rounded-xl flex items-center justify-center"
              style={{ width: 28, height: 28, backgroundColor: '#FFE9EC' }}
            >
              <Sparkles size={15} color="#FF4757" />
            </View>
            <Text className="block text-sm font-black ml-2" style={{ color: '#2B1B1E' }}>
              更多玩法正在路上
            </Text>
          </View>
          <Text className="block text-xs mt-2 leading-5" style={{ color: '#A39699' }}>
            转盘、拼团、集卡等营销玩法会陆续加入游戏大厅，玩得越多攒得越多，霸王餐中奖机会也越大。
          </Text>
        </View>
      </View>

      {/* ================= 玩法规则弹层 ================= */}
      <Dialog open={!!rulesGame} onOpenChange={(open: boolean) => !open && setRulesGame(null)}>
        <DialogContent className="p-0 overflow-hidden" style={{ width: '88%', borderRadius: 26 }}>
          {rulesGame ? (
            <View>
              <View
                className="px-4 pt-4 pb-3"
                style={{ background: rulesGame.gradient }}
              >
                <View className="flex flex-row items-center">
                  <View
                    className="rounded-xl flex items-center justify-center"
                    style={{ width: 36, height: 36, backgroundColor: 'rgba(255,255,255,0.25)' }}
                  >
                    {rulesGame.id === 'match3' ? <Puzzle size={19} color="#fff" /> : <Sprout size={19} color="#fff" />}
                  </View>
                  <View className="flex-1 ml-2">
                    <Text className="block text-base font-black" style={{ color: '#fff' }}>
                      {rulesGame.name} · 玩法规则
                    </Text>
                    <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.9)' }}>
                      {rulesGame.status === 'open' ? '进行中，随时可以玩' : '即将上线，先睹为快'}
                    </Text>
                  </View>
                </View>
              </View>

              <ScrollView scrollY className="px-4" style={{ maxHeight: '50vh' }}>
                <View className="pt-3 pb-2">
                  <Text className="block text-sm font-black" style={{ color: '#2B1B1E' }}>
                    怎么玩
                  </Text>
                  {rulesGame.rules.steps.map((step, index) => (
                    <View key={step} className="flex flex-row items-start mt-2">
                      <View
                        className="rounded-full flex items-center justify-center"
                        style={{ width: 18, height: 18, backgroundColor: '#FFE9EC', marginTop: 2 }}
                      >
                        <Text className="block text-xs font-black" style={{ color: '#FF4757' }}>
                          {index + 1}
                        </Text>
                      </View>
                      <Text className="block flex-1 text-xs ml-2 leading-5" style={{ color: '#6C5B5E' }}>
                        {step}
                      </Text>
                    </View>
                  ))}
                </View>

                <View className="pt-2 pb-2">
                  <Text className="block text-sm font-black" style={{ color: '#2B1B1E' }}>
                    能拿什么
                  </Text>
                  {rulesGame.rules.rewards.map((reward) => (
                    <View key={reward} className="flex flex-row items-center mt-2">
                      <Gift size={12} color="#FF4757" />
                      <Text className="block flex-1 text-xs ml-2 leading-5" style={{ color: '#6C5B5E' }}>
                        {reward}
                      </Text>
                    </View>
                  ))}
                </View>

                <View className="pt-2 pb-3">
                  <Text className="block text-sm font-black" style={{ color: '#2B1B1E' }}>
                    规则说明
                  </Text>
                  {rulesGame.rules.notes.map((note) => (
                    <View key={note} className="flex flex-row items-start mt-2">
                      <View className="rounded-full mt-2" style={{ width: 4, height: 4, backgroundColor: '#FFB3BC' }} />
                      <Text className="block flex-1 text-xs ml-2 leading-5" style={{ color: '#8C7B7E' }}>
                        {note}
                      </Text>
                    </View>
                  ))}
                </View>
              </ScrollView>

              <View className="px-4 pb-4 pt-1">
                <Button
                  className="w-full rounded-full"
                  style={{ height: 44, background: rulesGame.gradient }}
                  onClick={() => setRulesGame(null)}
                >
                  <Text className="block text-sm font-black" style={{ color: '#fff' }}>
                    知道啦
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
