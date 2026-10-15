import { useCallback, useEffect, useState } from 'react'
import Taro from '@tarojs/taro'
import { Text, View } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Network } from '@/network'
import './index.css'

export default function StorePartnerConfigPage() {
  const [merchantId, setMerchantId] = useState('')
  const [level1Rate, setLevel1Rate] = useState('8')
  const [level2Rate, setLevel2Rate] = useState('2')
  const [minAmount, setMinAmount] = useState('20')
  const [settlementDays, setSettlementDays] = useState('7')
  const [enabled, setEnabled] = useState(true)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    const routeMerchantId = Taro.getCurrentInstance().router?.params?.merchant_id || ''
    const id = routeMerchantId || Taro.getStorageSync('merchant_id') || Taro.getStorageSync('merchantId') || ''
    setMerchantId(String(id))
    if (!id) return
    try {
      const res = await Network.request({ url: `/api/distribution/store/config?merchant_id=${id}`, method: 'GET' })
      console.log('[StorePartnerConfig] response', res)
      const config = res?.data?.data || {}
      setLevel1Rate(String(config.level1_rate ?? 8)); setLevel2Rate(String(config.level2_rate ?? 2)); setMinAmount(String(config.min_withdraw_amount ?? 20)); setSettlementDays(String(config.settlement_days ?? 7)); setEnabled(config.enabled !== false)
    } catch (error) { console.error('[StorePartnerConfig] load error', error) }
  }, [])
  useEffect(() => { load() }, [load])
  const save = async () => {
    if (!merchantId) return
    setLoading(true)
    try {
      const res = await Network.request({ url: `/api/distribution/store/config?merchant_id=${merchantId}`, method: 'PUT', data: { merchant_id: merchantId, level1_rate: Number(level1Rate), level2_rate: Number(level2Rate), min_withdraw_amount: Number(minAmount), settlement_days: Number(settlementDays), enabled } })
      console.log('[StorePartnerConfig] save response', res)
      Taro.showToast({ title: '配置已保存', icon: 'success' })
    } catch (error) { console.error('[StorePartnerConfig] save error', error); Taro.showToast({ title: '保存失败', icon: 'none' }) } finally { setLoading(false) }
  }
  return <View className="min-h-screen bg-[#faf7f2] px-4 py-5"><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="block text-2xl font-bold text-[#202027]">门店带货合伙人</Text><Text className="mt-2 block text-sm text-[#77747d]">配置本店独立关系链的奖励规则，最多支持两层。</Text><View className="mt-5 flex items-center justify-between rounded-2xl bg-[#fff7f1] p-4"><View><Text className="block font-bold">开启门店带货</Text><Text className="mt-1 block text-xs text-[#77747d]">关闭后不再产生新的门店奖励</Text></View><Switch checked={enabled} onCheckedChange={setEnabled} /></View><Text className="mt-5 block font-bold">直接分享奖励比例（%）</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" type="digit" value={level1Rate} onInput={(event) => setLevel1Rate(event.detail.value)} /></View><Text className="mt-4 block font-bold">二层好友奖励比例（%）</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" type="digit" value={level2Rate} onInput={(event) => setLevel2Rate(event.detail.value)} /></View><Text className="mt-4 block font-bold">最低提现金额（元）</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" type="digit" value={minAmount} onInput={(event) => setMinAmount(event.detail.value)} /></View><Text className="mt-4 block font-bold">售后观察期（天）</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" type="number" value={settlementDays} onInput={(event) => setSettlementDays(event.detail.value)} /></View><View className="mt-4 rounded-2xl bg-[#fff3dc] p-4"><Text className="block text-sm text-[#765619]">当前两层比例合计 {Number(level1Rate || 0) + Number(level2Rate || 0)}%，建议不超过 50%。</Text></View><Button className="mt-5 w-full rounded-2xl bg-[#ff563f] text-white" disabled={loading} onClick={save}>保存配置</Button></CardContent></Card></View>
}
