import { useCallback, useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import Taro, { useDidShow, useRouter, useShareAppMessage } from '@tarojs/taro'
import { ChevronLeft, ChevronRight, Store, Sparkles, Gift, ShieldCheck, Flame } from 'lucide-react-taro'
import { Badge } from '@/components/ui/badge'
import { Network } from '@/network'
import { getNavSafeAreaTop } from '@/lib/utils'
import { ensureLogin } from '@/lib/silent-login'

type EnrollStatus = 'none' | 'pending' | 'approved' | 'rejected'

interface ActivityState {
  merchantId: number
  merchantName: string
  merchantCode: string
  enrollStatus: EnrollStatus
  rejectReason: string
  guaranteedCount: number
  blindboxCount: number
  dailyPlayLimit: number
  prizeCount: number
}

const STATUS_STYLE: Record<EnrollStatus, { text: string; bg: string; color: string }> = {
  none: { text: '待报名', bg: '#FFF1EC', color: '#FF8A3D' },
  pending: { text: '审核中', bg: '#FFF7E6', color: '#D48806' },
  approved: { text: '已上线', bg: '#EAF9F0', color: '#1F9254' },
  rejected: { text: '已驳回', bg: '#FDECEC', color: '#D93F3F' },
}

export default function MerchantActivityPage() {
  const router = useRouter()
  const [merchantId, setMerchantId] = useState(
    String(router.params.merchant_id || router.params.merchantId || ''),
  )
  const [state, setState] = useState<ActivityState | null>(null)
  const [loading, setLoading] = useState(true)

  /** 没有门店参数时（商家账号从任意入口进入），自动回落到账号绑定的门店 */
  const resolveMerchantId = useCallback(async (current: string) => {
    if (current) return current
    try {
      const uid = await ensureLogin()
      const res = await Network.request({ url: `/api/users/${uid}/merchant` })
      const boundId = String(res.data?.data?.id || '')
      if (boundId) setMerchantId(boundId)
      return boundId
    } catch (error) {
      console.error('[MerchantActivity] 获取绑定门店失败:', error)
      return ''
    }
  }, [])

  const load = useCallback(async () => {
    const currentId = await resolveMerchantId(merchantId)
    if (!currentId) {
      setLoading(false)
      return
    }
    try {
      const res = await Network.request({ url: `/api/match-game/merchant/config/${currentId}` })
      console.log('[MerchantActivity] 活动状态响应:', res.data)
      const data = res.data?.data
      if (!data) return
      const enroll = data.enroll || {}
      const pool = data.config || {}
      setState({
        merchantId: Number(data.merchantId) || Number(currentId),
        merchantName: data.merchantName || `门店#${currentId}`,
        merchantCode: data.merchantCode || '',
        enrollStatus: (enroll.enrollStatus || 'none') as EnrollStatus,
        rejectReason: enroll.rejectReason || '',
        guaranteedCount: (pool.guaranteedPrizeIds || []).length,
        blindboxCount: (pool.blindboxPrizeIds || []).length,
        dailyPlayLimit: Number(pool.dailyPlayLimit) || 0,
        prizeCount: Array.isArray(data.prizePool) ? data.prizePool.length : 0,
      })
    } catch (error) {
      console.error('[MerchantActivity] 活动状态加载失败:', error)
    } finally {
      setLoading(false)
    }
  }, [merchantId, resolveMerchantId])

  useDidShow(() => {
    load()
  })

  useShareAppMessage(() => ({
    title: '平台营销活动报名，门店免费上首页推荐位',
    path: '/pages/tuantuan/index',
  }))

  const openMatchGame = () => {
    if (!merchantId) {
      Taro.showToast({ title: '缺少门店信息', icon: 'none' })
      return
    }
    Taro.navigateTo({ url: `/pages/merchant-game/index?merchant_id=${merchantId}&from=merchant-activity` })
  }

  const openPrizeManage = () => {
    Taro.navigateTo({ url: '/pages/prize-manage/index' }).catch((error) => {
      console.error('[MerchantActivity] 打开奖品管理失败', error)
      Taro.showToast({ title: '页面打开失败，请重试', icon: 'none' })
    })
  }

  const status = state?.enrollStatus || 'none'
  const chip = STATUS_STYLE[status]
  const ready = state ? state.guaranteedCount > 0 && state.blindboxCount > 0 && state.dailyPlayLimit > 0 : false

  return (
    <View className="min-h-screen" style={{ background: 'linear-gradient(180deg,#FFF1EC 0%,#FFF8F5 40%,#FFFDFB 100%)' }}>
      <View className="px-4" style={{ paddingTop: getNavSafeAreaTop() }}>
        <View className="flex flex-row items-center" style={{ height: 36 }}>
          <View
            className="flex items-center justify-center"
            style={{ width: 36, height: 36 }}
            onClick={() => Taro.navigateBack()}
          >
            <ChevronLeft size={22} color="#3D2B2B" />
          </View>
          <Text className="block text-[#3D2B2B] font-semibold flex-1 text-center" style={{ fontSize: 16 }}>
            平台活动报名
          </Text>
          <View style={{ width: 36, height: 36 }} />
        </View>
        <Text className="block text-[#9A8F8F] mt-1 text-center" style={{ fontSize: 11 }}>
          报名通过后门店免费获得平台流量
        </Text>
      </View>

      <ScrollView scrollY className="flex-1">
        <View className="px-4 pb-10" style={{ paddingTop: 14 }}>
          {/* 门店信息 */}
          <View
            className="bg-white px-4 py-4 flex flex-row items-center"
            style={{ borderRadius: 20, boxShadow: '0 10px 24px rgba(255,71,87,0.10)' }}
          >
            <View
              className="flex items-center justify-center"
              style={{ width: 44, height: 44, borderRadius: 14, background: 'linear-gradient(135deg,#FF7A6B 0%,#FF4757 100%)' }}
            >
              <Store size={22} color="#FFFFFF" />
            </View>
            <View className="ml-3" style={{ flex: 1 }}>
              <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 15 }}>
                {loading ? '加载中…' : state?.merchantName || '门店信息缺失'}
              </Text>
              <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                {state?.merchantCode ? `编码 ${state.merchantCode} · ` : ''}ID {merchantId || '-'}
              </Text>
            </View>
            <Badge className="border-0" style={{ background: chip.bg, color: chip.color }}>
              {chip.text}
            </Badge>
          </View>

          {/* 活动列表 */}
          <View className="flex flex-row items-center mt-5 mb-3">
            <Text className="block text-[#3D2B2B] font-bold" style={{ fontSize: 17 }}>
              可报名活动
            </Text>
            <Text className="block text-[#B9AEAE] ml-2" style={{ fontSize: 11 }}>
              共 1 个
            </Text>
          </View>

          <View style={{ background: '#FFFFFF', borderRadius: 20, overflow: 'hidden', boxShadow: '0 10px 24px rgba(255,71,87,0.10)' }}>
            <View className="px-4 pt-4 pb-3" onClick={openMatchGame}>
              <View className="flex flex-row items-start">
                <View
                  className="flex items-center justify-center"
                  style={{ width: 46, height: 46, borderRadius: 14, background: 'linear-gradient(135deg,#FFB199 0%,#FF4757 100%)' }}
                >
                  <Sparkles size={24} color="#FFFFFF" />
                </View>
                <View className="ml-3" style={{ flex: 1 }}>
                  <View className="flex flex-row items-center">
                    <Text className="block text-[#3D2B2B] font-bold" style={{ fontSize: 15 }}>
                      限步消消乐
                    </Text>
                    <Badge className="ml-2 border-0" style={{ background: '#FFF1EC', color: '#FF8A3D' }}>
                      5 级难度
                    </Badge>
                  </View>
                  <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                    玩家闯关成功可在门店核销领奖，为门店带来到店客流
                  </Text>
                </View>
                <ChevronRight size={16} color="#C9BEBE" />
              </View>

              <View className="flex flex-row items-center mt-3">
                <View className="flex flex-row items-center" style={{ flex: 1 }}>
                  <Gift size={13} color="#FF8A3D" />
                  <Text className="block text-[#6B5B5B] ml-1" style={{ fontSize: 11 }}>
                    必得 {state?.guaranteedCount ?? 0} / 盲盒 {state?.blindboxCount ?? 0}
                  </Text>
                </View>
                <View className="flex flex-row items-center" style={{ flex: 1 }}>
                  <Flame size={13} color="#FF8A3D" />
                  <Text className="block text-[#6B5B5B] ml-1" style={{ fontSize: 11 }}>
                    每日 {state?.dailyPlayLimit ?? 0} 次/人
                  </Text>
                </View>
              </View>
            </View>

            <View className="px-4 pb-4" onClick={openMatchGame}>
              <View
                className="flex items-center justify-center"
                style={{
                  paddingTop: 11,
                  paddingBottom: 11,
                  borderRadius: 14,
                  background: status === 'approved' ? '#FFF1EC' : 'linear-gradient(135deg,#FF7A6B 0%,#FF4757 100%)',
                }}
              >
                <Text
                  className="block font-semibold"
                  style={{ fontSize: 13, color: status === 'approved' ? '#FF4757' : '#FFFFFF' }}
                >
                  {status === 'approved' ? '查看活动配置' : status === 'pending' ? '查看报名进度' : '去配置并报名'}
                </Text>
              </View>
            </View>
          </View>

          {status === 'rejected' ? (
            <View className="bg-white px-4 py-3 mt-3" style={{ borderRadius: 16 }}>
              <Text className="block text-[#D93F3F] font-semibold" style={{ fontSize: 12 }}>
                审核未通过
              </Text>
              <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                {state?.rejectReason || '请完善奖池配置后重新提交报名'}
              </Text>
            </View>
          ) : null}

          {!ready && !loading && status !== 'pending' ? (
            <View className="flex flex-row items-start mt-3 px-3 py-3" style={{ background: '#FFF7E6', borderRadius: 16 }}>
              <ShieldCheck size={15} color="#D48806" />
              <Text className="block text-[#B07A00] ml-2" style={{ fontSize: 11, flex: 1 }}>
                需先配置必得奖池、盲盒奖池和单店每日可玩次数，才可以提交报名
              </Text>
            </View>
          ) : null}

          {/* 门店奖品：奖池来源 */}
          <View className="bg-white px-4 py-4 mt-3" style={{ borderRadius: 20 }}>
            <View className="flex flex-row items-center justify-between">
              <View className="flex flex-row items-center">
                <Gift size={15} color="#FF4757" />
                <Text className="block text-[#3D2B2B] font-bold ml-2" style={{ fontSize: 14 }}>
                  门店奖品
                </Text>
              </View>
              <Text className="block text-[#9A8F8F]" style={{ fontSize: 11 }}>
                可用 {state?.prizeCount ?? 0} 个
              </Text>
            </View>
            <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
              消消乐的必得奖池与盲盒奖池，只能从门店已上架的奖品中选择，先配置奖品再报名
            </Text>
            <View
              className="flex flex-row items-center justify-center mt-3"
              style={{ paddingTop: 9, paddingBottom: 9, borderRadius: 12, background: '#FFF1EC' }}
              onClick={openPrizeManage}
            >
              <Text className="block text-[#FF4757] font-semibold" style={{ fontSize: 12 }}>
                {state?.prizeCount ? '去管理门店奖品' : '还没有奖品，去添加'}
              </Text>
              <ChevronRight size={13} color="#FF4757" />
            </View>
          </View>

          {/* 报名流程 */}
          <View className="bg-white px-4 py-4 mt-3" style={{ borderRadius: 20 }}>
            <Text className="block text-[#3D2B2B] font-bold" style={{ fontSize: 14 }}>
              报名流程
            </Text>
            {[
              {
                key: 'cfg',
                icon: <Gift size={14} color="#FF4757" />,
                title: '配置奖池与次数',
                desc: '从门店已上架奖品中挑选必得池、盲盒池',
              },
              {
                key: 'audit',
                icon: <ShieldCheck size={14} color="#FF4757" />,
                title: '提交平台审核',
                desc: '平台审核通过后门店自动出现在游戏大厅',
              },
              {
                key: 'scan',
                icon: <Store size={14} color="#FF4757" />,
                title: '到店核销领奖',
                desc: '玩家通关领奖，到门店出示核销码',
              },
            ].map((step, index) => (
              <View key={step.key} className="flex flex-row items-start mt-3">
                <View
                  className="flex items-center justify-center"
                  style={{ width: 26, height: 26, borderRadius: 13, background: '#FFF1EC' }}
                >
                  {step.icon}
                </View>
                <View className="ml-2" style={{ flex: 1 }}>
                  <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 12 }}>
                    {index + 1}. {step.title}
                  </Text>
                  <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                    {step.desc}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
    </View>
  )
}
