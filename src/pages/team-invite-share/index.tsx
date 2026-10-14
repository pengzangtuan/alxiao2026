import { useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro, { useShareAppMessage, useLoad } from '@tarojs/taro'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Share2, Users } from 'lucide-react-taro'

/**
 * 组队邀请转发页
 * 「我的队伍」页点击「邀请好友组队」后跳转到本页，由本页完成转发，
 * 避免在组队页内跳转到自身导致一直停留、分享不出去的问题。
 * 分享链接必带 invite_code，好友打开后进入组队页的「加入队伍」预览。
 */
export default function TeamInviteShare() {
  const [inviteCode, setInviteCode] = useState('')
  const [merchantId, setMerchantId] = useState('')
  const [packageId, setPackageId] = useState('')
  const [copied, setCopied] = useState(false)

  useLoad((options) => {
    let enterQuery: Record<string, any> = {}
    try {
      const enter = (Taro as any).getEnterOptionsSync?.()
      enterQuery = enter?.query || {}
    } catch (e) {
      enterQuery = {}
    }
    const params = { ...enterQuery, ...(options || {}) } as Record<string, any>
    setInviteCode(String(params.invite_code || params.inviteCode || '').toUpperCase())
    setMerchantId(String(params.merchant_id || params.merchantId || ''))
    setPackageId(String(params.package_id || params.packageId || ''))
  })

  useShareAppMessage(() => {
    const qs = [`merchant_id=${merchantId}`]
    if (packageId) qs.push(`package_id=${packageId}`)
    if (inviteCode) qs.push(`invite_code=${inviteCode}`)
    const path = `/pages/team-lottery/index?${qs.join('&')}`
    console.log('[TeamInviteShare] onShareAppMessage build path =', path)
    return {
      title: '快来组队抽盲盒，满员即开奖！',
      path,
    }
  })

  const handleCopy = () => {
    if (!inviteCode) {
      Taro.showToast({ title: '邀请码获取失败，请返回重试', icon: 'none' })
      return
    }
    Taro.setClipboardData({
      data: inviteCode,
      success: () => {
        setCopied(true)
        Taro.showToast({ title: '邀请码已复制，请发给好友', icon: 'none' })
      },
    })
  }

  return (
    <View className="min-h-screen bg-[#FFF7EF] px-4 py-6">
      <Card className="clay-card border-0 mb-4">
        <CardContent className="p-5">
          <View className="flex items-center gap-3 mb-3">
            <Users size={22} color="#c8410e" />
            <Text className="block text-base font-extrabold text-[#5b2a0c]">邀请好友组队</Text>
          </View>
          <Text className="block text-sm text-[#7a4a22] mb-4 leading-6">
            点击右上角「···」选择「发送给朋友」，即可把队伍邀请发给好友。
            好友打开后即可加入你的队伍，满员自动开奖。
          </Text>
          {inviteCode ? (
            <View className="bg-white rounded-2xl px-4 py-3 mb-4">
              <Text className="block text-xs text-[#a16a44] mb-1">队伍邀请码</Text>
              <Text className="block text-lg font-extrabold text-[#c8410e] tracking-widest">{inviteCode}</Text>
            </View>
          ) : (
            <Text className="block text-sm text-red-500 mb-4">邀请码获取失败，请返回队伍页重试</Text>
          )}
          <View className="bg-orange-50 rounded-full py-3 px-4">
            <Text className="block text-sm font-semibold text-orange-700 text-center">
              分享时请保留邀请码，好友才能成功加入队伍
            </Text>
          </View>
        </CardContent>
      </Card>

      <View className="mt-4">
        <Button
          openType="share"
          className="w-full bg-[#FF6B1A] text-white rounded-full h-12 text-base font-extrabold border-0"
        >
          <View className="flex flex-row items-center justify-center gap-2">
            <Share2 size={18} color="#ffffff" />
            <Text className="block text-white font-bold">立即分享给好友</Text>
          </View>
        </Button>
      </View>

      <View className="mt-3">
        <Button
          onClick={handleCopy}
          className="w-full bg-white text-[#c8410e] rounded-full h-12 text-base font-extrabold border-0"
        >
          <Text className="block text-[#c8410e] font-bold">{copied ? '邀请码已复制' : '复制邀请码'}</Text>
        </Button>
      </View>

      <View className="mt-3">
        <Button
          onClick={() => Taro.navigateBack()}
          className="w-full bg-transparent text-[#7a4a22] rounded-full h-12 text-sm font-bold border-0"
        >
          <Text className="block text-[#7a4a22] font-bold">返回我的队伍</Text>
        </Button>
      </View>
    </View>
  )
}
