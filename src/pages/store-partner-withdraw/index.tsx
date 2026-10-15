import { useCallback, useEffect, useState } from 'react'
import Taro from '@tarojs/taro'
import { Text, View } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Check, Clock3, WalletCards } from 'lucide-react-taro'
import { Network } from '@/network'
import './index.css'

type Withdrawal = { id: string; withdraw_no: string; amount: number; status: string; status_text: string; account_type_text: string; created_at: string; paid_at?: string }

const STEPS = ['已提交申请', '平台管理员审核中', '平台财务线下打款', '上传凭证并通知到账']

export default function StorePartnerWithdrawPage() {
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    const userId = Taro.getStorageSync('user_id') || Taro.getStorageSync('userId') || ''
    if (!userId) return
    setLoading(true)
    try {
      const res = await Network.request({ url: `/api/distribution/store/my/${userId}/withdrawals`, method: 'GET' })
      console.log('[StorePartnerWithdraw] response', res)
      setWithdrawals(res?.data?.data?.list || res?.data?.data || [])
    } catch (error) {
      console.error('[StorePartnerWithdraw] load error', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const stepIndex = (status: string) => status === 'paid' ? 3 : status === 'queued' ? 2 : status === 'rejected' ? 0 : 1

  return (
    <View className="min-h-screen bg-[#faf7f2] px-4 py-5">
      <Text className="block text-2xl font-bold text-[#202027]">提现进度</Text>
      <Text className="mt-2 block text-sm text-[#77747d]">每一笔申请都会经过审核与打款记录。</Text>
      {withdrawals.length === 0 ? <Text className="block py-12 text-center text-sm text-[#77747d]">{loading ? '正在加载…' : '暂无提现记录'}</Text> : withdrawals.map((item) => {
        const currentStep = stepIndex(item.status)
        return <Card key={item.id} className="mt-4 rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><View className="flex items-start justify-between"><View><Text className="block text-lg font-bold text-[#202027]">提现单 #{item.withdraw_no}</Text><Text className="mt-1 block text-xs text-[#77747d]">{item.created_at?.slice(0, 16).replace('T', ' ')}</Text></View><Text className={`rounded-full px-3 py-2 text-sm font-semibold ${item.status === 'rejected' ? 'bg-[#fff0eb] text-[#d5543f]' : item.status === 'paid' ? 'bg-[#e8f7f0] text-[#16805d]' : 'bg-[#fff3dc] text-[#a56d12]'}`}>{item.status_text}</Text></View><View className="mt-5 rounded-2xl bg-[#242226] p-5"><Text className="block text-sm text-[#c9c6ce]">申请金额</Text><Text className="mt-2 block text-3xl font-bold text-white">¥ {Number(item.amount || 0).toFixed(2)}</Text><Text className="mt-2 block text-sm text-[#c9c6ce]">{item.account_type_text || '微信收款二维码'}</Text></View><View className="mt-5">{STEPS.map((step, index) => <View key={step} className="flex items-start gap-3"><View className={`mt-1 flex h-8 w-8 items-center justify-center rounded-full ${index <= currentStep && item.status !== 'rejected' ? 'bg-[#ff563f]' : 'bg-[#eee9e1]'}`}>{index < currentStep && item.status !== 'rejected' ? <Check size={16} color="#fff" /> : index === currentStep && item.status !== 'rejected' ? <Clock3 size={16} color="#fff" /> : <Text className="text-xs text-[#77747d]">{index + 1}</Text>}</View><View className="flex-1 border-b border-[#eee9e1] pb-4 pt-1"><Text className={`block text-sm ${index <= currentStep && item.status !== 'rejected' ? 'font-semibold text-[#202027]' : 'text-[#77747d]'}`}>{step}</Text></View></View>)}</View>{item.status === 'rejected' && <View className="mt-4 rounded-2xl bg-[#fff0eb] p-4"><Text className="block text-sm text-[#b84b35]">本次申请已退回，可修改收款方式后重新提交。</Text></View>}</CardContent></Card>
      })}
      <Card className="mt-4 rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="block text-lg font-bold text-[#202027]">处理规则</Text><View className="mt-4 space-y-3"><Text className="block text-sm text-[#77747d]">1. 平台管理员审核申请金额与收款信息。</Text><Text className="block text-sm text-[#77747d]">2. 审核通过后进入财务打款队列。</Text><Text className="block text-sm text-[#77747d]">3. 财务线下打款并上传内部凭证。</Text><Text className="block text-sm text-[#77747d]">4. 凭证仅平台内部可见，完成后通知到账。</Text></View></CardContent></Card><Button className="mt-5 w-full rounded-2xl border border-[#e6e1d9] bg-white text-[#202027]" onClick={load}><WalletCards size={18} color="#202027" />刷新进度</Button></View>
  )
}
