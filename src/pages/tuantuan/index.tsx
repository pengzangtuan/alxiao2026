import { useCallback, useState } from 'react'
import { View, Text, ScrollView, Image } from '@tarojs/components'
import Taro, { useDidShow, useShareAppMessage } from '@tarojs/taro'
import { Sprout, Puzzle, Sparkles, ChevronRight, Trophy, Flame, Crown, Medal, Info, Gift, Ticket, CircleDot, Shield } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import AppTabBar from '@/components/app-tab-bar'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'

type GameStatus = 'open' | 'soon' | 'closed'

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

/** 战绩排行榜数据结构 */
interface LeaderboardEntry {
  rank: number
  user_id: string
  nick_name: string
  avatar_url: string | null
  clear_count: number
}

interface LeaderboardData {
  scope: 'all'
  list: LeaderboardEntry[]
  me: {
    rank: number | null
    clear_count: number
    nick_name: string
    avatar_url: string | null
    on_list: boolean
  } | null
  total_players: number
  total_clears: number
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
    tagline: '限步消除团子，5 关闯关通关赢门店奖品',
    reward: '盲盒领奖 · 第 5 关必得奖',
    status: 'open',
    gradient: 'linear-gradient(135deg,#FFD36E 0%,#FF9F1C 100%)',
    softColor: '#FFF6E4',
    mainColor: '#F08A00',
    url: '/pages/match-game/lobby/index',
    rules: {
      steps: [
        '选一家门店开始闯关，每轮从第 1 关打起，共 5 关越来越难',
        '在限定步数内交换相邻团子，三个同色连成一线即消除，连锁有加成',
        '过关直接进入下一关、不额外消耗次数；任一关失败则本轮结束，下次从第 1 关重来',
        '第 1-4 关通关得盲盒领奖机会，第 5 关通关直领必得奖品，到店出示券码核销'
      ],
      rewards: ['第 1-4 关通关获得盲盒领奖机会', '第 5 关通关可直接领取必得奖品'],
      notes: [
        '每人每天可玩次数由平台统一设置，单店次数由商家配置',
        '奖品到店出示券码核销，优惠券直接进入券包',
        '商家可在「消消乐活动配置」里报名并设置自己的奖品池'
      ]
    }
  },
  {
    id: 'rescue',
    name: '解救团团',
    tagline: '开走小车补弹，炮台自动开火击退巨龙',
    reward: '通关积分 · 领奖机会',
    status: 'open',
    gradient: 'linear-gradient(135deg,#4CA8FF 0%,#2E90FA 100%)',
    softColor: '#EAF4FF',
    mainColor: '#2E90FA',
    url: '/pages/rescue-game/index/index',
    rules: {
      steps: [
        '进入关卡后炮台自动开火，击退一步步逼近的巨龙',
        '点击带箭头的小车开走补弹，同色优先补满对应炮台',
        '龙血打空即胜利；巨龙爬到团团面前则失败',
        '共 5 关越来越难，通关可领积分与领奖机会'
      ],
      rewards: ['通关积分 +50', '领奖机会 +1'],
      notes: [
        '无步数限制，看谁守得最久',
        '看广告可解锁全炮台火力',
        '失败可随时重试，不消耗额外次数'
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
  const [rulesGame, setRulesGame] = useState<GameItem | null>(null)
  const [board, setBoard] = useState<LeaderboardData | null>(null)
  const [boardOpen, setBoardOpen] = useState(false)
  const [userId, setUserId] = useState('')
  const [rescueEnabled, setRescueEnabled] = useState(true)

  const statusBarHeight = getStatusBarHeight()
  const heroGame = GAMES[0]
  /** 解救团团被后台关闭时整个卡片隐藏，开启才显示 */
  const visibleGames = rescueEnabled ? GAMES : GAMES.filter((game) => game.id !== 'rescue')
  const restGames = visibleGames.slice(1)

  const loadData = useCallback(async (uid: string) => {
    if (!uid) return
    try {
      const boardRes = await Network.request({ url: `/api/lottery/leaderboard?user_id=${uid}&limit=20` })
      console.log('[GameHall] leaderboard:', boardRes.data)
      const boardData = (boardRes.data as any)?.data as LeaderboardData | undefined
      if (boardData) setBoard(boardData)
    } catch (error) {
      console.error('[GameHall] load data failed:', error)
    }
    // 解救团团开关状态（复用消消乐公开规则接口返回的全局配置）
    try {
      const rulesRes = await Network.request({ url: '/api/match-game/rules' })
      const config = (rulesRes.data as any)?.data?.config
      if (config) setRescueEnabled(config.rescueEnabled !== false)
    } catch (error) {
      console.error('[GameHall] load rescue config failed:', error)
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
    title: '团团游戏大厅上线啦，玩小游戏赢免单福利',
    path: '/pages/tuantuan/index'
  }))

  const effectiveStatus = (game: GameItem): GameStatus => {
    if (game.id === 'rescue') return rescueEnabled ? 'open' : 'closed'
    return game.status
  }

  const openGame = (game: GameItem, fromRules = false) => {
    const status = effectiveStatus(game)
    if (status === 'soon') {
      if (!fromRules) setRulesGame(game)
      Taro.showToast({ title: '正在开发中，先看看玩法', icon: 'none' })
      return
    }
    if (status === 'closed') {
      Taro.showToast({ title: '解救团团活动暂未开启', icon: 'none' })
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
                玩游戏 赢免单福利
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

          {/* 战绩排行榜 */}
          <View
            className="rounded-3xl mt-5 gh-pop"
            style={{ backgroundColor: 'rgba(255,255,255,0.18)', padding: 14 }}
          >
            <View className="flex flex-row items-center justify-between">
              <View className="flex flex-row items-center">
                <Flame size={14} color="#FFE08A" />
                <Text className="block text-xs font-black ml-1" style={{ color: '#fff' }}>
                  战绩排行榜
                </Text>
                <Text className="block text-xs ml-2" style={{ color: 'rgba(255,255,255,0.72)' }}>
                  累计通关
                </Text>
              </View>
              <View className="flex flex-row items-center" onClick={() => setBoardOpen(true)}>
                <Text className="block text-xs" style={{ color: 'rgba(255,255,255,0.92)' }}>
                  查看全部
                </Text>
                <ChevronRight size={12} color="rgba(255,255,255,0.92)" />
              </View>
            </View>

            {(board?.list?.length || 0) === 0 ? (
              <View className="flex flex-col items-center" style={{ paddingTop: 14, paddingBottom: 6 }}>
                <Medal size={22} color="rgba(255,255,255,0.85)" />
                <Text className="block text-xs mt-2" style={{ color: 'rgba(255,255,255,0.9)' }}>
                  还没有人上榜，第一名的位置给你留着
                </Text>
              </View>
            ) : (
              <View className="flex flex-row items-end justify-around" style={{ marginTop: 12 }}>
                {(board?.list || []).slice(0, 3).map((item) => {
                  const isFirst = item.rank === 1
                  const size = isFirst ? 56 : 46
                  return (
                    <View key={item.user_id} className="flex flex-col items-center" style={{ width: '31%' }}>
                      <View className="relative">
                        {isFirst ? (
                          <View
                            className="absolute rounded-full flex items-center justify-center"
                            style={{ width: 20, height: 20, top: -12, left: '50%', marginLeft: -10, backgroundColor: '#FFE08A' }}
                          >
                            <Crown size={12} color="#B4651A" />
                          </View>
                        ) : null}
                        {item.avatar_url ? (
                          <Image
                            src={item.avatar_url}
                            mode="aspectFill"
                            className="rounded-full"
                            style={{ width: size, height: size, border: `2px solid rgba(255,255,255,${isFirst ? 0.95 : 0.6})` }}
                          />
                        ) : (
                          <View
                            className="rounded-full flex items-center justify-center"
                            style={{
                              width: size,
                              height: size,
                              backgroundColor: 'rgba(255,255,255,0.28)',
                              border: `2px solid rgba(255,255,255,${isFirst ? 0.95 : 0.6})`
                            }}
                          >
                            <Text className="block text-sm font-black" style={{ color: '#fff' }}>
                              {(item.nick_name || '团友').slice(0, 1)}
                            </Text>
                          </View>
                        )}
                        <View
                          className="absolute rounded-full flex items-center justify-center"
                          style={{
                            width: 16,
                            height: 16,
                            bottom: -2,
                            right: -2,
                            backgroundColor: isFirst ? '#FFE08A' : 'rgba(255,255,255,0.85)'
                          }}
                        >
                          <Text className="block font-black" style={{ fontSize: 9, color: isFirst ? '#B4651A' : '#FF4757' }}>
                            {item.rank}
                          </Text>
                        </View>
                      </View>
                      <Text
                        className="block text-xs mt-2 font-bold"
                        style={{ color: '#fff', maxWidth: 76 }}
                      >
                        {item.nick_name}
                      </Text>
                      <Text className="block text-xs" style={{ color: '#FFE08A' }}>
                        通关 {item.clear_count} 次
                      </Text>
                    </View>
                  )
                })}
              </View>
            )}

            <View
              className="flex flex-row items-center justify-between rounded-full"
              style={{ backgroundColor: 'rgba(255,255,255,0.2)', paddingLeft: 12, paddingRight: 12, paddingTop: 8, paddingBottom: 8, marginTop: 12 }}
            >
              <View className="flex flex-row items-center">
                <Text className="block text-xs" style={{ color: 'rgba(255,255,255,0.78)' }}>
                  我的战绩
                </Text>
                <Text className="block text-xs font-black ml-2" style={{ color: '#fff' }}>
                  {board?.me?.clear_count
                    ? `第 ${board?.me?.rank || '-'} 名 · 通关 ${board.me.clear_count} 次`
                    : '还没上榜，玩一局试试'}
                </Text>
              </View>
              <Text className="block text-xs" style={{ color: 'rgba(255,255,255,0.72)' }}>
                共 {board?.total_players || 0} 人
              </Text>
            </View>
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
            共 {visibleGames.length} 款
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
                {game.id === 'rescue' ? <Shield size={26} color="#fff" /> : <Puzzle size={26} color="#fff" />}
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
                      {effectiveStatus(game) === 'open'
                        ? '进行中'
                        : effectiveStatus(game) === 'closed'
                          ? '已关闭'
                          : '即将上线'}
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
              style={{
                height: 38,
                background:
                  effectiveStatus(game) === 'open'
                    ? 'linear-gradient(135deg,#FF9A6B 0%,#FF4757 100%)'
                    : '#F6F2F3',
              }}
            >
              <Text
                className="block text-sm font-bold"
                style={{ color: effectiveStatus(game) === 'open' ? '#FFFFFF' : '#A39699' }}
              >
                {effectiveStatus(game) === 'open'
                  ? '立即去玩'
                  : effectiveStatus(game) === 'closed'
                    ? '暂未开启'
                    : '查看玩法'}
              </Text>
              <ChevronRight size={15} color={effectiveStatus(game) === 'open' ? '#FFFFFF' : '#A39699'} />
            </View>
          </View>
        ))}

        {/* 后续玩法占位 */}
        <View className="flex flex-row mt-3">
          {[
            { name: '幸运转盘', icon: <CircleDot size={18} color="#FF4757" /> },
            { name: '集卡领奖', icon: <Ticket size={18} color="#FF4757" /> }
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
            转盘、拼团、集卡等营销玩法会陆续加入游戏大厅，玩得越多攒得越多，免单福利领奖机会也越大。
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
                    {rulesGame.id === 'match3' ? <Puzzle size={19} color="#fff" /> : rulesGame.id === 'rescue' ? <Shield size={19} color="#fff" /> : <Sprout size={19} color="#fff" />}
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

      {/* ================= 完整战绩排行榜 ================= */}
      <Dialog open={boardOpen} onOpenChange={setBoardOpen}>
        <DialogContent className="p-0 overflow-hidden" style={{ width: '88%', maxWidth: 380, borderRadius: 26 }}>
          <View style={{ background: 'linear-gradient(135deg,#FF7A8A 0%,#FF4757 100%)', paddingLeft: 18, paddingRight: 18, paddingTop: 18, paddingBottom: 16 }}>
            <View className="flex flex-row items-center">
              <Trophy size={18} color="#fff" />
              <Text className="block text-base font-black ml-2" style={{ color: '#fff' }}>
                战绩排行榜
              </Text>
            </View>
            <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.86)' }}>
              按累计通关次数排名 · 共 {board?.total_players || 0} 位团友
            </Text>
          </View>

          <ScrollView scrollY style={{ maxHeight: '46vh' }}>
            <View className="px-4 pt-3">
              {(board?.list || []).length === 0 ? (
                <View className="flex flex-col items-center" style={{ paddingTop: 26, paddingBottom: 26 }}>
                  <Medal size={26} color="#FFB3BC" />
                  <Text className="block text-sm mt-2" style={{ color: '#8C7B7E' }}>
                    榜单还空着，快去当第一名
                  </Text>
                </View>
              ) : (
                (board?.list || []).map((item) => {
                  const isMe = item.user_id === userId
                  const medalColor = item.rank === 1 ? '#FFB01F' : item.rank === 2 ? '#B9C2CC' : item.rank === 3 ? '#E0965F' : '#EFE7E9'
                  const rankTextColor = item.rank <= 3 ? '#fff' : '#8C7B7E'
                  return (
                    <View
                      key={item.user_id}
                      className="flex flex-row items-center rounded-2xl"
                      style={{
                        paddingTop: 8,
                        paddingBottom: 8,
                        paddingLeft: 8,
                        paddingRight: 8,
                        marginBottom: 6,
                        backgroundColor: isMe ? '#FFF0F2' : 'transparent'
                      }}
                    >
                      <View
                        className="rounded-full flex items-center justify-center"
                        style={{ width: 22, height: 22, backgroundColor: medalColor }}
                      >
                        <Text className="block text-xs font-black" style={{ color: rankTextColor }}>
                          {item.rank}
                        </Text>
                      </View>

                      {item.avatar_url ? (
                        <Image
                          src={item.avatar_url}
                          mode="aspectFill"
                          className="rounded-full ml-3"
                          style={{ width: 34, height: 34 }}
                        />
                      ) : (
                        <View
                          className="rounded-full flex items-center justify-center ml-3"
                          style={{ width: 34, height: 34, backgroundColor: '#FFE3E6' }}
                        >
                          <Text className="block text-xs font-black" style={{ color: '#FF4757' }}>
                            {(item.nick_name || '团友').slice(0, 1)}
                          </Text>
                        </View>
                      )}

                      <View className="flex-1 ml-3">
                        <Text className="block text-sm font-bold" style={{ color: '#2B1B1E' }}>
                          {item.nick_name}
                          {isMe ? '（我）' : ''}
                        </Text>
                      </View>

                      <Text className="block text-xs font-black" style={{ color: '#FF4757' }}>
                        通关 {item.clear_count} 次
                      </Text>
                    </View>
                  )
                })
              )}
            </View>
          </ScrollView>

          <View className="px-4 pt-1 pb-4" style={{ borderTop: '1px solid #F6EFF0' }}>
            <View className="flex flex-row items-center justify-between rounded-2xl mt-3" style={{ backgroundColor: '#FFF4F5', paddingLeft: 12, paddingRight: 12, paddingTop: 10, paddingBottom: 10 }}>
              <Text className="block text-xs" style={{ color: '#8C7B7E' }}>
                我的战绩
              </Text>
              <Text className="block text-xs font-black" style={{ color: '#FF4757' }}>
                {board?.me?.clear_count ? `第 ${board?.me?.rank || '-'} 名 · 通关 ${board.me.clear_count} 次` : '暂未上榜'}
              </Text>
            </View>

            <Button
              className="w-full rounded-full mt-3"
              style={{ height: 44, background: 'linear-gradient(135deg,#FF7A8A 0%,#FF4757 100%)' }}
              onClick={() => {
                setBoardOpen(false)
                Taro.navigateTo({ url: '/pages/lottery-records/index' })
              }}
            >
              <Text className="block text-sm font-black" style={{ color: '#fff' }}>
                去看看我的领券记录
              </Text>
            </Button>
          </View>
        </DialogContent>
      </Dialog>

      <AppTabBar current="/pages/tuantuan/index" />
    </View>
  )
}
