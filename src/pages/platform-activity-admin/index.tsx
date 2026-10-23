import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { Gamepad2, Ticket, Trophy, ChevronRight } from 'lucide-react-taro'
import { Card, CardContent } from '@/components/ui/card'
import { getLoginUser } from '@/lib/match-game'

const ENTRIES = [
  {
    key: 'match-game',
    title: '消消乐活动管理',
    desc: '开关、难度、门店审核与数据',
    icon: Gamepad2,
    url: '/pages/match-game-admin/index',
    adminOnly: true,
  },
  {
    key: 'task-lottery',
    title: '任务抽奖活动',
    desc: '组队抽奖配置与抽奖记录',
    icon: Trophy,
    url: '/pages/lottery-records/index',
    adminOnly: false,
  },
  {
    key: 'coupons',
    title: '兑换券管理',
    desc: '果园兑换券与优惠券发放情况',
    icon: Ticket,
    url: '/pages/orchard-coupons/index',
    adminOnly: false,
  },
]

export default function PlatformActivityAdminPage() {
  const user = getLoginUser()
  const isAdmin = user?.role === 'admin'

  return (
    <View className="min-h-screen bg-background px-4 pb-8 pt-4">
      <Text className="block text-base font-semibold text-foreground">平台活动运营</Text>
      <Text className="mt-1 block text-xs text-muted-foreground">
        {isAdmin ? '统一管理各营销玩法的开关与内容' : '部分功能仅平台管理员可操作'}
      </Text>

      <View className="mt-4 flex flex-col gap-3">
        {ENTRIES.map((item) => (
          <Card
            key={item.key}
            className="rounded-2xl border-none shadow-sm"
            onClick={() => {
              if (item.adminOnly && !isAdmin) {
                Taro.showToast({ title: '仅平台管理员可操作', icon: 'none' })
                return
              }
              Taro.navigateTo({ url: item.url })
            }}
          >
            <CardContent className="flex items-center gap-3 p-4">
              <View className="flex h-11 w-11 items-center justify-center rounded-xl bg-secondary">
                <item.icon size={20} color="#FF4757" />
              </View>
              <View className="flex-1">
                <Text className="block text-sm font-semibold text-foreground">{item.title}</Text>
                <Text className="mt-1 block text-xs text-muted-foreground">{item.desc}</Text>
              </View>
              <ChevronRight size={16} color="#9CA3AF" />
            </CardContent>
          </Card>
        ))}
      </View>
    </View>
  )
}
