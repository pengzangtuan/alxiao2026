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
import { copyText } from '@/lib/clipboard'
import './index.css'

interface PartnerStatRow {
  user_id: string
  nick_name: string
  avatar_url: string
  joined_at: string | null
  is_active: boolean
  order_count: number
  order_amount: number
  commission_amount: number
  level2_count: number
  level2_order_count: number
  level2_order_amount: number
  level2_commission_amount: number
  children?: Array<{
    user_id: string
    nick_name: string
    joined_at: string | null
    order_count: number
    order_amount: number
    commission_amount: number
  }>
}

interface PartnerOverview {
  merchant_id: number
  stat_date: string
  refreshed_at: string
  cached: boolean
  totals: {
    partner_count: number
    active_partner_count: number
    level2_count: number
    order_count: number
    order_amount: number
    commission_amount: number
    today_order_count: number
    today_order_amount: number
    today_commission_amount: number
    today_new_partner_count: number
  }
  partners: PartnerStatRow[]
}

/** 金额展示：整数不带小数，其余保留两位 */
const fmtMoney = (value?: number): string => {
  const num = Number(value || 0)
  if (!Number.isFinite(num)) return '0'
  return Number.isInteger(num) ? String(num) : num.toFixed(2)
}

const formatDay = (iso?: string | null): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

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
  const [overview, setOverview] = useState<PartnerOverview | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(false)
  /** 展开查看二级人头明细的合伙人 */
  const [expandedPartner, setExpandedPartner] = useState('')

  const router = useRouter()

  // 解析门店：账号绑定门店（users.merchant_id）优先，平台管理员可用 URL 参数指定
  // 注意：绝不能退化成「门店列表第一家」，否则会串店——把配置写到别的门店上
  const resolveMerchant = useCallback(async (): Promise<{ id: string; name: string }> => {
    const fromParams = router?.params?.merchant_id || router?.params?.merchantId || ''
    const userId = String(Taro.getStorageSync('user_id') || '')
    let accountMerchantId = String(Taro.getStorageSync('merchant_id') || Taro.getStorageSync('merchantId') || '')
    let accountRole = ''
    if (userId) {
      try {
        const res = await Network.request({ url: `/api/users/${userId}`, method: 'GET' })
        const user = res?.data?.data || {}
        const boundMerchant = user?.merchant_id
        if (boundMerchant !== undefined && boundMerchant !== null && String(boundMerchant) !== '') {
          accountMerchantId = String(boundMerchant)
        }
        accountRole = String(user?.role || '')
        console.log('[StorePartnerConfig] account resolved', {
          userId,
          role: accountRole,
          merchantId: accountMerchantId,
        })
      } catch (error) {
        console.error('[StorePartnerConfig] resolve account error', error)
      }
    }
    // 商家只能配置自己门店；平台管理员允许通过 URL 参数编辑指定门店
    const targetId = accountRole === 'admin' ? (fromParams || accountMerchantId) : accountMerchantId
    if (!targetId) return { id: '', name: '' }
    try {
      const res = await Network.request({ url: '/api/merchants', method: 'GET' })
      const payload = res?.data?.data
      const list = Array.isArray(payload) ? payload : payload ? [payload] : []
      const matched = list.find((item: any) => String(item?.id) === String(targetId))
      return { id: String(targetId), name: matched?.name || '' }
    } catch (error) {
      console.error('[StorePartnerConfig] resolve merchant name error', error)
    }
    return { id: String(targetId), name: '' }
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

  /** 带货推广数据：每日更新一次，可手动刷新 */
  const loadOverview = useCallback(async (id: string, refresh = false) => {
    if (!id) return
    setOverviewLoading(true)
    try {
      const res = await Network.request({
        url: `/api/distribution/store/merchant/${id}/overview${refresh ? '?refresh=1' : ''}`,
        method: 'GET',
      })
      console.log('[StorePartnerConfig] overview response', res)
      const data = res?.data?.data || null
      setOverview(data)
    } catch (error) {
      console.error('[StorePartnerConfig] overview error', error)
      setOverview(null)
    } finally {
      setOverviewLoading(false)
    }
  }, [])

  const load = useCallback(async () => {
    const { id, name } = await resolveMerchant()
    setMerchantId(id)
    if (name) setMerchantName(name)
    if (!id) {
      PopAlert.show({
        title: '当前账号未绑定门店',
        content: '带货合伙人配置需要使用商家账号（绑定门店后）打开，请联系平台开通商家权限。',
        type: 'info',
      })
      return
    }
    try {
      const res = await Network.request({ url: `/api/distribution/store/config?merchant_id=${id}`, method: 'GET' })
      console.log('[StorePartnerConfig] response', res)
      const config = res?.data?.data || {}
      setLevel1Rate(String(config.level1_rate ?? 8)); setLevel2Rate(String(config.level2_rate ?? 2)); setMinAmount(String(config.min_withdraw_amount ?? 20)); setSettlementDays(String(config.settlement_days ?? 7)); setEnabled(config.enabled !== false)
      setPartnerCode(config.invite_code || '')
      await loadQrCode(id)
      void loadOverview(id)
    } catch (error) {
      console.error('[StorePartnerConfig] load error', error)
      Taro.showToast({ title: '门店配置加载失败', icon: 'none' })
    }
  }, [loadQrCode, loadOverview, resolveMerchant])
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
    const copied = await copyText(code)
    if (copied) {
      Taro.showToast({ title: '门店合伙人码已复制', icon: 'success', duration: 1500 })
    } else {
      PopAlert.show({ title: '复制失败', content: `请长按上方合伙人码「${code}」选中复制，或点击码再试一次。`, type: 'info' })
    }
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
      const res = await Network.request({ url: `/api/distribution/store/config?merchant_id=${merchantId}`, method: 'PUT', data: { merchant_id: merchantId, operator_user_id: String(Taro.getStorageSync('user_id') || ''), level1_rate: Number(level1Rate), level2_rate: Number(level2Rate), min_withdraw_amount: Number(minAmount), settlement_days: Number(settlementDays), enabled } })
      console.log('[StorePartnerConfig] save response', res)
      if (res?.statusCode !== 200) {
        const message = (res?.data as any)?.message || (res?.data as any)?.msg || '保存失败，请稍后重试'
        PopAlert.show({ title: '保存失败', content: String(message), type: 'error' })
        return
      }
      PopAlert.show({ title: '配置已保存', content: '门店带货合伙人规则已更新，扫码绑定立即生效。', type: 'success' })
      await loadQrCode(merchantId)
    } catch (error) { console.error('[StorePartnerConfig] save error', error); PopAlert.show({ title: '保存失败', content: '请检查填写内容后重试。', type: 'error' }) } finally { setLoading(false) }
  }

  const totals = overview?.totals
  const partners = overview?.partners || []

  return <View className="min-h-screen bg-[#faf7f2] px-4 py-5">
    <Card className="mb-4 rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5">
      <View className="flex flex-row items-start justify-between">
        <View>
          <Text className="block text-2xl font-bold text-[#202027]">推广数据</Text>
          <Text className="mt-1 block text-xs text-[#77747d]">
            {overview ? `统计日期 ${overview.stat_date} · 数据每日更新一次` : '正在统计推广数据…'}
          </Text>
        </View>
        <Text
          className="text-sm text-[#ff563f]"
          onClick={() => { if (merchantId) { void loadOverview(merchantId, true) } }}
        >
          {overviewLoading ? '刷新中…' : '刷新'}
        </Text>
      </View>

      <View className="mt-4 flex flex-row">
        <View className="mr-2 flex-1 rounded-2xl bg-[#fff7f1] p-3">
          <Text className="block text-xs text-[#77747d]">推广合伙人</Text>
          <Text className="mt-1 block text-xl font-bold text-[#202027]">{totals?.partner_count ?? 0}</Text>
          <Text className="mt-1 block text-xs text-[#c08a5a]">团队 {totals?.level2_count ?? 0} 人</Text>
        </View>
        <View className="ml-2 flex-1 rounded-2xl bg-[#fff7f1] p-3">
          <Text className="block text-xs text-[#77747d]">推广订单</Text>
          <Text className="mt-1 block text-xl font-bold text-[#202027]">{totals?.order_count ?? 0}</Text>
          <Text className="mt-1 block text-xs text-[#c08a5a]">今日 {totals?.today_order_count ?? 0} 单</Text>
        </View>
      </View>

      <View className="mt-3 flex flex-row">
        <View className="mr-2 flex-1 rounded-2xl bg-[#fff3dc] p-3">
          <Text className="block text-xs text-[#765619]">推广销售额</Text>
          <Text className="mt-1 block text-xl font-bold text-[#202027]">¥{fmtMoney(totals?.order_amount)}</Text>
          <Text className="mt-1 block text-xs text-[#765619]">今日 ¥{fmtMoney(totals?.today_order_amount)}</Text>
        </View>
        <View className="ml-2 flex-1 rounded-2xl bg-[#fff3dc] p-3">
          <Text className="block text-xs text-[#765619]">佣金支出</Text>
          <Text className="mt-1 block text-xl font-bold text-[#202027]">¥{fmtMoney(totals?.commission_amount)}</Text>
          <Text className="mt-1 block text-xs text-[#765619]">今日 ¥{fmtMoney(totals?.today_commission_amount)}</Text>
        </View>
      </View>

      <Text className="mt-3 block text-xs text-[#77747d]">
        今日新增合伙人 {totals?.today_new_partner_count ?? 0} 人 · 有效合伙人 {totals?.active_partner_count ?? 0} 人
      </Text>
    </CardContent></Card>

    <Card className="mb-4 rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5">
      <Text className="block text-2xl font-bold text-[#202027]">合伙人推广明细</Text>
      <Text className="mt-1 block text-xs text-[#77747d]">按推广成交金额排序，可展开查看团队成员与业绩</Text>
      {partners.length === 0 ? (
        <Text className="mt-4 block text-xs text-[#77747d]">
          {overviewLoading ? '加载中…' : '还没有伙伴加入，把上面的门店码放到台卡或海报里，顾客扫码即可成为推广伙伴。'}
        </Text>
      ) : partners.map((partner) => (
        <View key={partner.user_id} className="mt-3 rounded-2xl bg-[#fff7f1] p-4">
          <View className="flex flex-row items-center justify-between">
            <Text className="block font-bold text-[#202027]">{partner.nick_name}</Text>
            <Text
              className="text-xs text-[#c08a5a]"
              onClick={() => setExpandedPartner(expandedPartner === partner.user_id ? '' : partner.user_id)}
            >
              团队 {partner.level2_count} 人{partner.level2_count > 0 ? (expandedPartner === partner.user_id ? ' 收起' : ' 展开') : ''}
            </Text>
          </View>
          <Text className="mt-1 block text-xs text-[#77747d]">
            加入 {formatDay(partner.joined_at)}{partner.is_active ? '' : ' · 已停用'}
          </Text>
          <View className="mt-3 flex flex-row">
            <View className="flex-1">
              <Text className="block text-xs text-[#77747d]">推广订单</Text>
              <Text className="mt-1 block font-bold text-[#202027]">{partner.order_count} 单</Text>
            </View>
            <View className="flex-1">
              <Text className="block text-xs text-[#77747d]">成交金额</Text>
              <Text className="mt-1 block font-bold text-[#202027]">¥{fmtMoney(partner.order_amount)}</Text>
            </View>
            <View className="flex-1">
              <Text className="block text-xs text-[#77747d]">佣金</Text>
              <Text className="mt-1 block font-bold text-[#202027]">¥{fmtMoney(partner.commission_amount)}</Text>
            </View>
          </View>
          <View className="mt-3 flex flex-row rounded-2xl bg-white p-3">
            <View className="flex-1">
              <Text className="block text-xs text-[#77747d]">团队业绩</Text>
              <Text className="mt-1 block text-sm font-bold text-[#202027]">
                {partner.level2_order_count} 单 · ¥{fmtMoney(partner.level2_order_amount)}
              </Text>
            </View>
            <View className="flex-1">
              <Text className="block text-xs text-[#77747d]">团队佣金</Text>
              <Text className="mt-1 block text-sm font-bold text-[#202027]">¥{fmtMoney(partner.level2_commission_amount)}</Text>
            </View>
          </View>
          {expandedPartner === partner.user_id && (partner.children?.length || 0) > 0 ? (
            <View className="mt-3 rounded-2xl bg-white p-3">
              <Text className="block text-xs text-[#77747d]">团队成员明细</Text>
              {(partner.children || []).map((child) => (
                <View key={child.user_id} className="mt-2 flex flex-row items-center justify-between">
                  <View style={{ flex: 1 }}>
                    <Text className="block text-sm text-[#202027]">{child.nick_name}</Text>
                    <Text className="mt-1 block text-xs text-[#a39c92]">加入 {formatDay(child.joined_at)}</Text>
                  </View>
                  <View>
                    <Text className="block text-xs text-[#202027] text-right">
                      {child.order_count} 单 · ¥{fmtMoney(child.order_amount)}
                    </Text>
                    <Text className="mt-1 block text-xs text-[#c08a5a] text-right">
                      佣金 ¥{fmtMoney(child.commission_amount)}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ))}
    </CardContent></Card>
    <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5">
      <Text className="block text-2xl font-bold text-[#202027]">门店合伙人码</Text>
      <Text className="mt-2 block text-sm text-[#77747d]">把这个码放在台卡或海报上，顾客扫码即可与本店建立带货关系。</Text>
      <View className="mt-4 rounded-2xl bg-[#fff7f1] p-4">
        <Text className="block text-sm text-[#77747d]">当前门店合伙人码</Text>
        <Text
          className="mt-2 block text-3xl font-bold text-[#202027]"
          userSelect
          onClick={() => { void copyCode() }}
        >
          {partnerCode || (qrLoading ? '生成中…' : '—')}
        </Text>
        <Text className="mt-2 block text-xs text-[#77747d]">顾客在「带货合伙人 → 绑定门店」里扫码或输入此码即可绑定，点击码可直接复制</Text>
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
