import { useState, useEffect } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Network } from '@/network'
import { Wifi, Search, ChevronDown, ChevronRight, Users, Gift, Puzzle } from 'lucide-react-taro'
import { cn } from '@/lib/utils'

interface MarketingModule {
  key: string
  name: string
  tag: string
  description: string
  icon: typeof Wifi
}

const MODULES: MarketingModule[] = [
  {
    key: 'wifi',
    name: '门店WiFi链接模块',
    tag: '门店WiFi',
    description: '配置后消费者在商家页可一键连接店内 WiFi；手机连上店内 WiFi 时点「获取当前」可自动填入名称，密码需手动输入',
    icon: Wifi,
  },
  {
    key: 'community',
    name: '社群营销配置',
    tag: '社群营销',
    description: '在订单详情页展示加群/加店长引导卡片，可配置主标题、副标题、按钮文案与社群二维码',
    icon: Users,
  },
  {
    key: 'team_lottery',
    name: '组队领券营销模块',
    tag: '组队领券',
    description: '消费者下单后可发起组队，邀请好友加入，满员后所有成员（含团长）均可免费领券，团长专享团长奖品',
    icon: Gift,
  },
  {
    key: 'team_coupon',
    name: '组队摇券营销模块',
    tag: '组队摇券',
    description: '团长选择 2/3/5 人组队并转发邀请好友，满员后每人 30 秒摇一摇抢优惠券，现金券下单抵扣、商品券到店核销、折扣券限指定商品',
    icon: Gift,
  },
  {
    key: 'distribution',
    name: '门店带货合伙人',
    tag: '带货合伙人',
    description: '为本门店单独设置两层带货奖励比例与最低提现门槛，仅影响本门店订单与结算；关系按门店独立，最多两层',
    icon: Gift,
  },
]

export default function MerchantMarketingPage() {
  const [merchantId, setMerchantId] = useState('')
  const [from, setFrom] = useState('')
  const [saving, setSaving] = useState(false)
  const [searchKeyword, setSearchKeyword] = useState('')
  const [marketingFeatures, setMarketingFeatures] = useState<Record<string, boolean>>({})

  /** 是否为系统管理员：以当前登录账号的真实角色为准，而非入口来源 */
  const [isSuperAdmin, setIsSuperAdmin] = useState(false)

  /**
   * 模块开关（即"能否使用营销模块及设置其参数"）只由系统管理员统一管理，
   * 门店端无论从哪个入口进入都无权自行打开，因此这里只以账号真实角色为准。
   */
  const canManageModule = isSuperAdmin

  useEffect(() => {
    const instance = Taro.getCurrentInstance()
    const id = instance.router?.params?.merchant_id || ''
    const fromParam = instance.router?.params?.from || ''
    setMerchantId(id)
    setFrom(fromParam)
    loadCurrentRole()
    if (id) {
      loadMarketingFeatures(id)
    }
    Taro.setNavigationBarTitle({
      title: fromParam === 'merchant-admin' ? '商家营销模块管理' : '营销模块管理',
    })
  }, [])

  useDidShow(() => {
    if (merchantId) {
      loadMarketingFeatures(merchantId)
    }
  })

  /** 拉取当前登录账号角色，识别系统管理员（可查看全部商家 = 平台管理员） */
  const loadCurrentRole = async () => {
    const userId = Taro.getStorageSync('user_id')
    if (!userId) return
    try {
      const res = await Network.request({
        url: `/api/users/${userId}/permissions`,
        method: 'GET',
      })
      const permissions = res?.data?.data
      console.log('[MerchantMarketing] permissions', permissions)
      const isAdminRole = !!permissions?.can_view_all_merchants || permissions?.role === 'admin'
      setIsSuperAdmin(isAdminRole)
    } catch (err) {
      console.error('[MerchantMarketing] loadCurrentRole err', err)
    }
  }

  const loadMarketingFeatures = async (id: string) => {
    try {
      const res = await Network.request({
        url: `/api/merchants/${id}/marketing-features`,
        method: 'GET',
      })
      console.log('loadMarketingFeatures res', res)
      const features = res?.data?.data || {}
      setMarketingFeatures(features as Record<string, boolean>)
    } catch (err) {
      console.error('loadMarketingFeatures err', err)
    }
  }

  const filteredModules = MODULES.filter((m) => {
    const keyword = searchKeyword.trim()
    if (!keyword) return true
    return m.name.includes(keyword) || m.tag.includes(keyword)
  })

  const handleCardClick = (moduleKey: string) => {
    const enabled = !!marketingFeatures[moduleKey]
    if (!enabled && !canManageModule) {
      Taro.showToast({
        title: '请联系系统管理员打开该功能后，再进入设置',
        icon: 'none',
        duration: 2500,
      })
      return
    }
    // 门店带货合伙人：使用新的门店维度配置页
    if (moduleKey === 'distribution') {
      Taro.navigateTo({
        url: `/pages/store-partner-config/index?merchant_id=${merchantId}&from=${from}`,
      })
      return
    }
    // 组队摇券：独立配置页（活动参数 + 奖池编辑）
    if (moduleKey === 'team_coupon') {
      if (!merchantId) {
        Taro.showToast({ title: '未获取到商家信息，请从商家后台进入', icon: 'none' })
        return
      }
      Taro.navigateTo({
        url: `/pages/team-coupon-config/index?merchant_id=${merchantId}`,
      })
      return
    }
    Taro.navigateTo({
      url: `/pages/marketing-config/index?module=${moduleKey}&merchant_id=${merchantId}&from=${from}`,
    })
  }

  const handleToggleModule = async (moduleKey: string, checked: boolean) => {
    if (!merchantId || !canManageModule) return
    setSaving(true)
    try {
      const userId = Taro.getStorageSync('user_id')
      const next = { ...marketingFeatures, [moduleKey]: checked }
      await Network.request({
        url: `/api/merchants/${merchantId}/marketing-features`,
        method: 'PUT',
        data: { features: next, admin_user_id: userId },
      })
      setMarketingFeatures(next)
      Taro.showToast({ title: checked ? '已启用' : '已停用', icon: 'success' })
    } catch (err) {
      console.error('toggle module err', err)
      Taro.showToast({ title: '操作失败', icon: 'none' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <View className="min-h-screen bg-gray-50">
      <View className="px-4 pt-5 pb-3">
        <View className="flex items-baseline gap-2 mb-1">
          <Text className="block text-xl font-bold text-gray-900">
            {canManageModule ? '商家营销模块管理' : '营销模块管理'}
          </Text>
        </View>
        <Text className="block text-xs text-gray-400">
          {canManageModule
            ? '开启模块后，门店方可进入配置营销参数'
            : '模块开关由系统管理员统一管理，开启后方可进入配置营销参数'}
        </Text>
      </View>

      <View className="px-4 pb-3">
        <View className="flex items-center gap-2">
          <View className="flex items-center gap-1 bg-white rounded-lg px-3 py-2 border border-gray-200">
            <Text className="text-sm text-gray-600">模块状态</Text>
            <ChevronDown size={14} color="#999" />
          </View>
          <View className="flex items-center gap-1 bg-white rounded-lg px-3 py-2 border border-gray-200">
            <Text className="text-sm text-gray-600">搜索</Text>
            <ChevronDown size={14} color="#999" />
          </View>
          <View className="flex-1 flex items-center gap-1 bg-white rounded-lg px-3 py-2 border border-gray-200">
            <Search size={14} color="#999" />
            <Input
              className="flex-1 text-sm border-0 focus-visible:ring-0"
              placeholder="搜索营销模块名称"
              value={searchKeyword}
              onInput={(e) => setSearchKeyword(e.detail.value)}
            />
          </View>
        </View>
      </View>

      <View className="px-4 pb-20 flex flex-col gap-3">
        {/* 平台活动报名：不依赖模块开关，商家可直接进入报名流程 */}
        <View
          className="rounded-2xl p-4 border border-red-100 shadow-sm"
          style={{ background: 'linear-gradient(135deg,#FFF7F3 0%,#FFFFFF 70%)' }}
          onClick={() => {
            if (!merchantId) {
              Taro.showToast({ title: '未获取到商家信息', icon: 'none' })
              return
            }
            Taro.navigateTo({ url: `/pages/merchant-activity/index?merchant_id=${merchantId}` }).catch((error) => {
              console.error('[MerchantMarketing] 打开平台活动报名失败', error)
              Taro.showToast({ title: '页面打开失败，请重试', icon: 'none' })
            })
          }}
        >
          <View className="flex items-center gap-3">
            <View className="w-10 h-10 rounded-full bg-white flex items-center justify-center">
              <Puzzle size={20} color="#FF4757" />
            </View>
            <View style={{ flex: 1 }}>
              <Text className="block text-base font-bold text-gray-900">平台活动报名</Text>
              <Text className="block text-xs text-gray-400 mt-1">
                消消乐等活动，报名通过后门店进入首页游戏大厅，带来免费客流
              </Text>
            </View>
            <ChevronRight size={16} color="#C9BEBE" />
          </View>
          <View className="flex flex-row items-center mt-3">
            <View className="rounded-full px-2 py-1 bg-red-50">
              <Text className="block text-xs text-red-500">先配置门店奖品 → 再提交报名</Text>
            </View>
          </View>
        </View>

        {filteredModules.map((module) => {
          const enabled = !!marketingFeatures[module.key]
          const Icon = module.icon
          return (
            <View
              key={module.key}
              className={cn(
                'bg-white rounded-2xl p-4 border border-gray-100 shadow-sm card-anim',
                !enabled && 'opacity-70'
              )}
              onClick={() => handleCardClick(module.key)}
            >
              <View className="flex items-start justify-between mb-3">
                <View className="flex items-center gap-2">
                  <View
                    className={cn(
                      'w-10 h-10 rounded-full flex items-center justify-center',
                      enabled ? 'bg-red-50' : 'bg-gray-100'
                    )}
                  >
                    <Icon size={20} color={enabled ? '#ef4444' : '#9ca3af'} />
                  </View>
                  <Text
                    className={cn(
                      'block text-base font-bold',
                      enabled ? 'text-gray-900' : 'text-gray-500'
                    )}
                  >
                    {module.name}
                  </Text>
                </View>
                <View
                  onClick={(e) => {
                    e.stopPropagation()
                    if (!canManageModule) {
                      Taro.showToast({
                        title: '模块开关由系统管理员统一管理，请联系管理员',
                        icon: 'none',
                        duration: 2000,
                      })
                    }
                  }}
                >
                  <Switch
                    checked={enabled}
                    disabled={!canManageModule || saving}
                    onCheckedChange={
                      canManageModule ? (checked) => handleToggleModule(module.key, checked) : undefined
                    }
                  />
                </View>
              </View>
              <View className="mb-3">
                <Text
                  className={cn(
                    'inline-block text-xs font-medium px-2 py-1 rounded',
                    enabled ? 'text-red-500 bg-red-50' : 'text-gray-500 bg-gray-100'
                  )}
                >
                  {module.tag}
                </Text>
              </View>
              <Text className="block text-xs text-gray-500 leading-relaxed mb-4">
                {module.description}
              </Text>
              <View className="flex items-center justify-between">
                <Text className="block text-xs text-gray-400">
                  {enabled ? '已启用' : '未启用'}
                </Text>
                <View
                  className={cn(
                    'px-3 py-1 rounded-full',
                    enabled ? 'bg-red-500' : 'bg-gray-200'
                  )}
                >
                  <Text
                    className={cn(
                      'text-xs font-medium',
                      enabled ? 'text-white' : 'text-gray-600'
                    )}
                  >
                    {enabled ? '已启用' : '未启用'}
                  </Text>
                </View>
              </View>
            </View>
          )
        })}
      </View>
    </View>
  )
}
