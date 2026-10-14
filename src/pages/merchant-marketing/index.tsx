import { useState, useEffect } from 'react'
import Taro, { useDidShow } from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Network } from '@/network'
import { Wifi, Search, ChevronDown, Users, Gift } from 'lucide-react-taro'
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
    name: '组队抽奖营销模块',
    tag: '组队抽奖',
    description: '消费者下单后可发起组队，邀请好友加入，满员后所有成员（含团长）均可免费抽奖，团长必中团长奖品',
    icon: Gift,
  },
  {
    key: 'distribution',
    name: '门店分销参数',
    tag: '门店分销',
    description: '为本门店单独设置分销开关、佣金池和分配比例，仅影响本门店订单与结算',
    icon: Gift,
  },
]

export default function MerchantMarketingPage() {
  const [merchantId, setMerchantId] = useState('')
  const [from, setFrom] = useState('')
  const [saving, setSaving] = useState(false)
  const [searchKeyword, setSearchKeyword] = useState('')
  const [marketingFeatures, setMarketingFeatures] = useState<Record<string, boolean>>({})

  const isSystemAdmin = from === 'merchant-admin'
  const isMerchant = !isSystemAdmin

  useEffect(() => {
    const instance = Taro.getCurrentInstance()
    const id = instance.router?.params?.merchant_id || ''
    const fromParam = instance.router?.params?.from || ''
    setMerchantId(id)
    setFrom(fromParam)
    if (id) {
      loadMarketingFeatures(id)
    }
    Taro.setNavigationBarTitle({
      title: fromParam === 'merchant-admin' || fromParam === 'admin' ? '系统营销模块授权' : '我的门店营销模块',
    })
  }, [])

  useDidShow(() => {
    if (merchantId) {
      loadMarketingFeatures(merchantId)
    }
  })

  const loadMarketingFeatures = async (id: string) => {
    try {
      const res = await Network.request({
        url: `/api/merchants/${id}/marketing-features`,
        method: 'GET',
      })
      console.log('loadMarketingFeatures res', res)
      const features = { ...(res?.data?.data || {}) } as Record<string, boolean>
      if (features.distribution_authorized === true) {
        const configRes = await Network.request({
          url: `/api/distribution/config?merchant_id=${id}`,
          method: 'GET',
        })
        features.distribution = configRes?.data?.data?.enabled === true
      } else {
        features.distribution = false
      }
      setMarketingFeatures(features)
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
    if (moduleKey === 'distribution' && marketingFeatures.distribution_authorized !== true && isMerchant) {
      Taro.showToast({ title: '该门店还没有分销权限', icon: 'none', duration: 2500 })
      return
    }
    if (!enabled && isMerchant && moduleKey !== 'distribution') {
      Taro.showToast({
        title: '请先开启这个模块再进入设置',
        icon: 'none',
        duration: 2500,
      })
      return
    }
    Taro.navigateTo({
      url: `/pages/marketing-config/index?module=${moduleKey}&merchant_id=${merchantId}&from=${from}`,
    })
  }

  const handleToggleModule = async (moduleKey: string, checked: boolean) => {
    if (!merchantId) return
    if (moduleKey === 'distribution') {
      if (isSystemAdmin) {
        setSaving(true)
        try {
          await Network.request({
            url: `/api/merchants/${merchantId}/distribution-authorization`,
            method: 'PUT',
            data: { authorized: checked },
          })
          setMarketingFeatures((prev) => ({
            ...prev,
            distribution_authorized: checked,
            distribution: checked ? prev.distribution : false,
          }))
          Taro.showToast({ title: checked ? '已授权分销模块' : '已收回分销授权', icon: 'success' })
        } catch (err) {
          console.error('update distribution authorization err', err)
          Taro.showToast({ title: '分销权限更新失败', icon: 'none' })
        } finally {
          setSaving(false)
        }
        return
      }
      if (marketingFeatures.distribution_authorized !== true) {
        Taro.showToast({ title: '该门店还没有分销权限', icon: 'none' })
        return
      }
      setSaving(true)
      try {
        const current = await Network.request({
          url: `/api/distribution/config?merchant_id=${merchantId}`,
          method: 'GET',
        })
        const config = current?.data?.data || {}
        await Network.request({
          url: `/api/distribution/config?merchant_id=${merchantId}`,
          method: 'PUT',
          data: { ...config, enabled: checked },
        })
        setMarketingFeatures((prev) => ({ ...prev, distribution: checked }))
        Taro.showToast({ title: checked ? '本店分销已开启' : '本店分销已关闭', icon: 'success' })
      } catch (err) {
        console.error('toggle distribution err', err)
        Taro.showToast({ title: '分销开关更新失败', icon: 'none' })
      } finally {
        setSaving(false)
      }
      return
    }
    if (!isSystemAdmin) return
    setSaving(true)
    try {
      const next = { ...marketingFeatures, [moduleKey]: checked }
      await Network.request({
        url: `/api/merchants/${merchantId}/marketing-features`,
        method: 'PUT',
        data: { features: next },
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
            {isSystemAdmin ? '系统营销模块授权' : '我的门店营销模块'}
          </Text>
        </View>
        <Text className="block text-xs text-gray-400">开启模块后，方可进入配置营销参数</Text>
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
        {filteredModules.map((module) => {
          const enabled = !!marketingFeatures[module.key]
          const Icon = module.icon
          return (
            <View
              key={module.key}
              className={cn(
                'bg-white rounded-2xl p-4 border border-gray-100 shadow-sm',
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
                    if (!isSystemAdmin) {
                      Taro.showToast({
                        title: module.key === 'distribution' ? '分销权限由系统分配，商家可自主开启本店分销' : '模块权限由系统管理员分配',
                        icon: 'none',
                        duration: 2000,
                      })
                    }
                  }}
                >
                  <Switch
                    checked={enabled}
                    disabled={saving || (module.key !== 'distribution' && !isSystemAdmin) || (module.key === 'distribution' && isMerchant && marketingFeatures.distribution_authorized !== true)}
                    onCheckedChange={(checked) => handleToggleModule(module.key, checked)}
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
                  {module.key === 'distribution' && marketingFeatures.distribution_authorized !== true
                    ? '待系统授权'
                    : enabled
                      ? '已启用'
                      : '未启用'}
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
                    {module.key === 'distribution' && marketingFeatures.distribution_authorized !== true
                      ? '未授权'
                      : enabled
                        ? '已启用'
                        : '未启用'}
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
