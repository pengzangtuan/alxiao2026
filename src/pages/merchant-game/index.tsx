import { useCallback, useEffect, useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { ChevronLeft, Save, Store, Gift } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'
import { getNavSafeAreaTop } from '@/lib/utils'

interface PrizeOption {
  id: string
  name: string
  prize_type: string
  stock: number
  product_name?: string | null
  discount_rate?: number | string | null
  is_active?: boolean
}

interface MerchantConfig {
  merchantId: number
  merchantName: string
  merchantCode: string
  enrollStatus: 'none' | 'pending' | 'approved' | 'rejected'
  rejectReason: string
  enabled: boolean
  guaranteedPrizeIds: string[]
  blindboxPrizeIds: string[]
  dailyPlayLimit: number
}


const STATUS_TEXT: Record<string, string> = {
  none: '未报名',
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
}

export default function MerchantGamePage() {
  const [userId, setUserId] = useState('')
  const [merchantId, setMerchantId] = useState('')
  const [config, setConfig] = useState<MerchantConfig | null>(null)
  const [prizes, setPrizes] = useState<PrizeOption[]>([])
  const [guaranteedIds, setGuaranteedIds] = useState<string[]>([])
  const [blindboxIds, setBlindboxIds] = useState<string[]>([])
  const [dailyPlayLimit, setDailyPlayLimit] = useState('2')
  const [submitting, setSubmitting] = useState(false)
  const [saving, setSaving] = useState(false)

  const loadConfig = useCallback(async (id: string) => {
    try {
      const res = await Network.request({ url: `/api/match-game/merchant/config/${id}` })
      console.log('[MerchantGame] 配置响应:', res.data)
      const data = res.data?.data
      if (!data) return
      const pool = data.config || {}
      const enroll = data.enroll || {}
      const normalized: MerchantConfig = {
        merchantId: Number(data.merchantId) || Number(id),
        merchantName: data.merchantName || `门店#${data.merchantId}`,
        merchantCode: data.merchantCode || '',
        enrollStatus: enroll.enrollStatus || 'none',
        rejectReason: enroll.rejectReason || '',
        enabled: enroll.enabled !== false,
        guaranteedPrizeIds: pool.guaranteedPrizeIds || [],
        blindboxPrizeIds: pool.blindboxPrizeIds || [],
        dailyPlayLimit: pool.dailyPlayLimit ?? 0,
      }
      setConfig(normalized)
      setGuaranteedIds(normalized.guaranteedPrizeIds)
      setBlindboxIds(normalized.blindboxPrizeIds)
      setDailyPlayLimit(String(normalized.dailyPlayLimit || 2))
    } catch (error) {
      console.error('[MerchantGame] 配置加载失败:', error)
    }
  }, [])

  const loadPrizes = useCallback(async (id: string) => {
    try {
      const res = await Network.request({ url: `/api/prizes?merchant_id=${id}` })
      const raw = res.data?.data ?? res.data
      const list = Array.isArray(raw) ? raw : raw?.list || []
      setPrizes(list)
    } catch (error) {
      console.error('[MerchantGame] 奖品加载失败:', error)
    }
  }, [])

  useEffect(() => {
    const fromRoute = Taro.getCurrentInstance().router?.params?.merchant_id || ''
    const stored = Taro.getStorageSync('matchGameMerchantId')
    const id = String(fromRoute || stored || '')
    if (!id) {
      Taro.showToast({ title: '请从商家管理后台进入', icon: 'none' })
      return
    }
    // 门店 ID 与当前商家自动绑定，避免手输错绑
    Taro.setStorageSync('matchGameMerchantId', id)
    setMerchantId(id)
    loadConfig(id)
    loadPrizes(id)
    ensureLogin()
      .then(uid => {
        const operator = uid || ''
        setUserId(operator)
        Taro.setStorageSync('matchGameOperatorId', operator)
      })
      .catch(error => console.error('[MerchantGame] 获取当前账号失败:', error))
  }, [loadConfig, loadPrizes])

  const togglePool = (mode: 'guaranteed' | 'blindbox', id: string) => {
    if (mode === 'guaranteed') {
      setGuaranteedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
    } else {
      setBlindboxIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
    }
  }

  /** 报名/保存的前置校验：必得奖池、盲盒奖池、单店每日可玩次数都要配好 */
  const missingTip = () => {
    if (!guaranteedIds.length) return '请先勾选必得奖品池（至少 1 个）'
    if (!blindboxIds.length) return '请先勾选盲盒奖池（至少 1 个）'
    if (!(Number(dailyPlayLimit) >= 1)) return '请先设置单店每日可玩次数'
    return ''
  }
  const readyToEnroll = !missingTip()

  const saveConfig = async (silent = false) => {
    if (saving) return false
    const tip = missingTip()
    if (tip) {
      Taro.showToast({ title: tip, icon: 'none' })
      return false
    }
    setSaving(true)
    try {
      const res = await Network.request({
        url: `/api/match-game/merchant/config/${merchantId}`,
        method: 'PUT',
        data: {
          guaranteed_prize_ids: guaranteedIds,
          blindbox_prize_ids: blindboxIds,
          daily_play_limit: Number(dailyPlayLimit) || 1,
          operatorId: userId,
        },
      })
      console.log('[MerchantGame] 保存响应:', res.data)
      if (res.data?.code === 200) {
        if (!silent) Taro.showToast({ title: '已保存', icon: 'success' })
        loadConfig(merchantId)
        return true
      }
      if (!silent) Taro.showToast({ title: res.data?.message || '保存失败', icon: 'none' })
      return false
    } catch (error) {
      console.error('[MerchantGame] 保存失败:', error)
      if (!silent) Taro.showToast({ title: '保存失败', icon: 'none' })
      return false
    } finally {
      setSaving(false)
    }
  }

  const enroll = async () => {
    const tip = missingTip()
    if (tip) {
      Taro.showToast({ title: tip, icon: 'none' })
      return
    }
    if (submitting) return
    setSubmitting(true)
    try {
      // 先把奖池与次数落库，再提交报名（后端会二次校验，缺项直接驳回）
      await saveConfig(true)
      const res = await Network.request({
        url: '/api/match-game/merchant/enroll',
        method: 'POST',
        data: {
          merchantId: Number(merchantId),
          contact: '门店负责人',
          note: '提交消消乐活动报名',
          operatorId: userId,
          guaranteed_prize_ids: guaranteedIds,
          blindbox_prize_ids: blindboxIds,
          daily_play_limit: Number(dailyPlayLimit),
        },
      })
      console.log('[MerchantGame] 报名响应:', res.data)
      const warning = res.data?.data?.warning
      if (res.data?.code === 200) {
        if (warning) {
          Taro.showModal({ title: '奖池提醒', content: String(warning), showCancel: false })
        } else {
          Taro.showToast({ title: '已提交，等待平台审核', icon: 'none' })
        }
      } else {
        Taro.showToast({ title: res.data?.message || '提交失败', icon: 'none' })
      }
      loadConfig(merchantId)
    } catch (error: any) {
      console.error('[MerchantGame] 报名失败:', error)
      const message = error?.data?.message || error?.errMsg || '报名失败，请重试'
      Taro.showToast({ title: message, icon: 'none' })
    } finally {
      setSubmitting(false)
    }
  }

  const withdraw = async () => {
    try {
      await Network.request({
        url: '/api/match-game/merchant/enroll/withdraw',
        method: 'POST',
        data: { merchantId: Number(merchantId), operatorId: userId },
      })
      Taro.showToast({ title: '已撤回报名', icon: 'none' })
      loadConfig(merchantId)
    } catch (error) {
      console.error('[MerchantGame] 撤回失败:', error)
    }
  }

  const renderPrizeChip = (mode: 'guaranteed' | 'blindbox', prize: PrizeOption) => {
    const active = (mode === 'guaranteed' ? guaranteedIds : blindboxIds).includes(prize.id)
    // 消消乐券包只支持折扣券（discount_rate 0~10），定额券发出去是 0 折废券，禁止选入奖池
    const rate = Number(prize.discount_rate) || 0
    const couponUsable = prize.prize_type !== 'coupon' || (rate > 0 && rate < 10)
    const activePrize = prize.is_active !== false
    return (
      <View
        key={`${mode}-${prize.id}`}
        className="flex flex-row items-center mr-2 mb-2 px-3 py-2"
        style={{
          borderRadius: 999,
          background: !couponUsable || !activePrize ? '#F2EFEF' : active ? '#FFF1F2' : '#F7F4F4',
          border: active ? '1px solid #FF4757' : '1px solid transparent',
          opacity: couponUsable && activePrize ? 1 : 0.6,
        }}
        onClick={() => {
          if (!activePrize) {
            Taro.showToast({ title: '该奖品已停用，玩家抽不到，请先去奖品管理启用', icon: 'none' })
            return
          }
          if (!couponUsable) {
            Taro.showToast({ title: '定额券不能用于消消乐奖池，请改成折扣券奖品', icon: 'none' })
            return
          }
          togglePool(mode, prize.id)
        }}
      >
        <Text
          className="block"
          style={{
            fontSize: 12,
            color: !couponUsable || !activePrize ? '#9A8F8F' : active ? '#FF4757' : '#6B5B5B',
          }}
        >
          {prize.product_name || prize.name}
        </Text>
        <Text
          className="block ml-1"
          style={{
            fontSize: 10,
            color: !couponUsable || !activePrize ? '#B9AEAE' : active ? '#FF8A3D' : '#B9AEAE',
          }}
        >
          {!activePrize ? '已停用' : couponUsable ? `存${Number(prize.stock) || 0}` : '定额券不支持'}
        </Text>
      </View>
    )
  }

  return (
    <View className="min-h-screen bg-[#FFF7F5]">
      <View className="px-4 pb-3 bg-white" style={{ paddingTop: getNavSafeAreaTop() }}>
        <View className="flex flex-row items-center" style={{ height: 36 }}>
          <View className="flex items-center justify-center" style={{ width: 36, height: 36 }} onClick={() => Taro.navigateBack()}>
            <ChevronLeft size={22} color="#3D2B2B" />
          </View>
          <Text className="block text-[#3D2B2B] font-semibold flex-1 text-center" style={{ fontSize: 16 }}>
            消消乐活动配置
          </Text>
          <View style={{ width: 36 }} />
        </View>
      </View>

      <ScrollView scrollY className="flex-1">
        <View className="px-4 py-4 pb-10">
          <>
              <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
                <View className="flex flex-row items-center mb-2">
                  <Store size={14} color="#FF4757" />
                  <Text className="block text-[#3D2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
                    当前门店
                  </Text>
                </View>
                <View className="flex flex-row items-center justify-between">
                  <View className="flex-1 pr-2">
                    <Text className="block text-[#3D2B2B] font-semibold" style={{ fontSize: 15 }}>
                      {config?.merchantName || '加载中…'}
                    </Text>
                    <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                      门店 ID：{merchantId || '-'}
                      {config?.merchantCode ? ` · 编码 ${config.merchantCode}` : ''}
                    </Text>
                  </View>
                  <View
                    style={{
                      paddingLeft: 10,
                      paddingRight: 10,
                      paddingTop: 4,
                      paddingBottom: 4,
                      borderRadius: 999,
                      background: config?.enrollStatus === 'approved' ? '#E9FBF0' : '#FFF6E4',
                    }}
                  >
                    <Text
                      className="block"
                      style={{ fontSize: 11, color: config?.enrollStatus === 'approved' ? '#22C55E' : '#F08A00' }}
                    >
                      {STATUS_TEXT[config?.enrollStatus || 'none'] || config?.enrollStatus}
                    </Text>
                  </View>
                </View>
                <Text className="block text-[#B9AEAE] mt-2" style={{ fontSize: 11 }}>
                  {config?.enrollStatus === 'approved'
                    ? '活动已上线，修改奖池后点「保存配置」立即生效，无需重新审核'
                    : '门店 ID 已与当前登录商家自动绑定，无需手动填写'}
                </Text>
                {config?.enrollStatus === 'rejected' && config.rejectReason ? (
                  <Text className="block text-[#FF4757] mt-2" style={{ fontSize: 11 }}>
                    驳回原因：{config.rejectReason}
                  </Text>
                ) : null}
                <View className="flex flex-row mt-3">
                  {config?.enrollStatus === 'approved' ? (
                    <>
                      <View className="flex-1 mr-2">
                        <Button
                          className="w-full"
                          style={{ borderRadius: 999, background: saving ? '#E9E2E2' : '#FF4757' }}
                          disabled={saving}
                          onClick={() => saveConfig(false)}
                        >
                          <Text className="block text-white" style={{ fontSize: 13 }}>
                            {saving ? '保存中…' : '保存配置'}
                          </Text>
                        </Button>
                      </View>
                      <View className="flex-1">
                        <Button
                          className="w-full bg-white"
                          style={{ borderRadius: 999, border: '1px solid #F3E7E7' }}
                          onClick={withdraw}
                        >
                          <Text className="block text-[#6B5B5B]" style={{ fontSize: 13 }}>
                            暂停活动
                          </Text>
                        </Button>
                      </View>
                    </>
                  ) : (
                    <View className="flex-1">
                      <Button
                        className="w-full"
                        style={{
                          borderRadius: 999,
                          background: readyToEnroll && !submitting ? '#FF4757' : '#E9E2E2',
                        }}
                        disabled={!readyToEnroll || submitting}
                        onClick={enroll}
                      >
                        <Text className="block text-white" style={{ fontSize: 13 }}>
                          {submitting
                            ? '提交中…'
                            : config?.enrollStatus === 'pending'
                              ? '重新提交报名'
                              : '提交活动报名'}
                        </Text>
                      </Button>
                      {!readyToEnroll ? (
                        <Text className="block text-[#F08A00] mt-2 text-center" style={{ fontSize: 11 }}>
                          配好必得奖池、盲盒奖池和每日次数后才能提交报名
                        </Text>
                      ) : null}
                    </View>
                  )}
                </View>
              </View>

              <View className="px-4 py-3 mb-3" style={{ background: '#FFF1F2', borderRadius: 20 }}>
                <Text className="block text-[#E04555] font-semibold" style={{ fontSize: 12 }}>
                  本店福利站广告位已自动展示你的在售团购套餐
                </Text>
                <Text className="block text-[#B0767B] mt-1" style={{ fontSize: 11 }}>
                  无需单独配置广告，上架团购套餐后会自动出现在消消乐结果页的本店福利站
                </Text>
              </View>

              {!prizes.length ? (
                <View className="px-4 py-4 mb-3" style={{ background: '#FFF7E6', borderRadius: 20 }}>
                  <Text className="block text-[#B07A00] font-semibold" style={{ fontSize: 13 }}>
                    门店还没有可用奖品
                  </Text>
                  <Text className="block text-[#B07A00] mt-1" style={{ fontSize: 11 }}>
                    必得池与盲盒池只能从门店已上架的奖品里选，先去奖品管理添加奖品再回来报名
                  </Text>
                  <View
                    className="flex flex-row items-center justify-center mt-3"
                    style={{ paddingTop: 9, paddingBottom: 9, borderRadius: 12, background: '#FFFFFF' }}
                    onClick={() =>
                      Taro.navigateTo({ url: '/pages/prize-manage/index' }).catch((error) => {
                        console.error('[MerchantGame] 打开奖品管理失败', error)
                        Taro.showToast({ title: '页面打开失败，请重试', icon: 'none' })
                      })
                    }
                  >
                    <Text className="block text-[#D48806] font-semibold" style={{ fontSize: 12 }}>
                      去配置门店奖品
                    </Text>
                  </View>
                </View>
              ) : null}

              <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
                <View className="flex flex-row items-center mb-2">
                  <Gift size={14} color="#FF4757" />
                  <Text className="block text-[#3D2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
                    必得奖品池（第 5 关通关直发）
                  </Text>
                </View>
                <Text className="block text-[#9A8F8F] mb-2" style={{ fontSize: 11 }}>
                  通关第 5 关直接发放，按勾选顺序优先，库存为 0 自动跳过
                </Text>
                <View className="flex flex-row flex-wrap">{prizes.map(prize => renderPrizeChip('guaranteed', prize))}</View>
              </View>

              <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
                <View className="flex flex-row items-center mb-2">
                  <Gift size={14} color="#F08A00" />
                  <Text className="block text-[#3D2B2B] font-semibold ml-2" style={{ fontSize: 14 }}>
                    盲盒奖池（第 1-4 关通关抽取）
                  </Text>
                </View>
                <Text className="block text-[#9A8F8F] mb-2" style={{ fontSize: 11 }}>
                  通过第 1-4 关即可抽一次，按概率发放，抽空会回落到必得池
                </Text>
                <View className="flex flex-row flex-wrap">{prizes.map(prize => renderPrizeChip('blindbox', prize))}</View>
              </View>

              <View className="bg-white px-4 py-4 mb-3" style={{ borderRadius: 20 }}>
                <Text className="block text-[#3D2B2B] font-semibold mb-2" style={{ fontSize: 14 }}>
                  单店每日可玩次数
                </Text>
                <Input
                  className="bg-[#F7F4F4] border-0"
                  type="number"
                  value={dailyPlayLimit}
                  onInput={e => setDailyPlayLimit(String(e.detail.value))}
                  placeholder="例如 2"
                />
              </View>

              <Button
                className="w-full bg-[#FF4757] text-white"
                style={{ borderRadius: 999 }}
                onClick={() => saveConfig()}
                disabled={saving}
              >
                <View className="flex flex-row items-center justify-center">
                  <Save size={15} color="#FFFFFF" />
                  <Text className="block text-white font-semibold ml-2" style={{ fontSize: 14 }}>
                    {saving ? '保存中…' : '保存配置'}
                  </Text>
                </View>
              </Button>
          </>
        </View>
      </ScrollView>
    </View>
  )
}
