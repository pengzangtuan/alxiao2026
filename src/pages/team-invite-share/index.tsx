import { useRef, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro, { useShareAppMessage, useLoad } from '@tarojs/taro'
import { Button } from '@/components/ui/button'
import { Share2, Users, Copy, Check } from 'lucide-react-taro'
import { copyText } from '@/lib/clipboard'
import { Network } from '@/network'
import {
  TEAM_SHARE_COPIES,
  TEAM_SHARE_COVERS,
  getShareCopy,
  getShareCover,
  nextShareIndex,
  type TeamShareVariant,
} from '@/lib/team-share'
import './index.css'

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
  // 分享文案 / 封面池：优先后端下发，失败用本地兜底，保证卡片不是页面截图
  const sharePoolRef = useRef<{ variants: TeamShareVariant[]; covers: string[] }>({
    variants: [],
    covers: [],
  })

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
    const mid = String(params.merchant_id || params.merchantId || '')
    if (mid) {
      Network.request({ url: `/api/team-lottery/merchants/${mid}/status`, method: 'GET' })
        .then((res) => {
          const data = res?.data?.data
          if (!data) return
          const variants = Array.isArray(data.share_variants) ? data.share_variants : []
          const covers = Array.isArray(data.share_covers) ? data.share_covers.filter(Boolean) : []
          sharePoolRef.current = {
            variants,
            covers: covers.length > 0 ? covers : data.share_image_url ? [data.share_image_url] : [],
          }
          console.log('[TeamInviteShare] share pool', sharePoolRef.current)
        })
        .catch((error) => console.warn('[TeamInviteShare] load share pool failed', error))
    }
  })

  useShareAppMessage(() => {
    const qs = [`merchant_id=${merchantId}`]
    if (packageId) qs.push(`package_id=${packageId}`)
    if (inviteCode) qs.push(`invite_code=${inviteCode}`)
    const path = `/pages/team-lottery/index?${qs.join('&')}`
    const pool = sharePoolRef.current
    const index = nextShareIndex(pool.variants.length || TEAM_SHARE_COPIES.length)
    const copy = getShareCopy(index, pool.variants)
    const imageUrl = getShareCover(index, pool.covers.length > 0 ? pool.covers : TEAM_SHARE_COVERS)
    console.log('[TeamInviteShare] onShareAppMessage', { path, title: copy.title, imageUrl })
    return {
      title: copy.title,
      path,
      imageUrl,
    }
  })

  const handleCopy = async () => {
    if (!inviteCode) {
      Taro.showToast({ title: '邀请码还没拿到，返回重试下～', icon: 'none' })
      return
    }
    const ok = await copyText(inviteCode)
    if (ok) {
      setCopied(true)
      Taro.showToast({ title: '邀请码复制好啦，快去发给朋友', icon: 'none' })
    } else {
      Taro.showToast({ title: '复制失败，请手动长按复制', icon: 'none' })
    }
  }

  return (
    <View className="page-canvas min-h-screen pb-10">
      <View className="brand-head px-5 pt-6 pb-10">
        <Text className="brand-title block">喊人来开盒</Text>
        <Text className="brand-subtitle block mt-2">人齐就发券，奖励组队成员均可领券</Text>
      </View>

      {/* 邀请主视觉 */}
      <View className="brand-body px-4 -mt-6">
        <View className="pop-card p-5">
          <View className="flex flex-row items-center gap-2">
            <Users size={22} color="#FF4757" />
            <Text className="block text-base font-extrabold text-[#2d1b1f]">还差 1 人就能开盒</Text>
          </View>
          <Text className="block text-sm text-[#8a6a70] leading-6 mt-3">
            点右上角「···」选「发送给朋友」，把队伍甩给小伙伴。{'\n'}
            他一点开就能进队，人满自动发券，组队成员均可领券。
          </Text>

          {inviteCode ? (
            <View className="pop-card-soft mt-4 px-4 py-4">
              <Text className="block text-xs font-bold text-[#a8898f]">队伍邀请码</Text>
              <Text className="block text-3xl font-black text-[#FF4757] tracking-widest mt-2">
                {inviteCode}
              </Text>
              <Text className="block text-xs text-[#a8898f] mt-2">转发时带着它，好友才能顺利进队</Text>
            </View>
          ) : (
            <View className="pop-card-soft mt-4 px-4 py-4">
              <Text className="block text-sm font-bold text-[#e5484d]">邀请码没拿到，返回队伍页重试下～</Text>
            </View>
          )}

          <View className="flex flex-row items-center gap-2 mt-4">
            <View className="w-2 h-2 rounded-full bg-[#FBBF24]" />
            <Text className="block text-xs font-bold text-[#8a6a70]">满员即发券 · 奖励直接返现到支付账户</Text>
          </View>
        </View>
      </View>

      {/* 主操作 */}
      <View className="px-4 mt-5">
        <Button openType="share" className="pop-btn w-full h-14 border-0">
          <View className="flex flex-row items-center justify-center gap-2">
            <Share2 size={20} color="#ffffff" />
            <Text className="block text-white text-base font-black">马上喊人来</Text>
          </View>
        </Button>
      </View>

      <View className="px-4 mt-3">
        <Button onClick={handleCopy} className="w-full bg-white h-14 rounded-full border-0 shadow-sm">
          <View className="flex flex-row items-center justify-center gap-2">
            {copied ? (
              <Check size={20} color="#22C55E" />
            ) : (
              <Copy size={20} color="#FF4757" />
            )}
            <Text className="block text-base font-black text-[#FF4757]">
              {copied ? '邀请码已复制' : '复制邀请码'}
            </Text>
          </View>
        </Button>
      </View>

      <View className="px-4 mt-3">
        <Button
          onClick={() => Taro.navigateBack()}
          className="w-full bg-transparent h-12 rounded-full border-0"
        >
          <Text className="block text-sm font-bold text-[#8a6a70]">返回我的队伍</Text>
        </Button>
      </View>
    </View>
  )
}
