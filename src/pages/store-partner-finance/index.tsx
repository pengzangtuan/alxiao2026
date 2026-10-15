import { useCallback, useEffect, useState } from 'react'
import Taro from '@tarojs/taro'
import { Text, View } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Network } from '@/network'
import { PopAlert } from '@/components/pop-alert'
import './index.css'

type Withdrawal = { id: string; withdraw_no: string; amount: number; status: string; status_text: string; account_type_text: string; account_name?: string; account_number?: string; qr_code_url?: string; created_at: string }
type Funds = { pending_review: number; queued: number; paid: number; total_paid: number }

export default function StorePartnerFinancePage() {
  const [list, setList] = useState<Withdrawal[]>([])
  const [funds, setFunds] = useState<Funds>({ pending_review: 0, queued: 0, paid: 0, total_paid: 0 })
  const [voucher, setVoucher] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    try {
      const [listRes, fundsRes] = await Promise.all([
        Network.request({ url: '/api/distribution/store/admin/withdrawals?status=queued', method: 'GET' }),
        Network.request({ url: '/api/distribution/store/admin/funds', method: 'GET' }),
      ])
      console.log('[StorePartnerFinance] withdrawals response', listRes)
      console.log('[StorePartnerFinance] funds response', fundsRes)
      setList(listRes?.data?.data?.list || listRes?.data?.data || [])
      setFunds(fundsRes?.data?.data || funds)
    } catch (error) { console.error('[StorePartnerFinance] load error', error) }
  }, [funds])
  useEffect(() => { load() }, [load])

  const complete = async (item: Withdrawal) => {
    const url = voucher[item.id]?.trim()
    if (!url) { PopAlert.show({ title: '请填写凭证地址', content: '凭证仅平台内部保存，用于记录本次线下打款。', type: 'info' }); return }
    try {
      const res = await Network.request({ url: `/api/distribution/store/admin/withdrawals/${item.id}/voucher`, method: 'POST', data: { voucher_url: url, paid: true } })
      console.log('[StorePartnerFinance] voucher response', res)
      Taro.showToast({ title: '已完成打款', icon: 'success' })
      load()
    } catch (error) { console.error('[StorePartnerFinance] voucher error', error); Taro.showToast({ title: '提交失败', icon: 'none' }) }
  }

  return <View className="min-h-screen bg-[#faf7f2] px-4 py-5"><Text className="block text-2xl font-bold text-[#202027]">平台财务</Text><Text className="mt-2 block text-sm text-[#77747d]">处理已审核的打款申请，凭证不对用户展示。</Text><View className="mt-4 grid grid-cols-2 gap-3"><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-4"><Text className="block text-xs text-[#77747d]">待审核</Text><Text className="mt-2 block text-2xl font-bold">¥ {Number(funds.pending_review || 0).toFixed(2)}</Text></CardContent></Card><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-4"><Text className="block text-xs text-[#77747d]">待打款</Text><Text className="mt-2 block text-2xl font-bold text-[#d5543f]">¥ {Number(funds.queued || 0).toFixed(2)}</Text></CardContent></Card><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-4"><Text className="block text-xs text-[#77747d]">已打款</Text><Text className="mt-2 block text-2xl font-bold text-[#16805d]">¥ {Number(funds.paid || 0).toFixed(2)}</Text></CardContent></Card><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-4"><Text className="block text-xs text-[#77747d]">累计打款</Text><Text className="mt-2 block text-2xl font-bold">¥ {Number(funds.total_paid || 0).toFixed(2)}</Text></CardContent></Card></View><Text className="mt-6 block text-xl font-bold text-[#202027]">打款队列</Text>{list.length === 0 ? <Text className="block py-12 text-center text-sm text-[#77747d]">暂无待打款申请</Text> : list.map((item) => <Card key={item.id} className="mt-4 rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><View className="flex items-start justify-between"><View><Text className="block font-bold text-[#202027]">#{item.withdraw_no}</Text><Text className="mt-1 block text-xs text-[#77747d]">{item.account_type_text} · {item.account_name || '未填写'}</Text></View><Text className="text-xl font-bold text-[#d5543f]">¥ {Number(item.amount || 0).toFixed(2)}</Text></View><View className="mt-4 rounded-2xl border border-dashed border-[#e1c5bc] bg-[#fff7f1] p-4"><Text className="block text-sm font-semibold text-[#202027]">上传内部打款凭证</Text><View className="mt-3 rounded-2xl border border-[#e6e1d9] bg-white px-4 py-3"><Input className="w-full" value={voucher[item.id] || ''} onInput={(event) => setVoucher((current) => ({ ...current, [item.id]: event.detail.value }))} placeholder="凭证 URL" /></View><Text className="mt-2 block text-xs text-[#77747d]">可填写对象存储地址，提交后提现单完成。</Text></View><Button className="mt-4 w-full rounded-2xl bg-[#ff563f] text-white" onClick={() => complete(item)}>确认已打款并提交凭证</Button></CardContent></Card>)}<Button className="mt-5 w-full rounded-2xl border border-[#e6e1d9] bg-white text-[#202027]" onClick={load}>刷新看板</Button></View>
}
