import { useCallback, useEffect, useState } from 'react'
import Taro from '@tarojs/taro'
import { Text, View } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Network } from '@/network'
import { PopAlert } from '@/components/pop-alert'
import './index.css'

type Withdrawal = { id: string; withdraw_no: string; user_id: string; amount: number; status: string; status_text: string; account_type_text: string; account_name?: string; account_number?: string; qr_code_url?: string; created_at: string }

const FILTERS = [{ key: 'pending_review', label: '待审核' }, { key: '', label: '全部' }]

export default function StorePartnerAuditPage() {
  const [list, setList] = useState<Withdrawal[]>([])
  const [status, setStatus] = useState('pending_review')

  const load = useCallback(async () => {
    try {
      const suffix = status ? `?status=${status}` : ''
      const res = await Network.request({ url: `/api/distribution/store/admin/withdrawals${suffix}`, method: 'GET' })
      console.log('[StorePartnerAudit] response', res)
      setList(res?.data?.data?.list || res?.data?.data || [])
    } catch (error) { console.error('[StorePartnerAudit] load error', error) }
  }, [status])
  useEffect(() => { load() }, [load])

  const review = (item: Withdrawal, action: 'approve' | 'reject') => {
    PopAlert.confirm({
      title: action === 'approve' ? '确认通过' : '确认驳回',
      content: action === 'approve' ? `通过后进入财务打款队列，金额 ¥${Number(item.amount).toFixed(2)}。` : '驳回后金额退回可提现余额。',
      confirmText: action === 'approve' ? '通过' : '驳回',
      onConfirm: async () => {
        try {
          const res = await Network.request({ url: `/api/distribution/store/admin/withdrawals/${item.id}/review`, method: 'POST', data: { action } })
          console.log('[StorePartnerAudit] review response', res)
          Taro.showToast({ title: '操作成功', icon: 'success' })
          load()
        } catch (error) { console.error('[StorePartnerAudit] review error', error); Taro.showToast({ title: '操作失败', icon: 'none' }) }
      },
    })
  }

  return <View className="min-h-screen bg-[#faf7f2] px-4 py-5"><Text className="block text-2xl font-bold text-[#202027]">提现审核</Text><Text className="mt-2 block text-sm text-[#77747d]">核对金额与收款信息，通过后交给财务打款。</Text><View className="mt-4 flex gap-2">{FILTERS.map((item) => <Text key={item.key || 'all'} className={`partner-chip ${item.key === status ? 'partner-chip--active' : ''}`} onClick={() => setStatus(item.key)}>{item.label}</Text>)}</View>{list.length === 0 ? <Text className="block py-12 text-center text-sm text-[#77747d]">暂无待处理申请</Text> : list.map((item) => <Card key={item.id} className="mt-4 rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><View className="flex items-start justify-between"><View><Text className="block font-bold text-[#202027]">#{item.withdraw_no}</Text><Text className="mt-1 block text-xs text-[#77747d]">{item.created_at?.slice(0, 16).replace('T', ' ')}</Text></View><Text className="rounded-full bg-[#fff3dc] px-3 py-1 text-xs font-semibold text-[#a56d12]">{item.status_text}</Text></View><View className="mt-4 rounded-2xl bg-[#fff7f1] p-4"><Text className="block text-sm text-[#77747d]">申请金额</Text><Text className="mt-1 block text-2xl font-bold">¥ {Number(item.amount || 0).toFixed(2)}</Text><Text className="mt-2 block text-xs text-[#77747d]">{item.account_type_text} · {item.account_name || '未填写'}</Text>{item.qr_code_url ? <Text className="mt-1 block break-all text-xs text-[#77747d]">{item.qr_code_url}</Text> : null}</View>{item.status === 'pending_review' && <View className="mt-4 flex gap-3"><Button className="flex-1 rounded-2xl border border-[#e6e1d9] bg-white text-[#202027]" onClick={() => review(item, 'reject')}>驳回</Button><Button className="flex-1 rounded-2xl bg-[#ff563f] text-white" onClick={() => review(item, 'approve')}>通过审核</Button></View>}</CardContent></Card>)}</View>
}
