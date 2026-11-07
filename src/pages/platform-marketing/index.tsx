import { useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { ChevronRight, Sprout, Gamepad2, Shield, Sparkles, Info } from 'lucide-react-taro'
import { Badge } from '@/components/ui/badge'

interface ActivityModule {
  key: string
  name: string
  desc: string
  tag: string
  url: string
  color: string
  soft: string
}

/** 平台营销活动：统一收敛「我的果园」「消消乐」等模块的系统参数配置入口 */
const MODULES: ActivityModule[] = [
  {
    key: 'orchard',
    name: '我的果园',
    desc: '水滴获取规则、浇水与产出、兑换券配置、果园活动开关',
    tag: '长期活动',
    url: '/pages/orchard-admin/index',
    color: '#16A34A',
    soft: '#ECFDF3',
  },
  {
    key: 'match_game',
    name: '消消乐营销游戏',
    desc: '全局玩法参数（棋盘、步数、每日次数）与商家报名审核',
    tag: '商家活动',
    url: '/pages/platform-marketing/match-game/index',
    color: '#FF4757',
    soft: '#FFF1F2',
  },
  {
    key: 'rescue',
    name: '解救团团',
    desc: '解救团团防守游戏活动开关（开启 / 关闭）',
    tag: '商家活动',
    url: '/pages/platform-marketing/rescue/index',
    color: '#2E90FA',
    soft: '#EAF4FF',
  },
]

export default function PlatformMarketingPage() {
  const [opening, setOpening] = useState('')

  const openModule = (item: ActivityModule) => {
    if (opening) return
    setOpening(item.key)
    Taro.navigateTo({ url: item.url })
      .catch((error) => {
        console.error('[PlatformMarketing] 打开模块配置失败:', error, item.url)
        Taro.showToast({ title: '页面打开失败，请重试', icon: 'none' })
      })
      .finally(() => setOpening(''))
  }

  return (
    <View className="min-h-screen bg-[#F7F4F4]">
      <ScrollView scrollY className="h-full">
        <View className="px-4 pt-4 pb-8">
          {/* 顶部说明 */}
          <View
            className="mb-4 px-4 py-4"
            style={{
              borderRadius: 20,
              background: 'linear-gradient(135deg, #FF4757 0%, #FF7A6B 100%)',
            }}
          >
            <View className="flex flex-row items-center">
              <Sparkles size={16} color="#FFFFFF" />
              <Text className="block text-white font-semibold ml-2" style={{ fontSize: 15 }}>
                平台营销活动配置
              </Text>
            </View>
            <Text className="block text-white mt-2" style={{ fontSize: 12, opacity: 0.92 }}>
              各营销模块的系统级参数（玩法规则、次数、审核）都收在这里，商家只能配置自己门店的部分。
            </Text>
          </View>

          {/* 二级入口 */}
          {MODULES.map((item) => (
            <View
              key={item.key}
              className="bg-white px-4 py-4 mb-3"
              style={{ borderRadius: 20 }}
              onClick={() => openModule(item)}
            >
              <View className="flex flex-row items-center">
                <View
                  className="flex items-center justify-center"
                  style={{ width: 46, height: 46, borderRadius: 14, background: item.soft }}
                >
                  {item.key === 'orchard' ? (
                    <Sprout size={22} color={item.color} />
                  ) : item.key === 'rescue' ? (
                    <Shield size={22} color={item.color} />
                  ) : (
                    <Gamepad2 size={22} color={item.color} />
                  )}
                </View>
                <View className="flex-1 ml-3">
                  <View className="flex flex-row items-center">
                    <Text className="block text-[#2B2B2B] font-semibold" style={{ fontSize: 15 }}>
                      {item.name}
                    </Text>
                    <View className="ml-2">
                      <Badge
                        style={{
                          backgroundColor: item.soft,
                          color: item.color,
                          fontSize: 10,
                          borderRadius: 999,
                          paddingLeft: 8,
                          paddingRight: 8,
                        }}
                      >
                        {item.tag}
                      </Badge>
                    </View>
                  </View>
                  <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                    {item.desc}
                  </Text>
                </View>
                <ChevronRight size={18} color="#C9BFBF" />
              </View>
            </View>
          ))}

          {/* 说明 */}
          <View className="bg-white px-4 py-4" style={{ borderRadius: 20 }}>
            <View className="flex flex-row items-center mb-2">
              <Info size={14} color="#9A8F8F" />
              <Text className="block text-[#6B5B5B] font-semibold ml-2" style={{ fontSize: 13 }}>
                配置说明
              </Text>
            </View>
            <Text className="block text-[#9A8F8F] leading-5" style={{ fontSize: 11 }}>
              1. 系统参数对所有商家生效，修改后新开局的玩家立即使用新参数，进行中的对局不受影响。
            </Text>
            <Text className="block text-[#9A8F8F] leading-5" style={{ fontSize: 11 }}>
              2. 商家报名后会给平台管理者推送站内通知与微信订阅消息，审核通过后该门店才会出现在游戏大厅。
            </Text>
            <Text className="block text-[#9A8F8F] leading-5" style={{ fontSize: 11 }}>
              3. 商家的奖品池与单店每日次数由商家在「商家管理后台 → 消消乐」自行维护。
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  )
}
