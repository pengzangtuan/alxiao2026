import { useCallback, useEffect, useState } from 'react'
import Taro, { useRouter } from '@tarojs/taro'
import { Image, Text, View } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Network } from '@/network'
import { PopAlert } from '@/components/pop-alert'
import SharePosterModal from '@/components/share-poster-modal'
import './index.css'

export default function StorePartnerConfigPage() {
  const [merchantId, setMerchantId] = useState('')
  const [level1Rate, setLevel1Rate] = useState('8')
  const [level2Rate, setLevel2Rate] = useState('2')
  const [minAmount, setMinAmount] = useState('20')
  const [settlementDays, setSettlementDays] = useState('7')
  const [enabled, setEnabled] = useState(true)
  const [loading, setLoading] = useState(false)
  const [partnerCode, setPartnerCode] = useState('')
  const [qrCodeUrl, setQrCodeUrl] = useState('')
  const [qrLoading, setQrLoading] = useState(false)
  const [posterVisible, setPosterVisible] = useState(false)
  const [merchantName, setMerchantName] = useState('')

  const router = useRouter()

  // 解析门店：URL 参数 → 本地存储 → 当前账号名下门店（同时取回店名用于海报）
  const resolveMerchant = useCallback(async (): Promise<{ id: string; name: string }> => {
    const fromParams = router?.params?.merchant_id || router?.params?.merchantId || ''
    const fromStorage = Taro.getStorageSync('merchant_id') || Taro.getStorageSync('merchantId') || ''
    const knownId = String(fromParams || fromStorage || '')
    try {
      const res = await Network.request({ url: '/api/merchants', method: 'GET' })
      const payload = res?.data?.data
      const list = Array.isArray(payload) ? payload : payload ? [payload] : []
      if (knownId) {
        const matched = list.find((item: any) => String(item?.id) === knownId)
        return { id: knownId, name: matched?.name || '' }
      }
      const first = list[0]
      if (first?.id !== undefined && first?.id !== null) {
        return { id: String(first.id), name: first?.name || '' }
      }
    } catch (error) {
      console.error('[StorePartnerConfig] resolve merchant error', error)
    }
    return { id: knownId, name: '' }
  }, [router])

  /** 拉取门店合伙人码与太阳码，返回最新合伙人码（供调用方直接使用，避免 state 竞态） */
  const loadQrCode = useCallback(async (id: string): Promise<string> => {
    if (!id) {
      Taro.showToast({ title: '未获取到门店信息', icon: 'none' })
      return ''
    }
    setQrLoading(true)
    try {
      const res = await Network.request({ url: `/api/distribution/store/partner-qrcode?merchant_id=${id}`, method: 'GET' })
      console.log('[StorePartnerConfig] partner qrcode response', res)
      const data = res?.data?.data || {}
      setPartnerCode(data.invite_code || '')
      setQrCodeUrl(data.qrcode || '')
      if (!data.invite_code) Taro.showToast({ title: '合伙人码生成失败，请重试', icon: 'none' })
      return data.invite_code || ''
    } catch (error) {
      console.error('[StorePartnerConfig] qrcode error', error)
      Taro.showToast({ title: '合伙人码生成失败，请重试', icon: 'none' })
      return ''
    } finally {
      setQrLoading(false)
    }
  }, [])

  const load = useCallback(async () => {
    const { id, name } = await resolveMerchant()
    setMerchantId(id)
    if (name) setMerchantName(name)
    if (!id) {
      Taro.showToast({ title: '未获取到门店信息', icon: 'none' })
      return
    }
    try {
      const res = await Network.request({ url: `/api/distribution/store/config?merchant_id=${id}`, method: 'GET' })
      console.log('[StorePartnerConfig] response', res)
      const config = res?.data?.data || {}
      setLevel1Rate(String(config.level1_rate ?? 8)); setLevel2Rate(String(config.level2_rate ?? 2)); setMinAmount(String(config.min_withdraw_amount ?? 20)); setSettlementDays(String(config.settlement_days ?? 7)); setEnabled(config.enabled !== false)
      setPartnerCode(config.invite_code || '')
      await loadQrCode(id)
    } catch (error) {
      console.error('[StorePartnerConfig] load error', error)
      Taro.showToast({ title: '门店配置加载失败', icon: 'none' })
    }
  }, [loadQrCode, resolveMerchant])
  useEffect(() => { load() }, [load])

  /** 复制合伙人码：任何一种结果都给出明确反馈，失败则弹窗展示码便于手动复制 */
  const copyCode = async () => {
    let code = partnerCode
    if (!code && merchantId) {
      code = await loadQrCode(merchantId)
    }
    if (!code) {
      PopAlert.show({ title: '合伙人码生成中', content: '请稍后重试，或点击「保存推广海报」查看二维码。', type: 'error' })
      return
    }
    console.log('[StorePartnerConfig] copy partner code', code)
    Taro.setClipboardData({
      data: code,
      success: () => {
        Taro.showToast({ title: '门店合伙人码已复制', icon: 'success', duration: 1500 })
      },
      fail: (error) => {
        console.error('[StorePartnerConfig] clipboard error', error)
        PopAlert.show({ title: '复制失败，请手动长按复制', content: `门店合伙人码：${code}`, type: 'info' })
      },
    })
  }

  /** 生成/查看门店合伙人推广海报（系统自动生成，含本店店名与合伙人码） */
  const openPoster = async () => {
    let code = partnerCode
    if (!code && merchantId) {
      code = await loadQrCode(merchantId)
    }
    if (!code) {
      PopAlert.show({ title: '合伙人码生成中', content: '请稍后重试，二维码生成后即可保存推广海报。', type: 'error' })
      return
    }
    setPosterVisible(true)
  }

  const save = async () => {
    if (!merchantId) return
    setLoading(true)
    try {
      const res = await Network.request({ url: `/api/distribution/store/config?merchant_id=${merchantId}`, method: 'PUT', data: { merchant_id: merchantId, level1_rate: Number(level1Rate), level2_rate: Number(level2Rate), min_withdraw_amount: Number(minAmount), settlement_days: Number(settlementDays), enabled } })
      console.log('[StorePartnerConfig] save response', res)
      PopAlert.show({ title: '配置已保存', content: '门店带货合伙人规则已更新，扫码绑定立即生效。', type: 'success' })
      await loadQrCode(merchantId)
    } catch (error) { console.error('[StorePartnerConfig] save error', error); PopAlert.show({ title: '保存失败', content: '请检查填写内容后重试。', type: 'error' }) } finally { setLoading(false) }
  }

  return <View className="min-h-screen bg-[#faf7f2] px-4 py-5">
    <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5">
      <Text className="block text-2xl font-bold text-[#202027]">门店合伙人码</Text>
      <Text className="mt-2 block text-sm text-[#77747d]">把这个码放在台卡或海报上，顾客扫码即可与本店建立带货关系。</Text>
      <View className="mt-4 rounded-2xl bg-[#fff7f1] p-4">
        <Text className="block text-sm text-[#77747d]">当前门店合伙人码</Text>
        <Text className="mt-2 block text-3xl font-bold text-[#202027]">{partnerCode || (qrLoading ? '生成中…' : '—')}</Text>
        <Text className="mt-2 block text-xs text-[#77747d]">顾客在「带货合伙人 → 绑定门店」里扫码或输入此码即可绑定</Text>
      </View>
      {qrCodeUrl ? <View className="mt-4 flex flex-col items-center"><Image src={qrCodeUrl} className="h-48 w-48 rounded-2xl bg-white" mode="aspectFit" /><Text className="mt-2 block text-xs text-[#77747d]">微信扫码直达绑定页</Text></View> : null}
      <View className="mt-4 flex flex-col gap-3">
        <Button className="w-full rounded-2xl bg-[#ff563f] text-white" disabled={qrLoading} onClick={openPoster}>保存门店合伙人二维码推广海报</Button>
        <Button className="w-full rounded-2xl border border-[#e6e1d9] bg-white text-[#202027]" disabled={qrLoading} onClick={copyCode}>{qrLoading ? '生成中…' : '复制合伙人码'}</Button>
      </View>
      {!merchantId ? <Text className="mt-3 block text-xs text-[#e4572e]">未获取到门店信息，请从「门店管理 → 营销模块管理 → 门店带货合伙人」重新进入。</Text> : null}
    </CardContent></Card>
    <Card className="mt-4 rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="block text-2xl font-bold text-[#202027]">门店带货合伙人</Text><Text className="mt-2 block text-sm text-[#77747d]">配置本店独立关系链的奖励规则，最多支持两层。</Text><View className="mt-5 flex items-center justify-between rounded-2xl bg-[#fff7f1] p-4"><View><Text className="block font-bold">开启门店带货</Text><Text className="mt-1 block text-xs text-[#77747d]">关闭后不再产生新的门店奖励</Text></View><Switch checked={enabled} onCheckedChange={setEnabled} /></View><Text className="mt-5 block font-bold">直接分享奖励比例（%）</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" type="digit" value={level1Rate} onInput={(event) => setLevel1Rate(event.detail.value)} /></View><Text className="mt-4 block font-bold">二层好友奖励比例（%）</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" type="digit" value={level2Rate} onInput={(event) => setLevel2Rate(event.detail.value)} /></View><Text className="mt-4 block font-bold">最低提现金额（元）</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" type="digit" value={minAmount} onInput={(event) => setMinAmount(event.detail.value)} /></View><Text className="mt-4 block font-bold">售后观察期（天）</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" type="number" value={settlementDays} onInput={(event) => setSettlementDays(event.detail.value)} /></View><View className="mt-4 rounded-2xl bg-[#fff3dc] p-4"><Text className="block text-sm text-[#765619]">当前两层比例合计 {Number(level1Rate || 0) + Number(level2Rate || 0)}%，建议不超过 50%。</Text></View><Button className="mt-5 w-full rounded-2xl bg-[#ff563f] text-white" disabled={loading} onClick={save}>保存配置</Button></CardContent></Card>
    <SharePosterModal
      visible={posterVisible}
      onClose={() => setPosterVisible(false)}
      title="门店带货合伙人"
      subtitle="顾客扫码即可绑定本店"
      storeName={merchantName}
      mode="partner"
      page="pages/store-partner/index"
      pageParams={{ partner_code: partnerCode }}
    />
  </View>
}
