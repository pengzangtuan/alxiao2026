import { useCallback, useEffect, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { Shield, Info } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'

/** 平台营销：解救团团活动开关（复用全局 match_game_config.rescueEnabled 字段） */
export default function PlatformRescuePage() {
  const [operatorId, setOperatorId] = useState('')
  const [rescueEnabled, setRescueEnabled] = useState(true)
  const [saving, setSaving] = useState(false)

  const loadConfig = useCallback(async (operator: string) => {
    if (!operator) return
    try {
      const res = await Network.request({
        url: `/api/match-game/admin/config?operator_id=${encodeURIComponent(operator)}`,
      })
      console.log('[PlatformRescue] 全局配置:', res.data)
      const data = res.data?.data
      if (data) setRescueEnabled(data.rescueEnabled !== false)
    } catch (error) {
      console.error('[PlatformRescue] 加载配置失败:', error)
    }
  }, [])

  useEffect(() => {
    ensureLogin()
      .then((uid) => {
        const operator = uid || ''
        setOperatorId(operator)
        loadConfig(operator)
      })
      .catch((error) => console.error('[PlatformRescue] 获取登录态失败:', error))
  }, [loadConfig])

  const saveConfig = async () => {
    if (saving || !operatorId) return
    setSaving(true)
    try {
      const res = await Network.request({
        url: '/api/match-game/admin/config',
        method: 'PUT',
        data: { operator_id: operatorId, rescueEnabled },
      })
      console.log('[PlatformRescue] 保存配置:', res.data)
      if (res.data?.code === 200) {
        Taro.showToast({ title: '已保存', icon: 'success' })
        if (res.data?.data) setRescueEnabled(res.data.data.rescueEnabled !== false)
      } else {
        Taro.showToast({ title: res.data?.msg || '保存失败', icon: 'none' })
      }
    } catch (error) {
      console.error('[PlatformRescue] 保存失败:', error)
      Taro.showToast({ title: '保存失败', icon: 'none' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <View className="min-h-screen bg-[#F7F4F4]">
      <View className="px-4 pt-4 pb-8">
        <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
          <View className="flex flex-row items-center mb-3">
            <Shield size={15} color="#2E90FA" />
            <Text className="block text-[#2B2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
              解救团团活动开关
            </Text>
            <View className="ml-auto">
              <Switch
                checked={rescueEnabled}
                onCheckedChange={(checked) => setRescueEnabled(checked)}
              />
            </View>
          </View>
          <Text className="block text-[#9A8F8F] mb-4" style={{ fontSize: 11 }}>
            {rescueEnabled
              ? '活动已开启，玩家可在游戏大厅进入并开局'
              : '活动已关闭，开局接口返回「解救团团活动暂未开启」'}
          </Text>
          <Button
            className="w-full"
            style={{ borderRadius: 999, background: saving ? '#E9E2E2' : '#2E90FA' }}
            disabled={saving}
            onClick={saveConfig}
          >
            <Text className="block text-white" style={{ fontSize: 13 }}>
              {saving ? '保存中…' : '保存开关'}
            </Text>
          </Button>
        </View>

        <View className="bg-white px-4 py-4" style={{ borderRadius: 20 }}>
          <View className="flex flex-row items-center mb-2">
            <Info size={13} color="#9A8F8F" />
            <Text className="block text-[#6B5B5B] font-semibold ml-2" style={{ fontSize: 12 }}>
              提醒说明
            </Text>
          </View>
          <Text className="block text-[#9A8F8F] leading-5" style={{ fontSize: 11 }}>
            1. 开关关闭后，玩家在大厅点击「解救团团」会被拦截，后端开局接口也会拒绝创建对局。
          </Text>
          <Text className="block text-[#9A8F8F] leading-5" style={{ fontSize: 11 }}>
            2. 开关只影响新开局，进行中的对局不受影响。
          </Text>
        </View>
      </View>
    </View>
  )
}
