import { useCallback, useEffect, useState } from 'react'
import Taro, { useRouter } from '@tarojs/taro'
import { Image, Text, View } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import { ArrowUpRight, BadgePercent, ChevronDown, ChevronUp, Copy, Download, QrCode, RefreshCw, ShieldCheck, Sparkles, Store, UsersRound } from 'lucide-react-taro'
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
  const [minAmount, setMinAmount] = useState('0')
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
      setLevel1Rate(String(config.level1_rate ?? 8)); setLevel2Rate(String(config.level2_rate ?? 2)); setMinAmount(String(config.min_withdraw_amount ?? 0)); setSettlementDays(String(config.settlement_days ?? 7)); setEnabled(config.enabled !== false)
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

  return (
    <View className="partner-config-page min-h-screen overflow-hidden pb-10">
      <View className="relative overflow-hidden bg-[#171917] px-5 pb-16 pt-6">
        <View className="absolute -right-20 -top-24 h-64 w-64 rounded-full border border-[#34382f]" />
        <View className="absolute -right-8 -top-12 h-40 w-40 rounded-full border border-[#34382f]" />
        <View className="absolute bottom-8 right-8 h-3 w-3 rounded-full bg-[#dfff72]" />

        <View className="relative flex flex-row items-center justify-between">
          <Badge variant="outline" className="rounded-full border-[#454a3e] bg-transparent px-3 py-1 text-[#dfff72]">
            <Sparkles size={13} color="#dfff72" />
            <Text className="ml-2 text-xs font-semibold tracking-widest">PARTNER STUDIO</Text>
          </Badge>
          <View className="flex flex-row items-center rounded-full bg-[#292c25] px-3 py-2">
            <View className={`mr-2 h-2 w-2 rounded-full ${enabled ? 'bg-[#dfff72]' : 'bg-[#8b9084]'}`} />
            <Text className="text-xs text-white">{enabled ? '计划进行中' : '计划已暂停'}</Text>
          </View>
        </View>

        <View className="relative mt-8">
          <View className="flex flex-row items-center">
            <Store size={17} color="#aeb4a4" />
            <Text className="ml-2 text-sm text-[#aeb4a4]">{merchantName || '我的门店'}</Text>
          </View>
          <Text className="mt-4 block text-4xl font-black leading-tight tracking-tight text-white">带货增长</Text>
          <Text className="mt-1 block text-4xl font-black leading-tight tracking-tight text-[#dfff72]">控制台</Text>
          <Text className="mt-4 block max-w-xs text-sm leading-6 text-[#aeb4a4]">奖励规则、推广物料与团队业绩，都在这里清晰掌控。</Text>
        </View>
      </View>

      <Card className="relative z-10 mx-4 -mt-9 rounded-3xl border-0 bg-[#fbfcf8] shadow-lg">
        <CardContent className="p-5">
          <View className="flex flex-row items-center justify-between">
            <View>
              <Text className="block text-xs font-semibold tracking-widest text-[#858b7d]">OVERVIEW</Text>
              <Text className="mt-1 block text-xl font-bold text-[#171917]">推广概览</Text>
            </View>
            <Button
              variant="ghost"
              size="icon"
              className="h-10 w-10 rounded-full bg-[#eceee7] text-[#171917]"
              disabled={overviewLoading}
              onClick={() => { if (merchantId) { void loadOverview(merchantId, true) } }}
            >
              <RefreshCw size={17} color="#171917" className={overviewLoading ? 'partner-config-refreshing' : ''} />
            </Button>
          </View>
          <Text className="mt-2 block text-xs text-[#858b7d]">
            {overview ? `统计日期 ${overview.stat_date} · 每日更新` : '正在同步门店推广数据…'}
          </Text>

          <View className="mt-5 grid grid-cols-2 gap-3">
            <View className="rounded-3xl bg-[#171917] p-4">
              <View className="flex flex-row items-center justify-between">
                <Text className="text-xs text-[#b6bcae]">推广销售额</Text>
                <ArrowUpRight size={16} color="#dfff72" />
              </View>
              <Text className="mt-4 block text-2xl font-black tracking-tight text-white">¥{fmtMoney(totals?.order_amount)}</Text>
              <Text className="mt-2 block text-xs text-[#b6bcae]">今日 ¥{fmtMoney(totals?.today_order_amount)}</Text>
            </View>
            <View className="rounded-3xl bg-[#dfff72] p-4">
              <View className="flex flex-row items-center justify-between">
                <Text className="text-xs text-[#4d592d]">佣金支出</Text>
                <ArrowUpRight size={16} color="#171917" />
              </View>
              <Text className="mt-4 block text-2xl font-black tracking-tight text-[#171917]">¥{fmtMoney(totals?.commission_amount)}</Text>
              <Text className="mt-2 block text-xs text-[#4d592d]">今日 ¥{fmtMoney(totals?.today_commission_amount)}</Text>
            </View>
          </View>

          <View className="mt-3 grid grid-cols-2 gap-3">
            <View className="rounded-2xl border border-[#e4e7dd] bg-white p-4">
              <Text className="block text-xs text-[#858b7d]">推广合伙人</Text>
              <View className="mt-2 flex flex-row items-end justify-between">
                <Text className="text-2xl font-black text-[#171917]">{totals?.partner_count ?? 0}</Text>
                <Text className="pb-1 text-xs text-[#858b7d]">团队 {totals?.level2_count ?? 0} 人</Text>
              </View>
            </View>
            <View className="rounded-2xl border border-[#e4e7dd] bg-white p-4">
              <Text className="block text-xs text-[#858b7d]">推广订单</Text>
              <View className="mt-2 flex flex-row items-end justify-between">
                <Text className="text-2xl font-black text-[#171917]">{totals?.order_count ?? 0}</Text>
                <Text className="pb-1 text-xs text-[#858b7d]">今日 {totals?.today_order_count ?? 0} 单</Text>
              </View>
            </View>
          </View>
          <Text className="mt-4 block text-xs leading-5 text-[#858b7d]">
            今日新增 {totals?.today_new_partner_count ?? 0} 人 · 当前有效合伙人 {totals?.active_partner_count ?? 0} 人
          </Text>
        </CardContent>
      </Card>

      <View className="px-4 pt-8">
        <View className="flex flex-row items-end justify-between">
          <View>
            <Text className="block text-xs font-semibold tracking-widest text-[#858b7d]">PARTNER NETWORK</Text>
            <Text className="mt-1 block text-2xl font-black text-[#171917]">合伙人明细</Text>
          </View>
          <Badge className="border-transparent bg-[#e3e6dc] px-3 py-1 text-[#53594c]">{partners.length} 位伙伴</Badge>
        </View>
        <Text className="mt-2 block text-sm text-[#858b7d]">按成交金额排序，团队成员与业绩可展开查看。</Text>

        {partners.length === 0 ? (
          <Card className="mt-4 rounded-3xl border border-[#e3e6dc] bg-white shadow-none">
            <CardContent className="flex flex-col items-center px-6 py-10 text-center">
              <View className="flex h-16 w-16 items-center justify-center rounded-full bg-[#eff2e8]">
                <UsersRound size={28} color="#69725c" />
              </View>
              <Text className="mt-4 block text-lg font-bold text-[#171917]">{overviewLoading ? '正在加载伙伴…' : '等待第一位伙伴加入'}</Text>
              <Text className="mt-2 block text-sm leading-6 text-[#858b7d]">把门店码放到台卡或海报里，顾客扫码即可成为推广伙伴。</Text>
            </CardContent>
          </Card>
        ) : partners.map((partner) => (
          <Card key={partner.user_id} className="mt-4 overflow-hidden rounded-3xl border border-[#e3e6dc] bg-white shadow-none">
            <CardContent className="p-5">
              <View className="flex flex-row items-center">
                <Avatar className="h-12 w-12 rounded-2xl bg-[#eff2e8]">
                  <AvatarImage src={partner.avatar_url} mode="aspectFill" />
                  <AvatarFallback className="rounded-2xl bg-[#eff2e8] text-lg font-bold text-[#69725c]">
                    <Text>{partner.nick_name?.slice(0, 1) || '友'}</Text>
                  </AvatarFallback>
                </Avatar>
                <View className="ml-3 flex-1">
                  <View className="flex flex-row items-center">
                    <Text className="mr-2 max-w-xs truncate text-base font-bold text-[#171917]">{partner.nick_name}</Text>
                    {!partner.is_active ? <Badge className="border-transparent bg-[#eceee7] px-2 py-0 text-xs text-[#858b7d]">已停用</Badge> : null}
                  </View>
                  <Text className="mt-1 block text-xs text-[#858b7d]">加入于 {formatDay(partner.joined_at)}</Text>
                </View>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 rounded-full bg-[#f0f2eb] px-3 text-xs text-[#53594c]"
                  onClick={() => setExpandedPartner(expandedPartner === partner.user_id ? '' : partner.user_id)}
                >
                  <Text>团队 {partner.level2_count} 人</Text>
                  {partner.level2_count > 0 ? (expandedPartner === partner.user_id ? <ChevronUp size={14} color="#53594c" /> : <ChevronDown size={14} color="#53594c" />) : null}
                </Button>
              </View>

              <View className="mt-5 grid grid-cols-3 rounded-2xl bg-[#f5f6f2] px-2 py-4">
                <View className="px-2">
                  <Text className="block text-xs text-[#858b7d]">推广订单</Text>
                  <Text className="mt-2 block text-base font-bold text-[#171917]">{partner.order_count} 单</Text>
                </View>
                <View className="border-l border-[#e1e5da] px-3">
                  <Text className="block text-xs text-[#858b7d]">成交金额</Text>
                  <Text className="mt-2 block text-base font-bold text-[#171917]">¥{fmtMoney(partner.order_amount)}</Text>
                </View>
                <View className="border-l border-[#e1e5da] px-3">
                  <Text className="block text-xs text-[#858b7d]">直接佣金</Text>
                  <Text className="mt-2 block text-base font-bold text-[#171917]">¥{fmtMoney(partner.commission_amount)}</Text>
                </View>
              </View>

              <View className="mt-3 flex flex-row items-center justify-between rounded-2xl bg-[#171917] p-4">
                <View>
                  <Text className="block text-xs text-[#aeb4a4]">团队业绩</Text>
                  <Text className="mt-2 block text-sm font-bold text-white">{partner.level2_order_count} 单 · ¥{fmtMoney(partner.level2_order_amount)}</Text>
                </View>
                <View className="items-end">
                  <Text className="block text-right text-xs text-[#aeb4a4]">团队佣金</Text>
                  <Text className="mt-2 block text-right text-sm font-bold text-[#dfff72]">¥{fmtMoney(partner.level2_commission_amount)}</Text>
                </View>
              </View>

              {expandedPartner === partner.user_id && (partner.children?.length || 0) > 0 ? (
                <View className="mt-4 rounded-2xl border border-[#e3e6dc] p-4">
                  <Text className="block text-xs font-semibold tracking-wider text-[#858b7d]">TEAM MEMBERS · 团队成员</Text>
                  {(partner.children || []).map((child) => (
                    <View key={child.user_id} className="mt-4 flex flex-row items-center justify-between border-t border-[#eef0e9] pt-4">
                      <View className="flex-1">
                        <Text className="block text-sm font-semibold text-[#171917]">{child.nick_name}</Text>
                        <Text className="mt-1 block text-xs text-[#92988a]">加入 {formatDay(child.joined_at)}</Text>
                      </View>
                      <View>
                        <Text className="block text-right text-xs font-semibold text-[#171917]">{child.order_count} 单 · ¥{fmtMoney(child.order_amount)}</Text>
                        <Text className="mt-1 block text-right text-xs text-[#69725c]">佣金 ¥{fmtMoney(child.commission_amount)}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </View>

      <View className="px-4 pt-8">
        <Text className="block text-xs font-semibold tracking-widest text-[#858b7d]">SHARE TOOLKIT</Text>
        <Text className="mt-1 block text-2xl font-black text-[#171917]">推广物料</Text>
        <Text className="mt-2 block text-sm text-[#858b7d]">一个门店码，连接每一位新的带货伙伴。</Text>

        <Card className="mt-4 overflow-hidden rounded-3xl border-0 bg-[#171917] shadow-lg">
          <CardContent className="p-5">
            <View className="flex flex-row items-center justify-between">
              <View className="flex flex-row items-center">
                <QrCode size={18} color="#dfff72" />
                <Text className="ml-2 text-sm font-semibold text-white">门店合伙人码</Text>
              </View>
              <Text className="text-xs text-[#8f9687]">点击码即可复制</Text>
            </View>
            <View className="mt-5 rounded-3xl border border-[#3c4136] bg-[#22251f] px-5 py-6" onClick={() => { void copyCode() }}>
              <Text className="block text-xs tracking-widest text-[#8f9687]">INVITATION CODE</Text>
              <Text className="partner-config-code mt-3 block text-3xl font-black text-[#dfff72]" userSelect>
                {partnerCode || (qrLoading ? '生成中…' : '—')}
              </Text>
              <Text className="mt-3 block text-xs leading-5 text-[#aeb4a4]">扫码或在「带货合伙人 → 绑定门店」中输入此码。</Text>
            </View>

            {qrCodeUrl ? (
              <View className="mt-4 flex flex-col items-center rounded-3xl bg-[#f3f4ef] px-5 py-6">
                <View className="rounded-3xl bg-white p-4 shadow-sm">
                  <Image src={qrCodeUrl} className="h-44 w-44 rounded-2xl bg-white" mode="aspectFit" />
                </View>
                <Text className="mt-4 block text-sm font-semibold text-[#171917]">微信扫码，直达门店绑定页</Text>
                <Text className="mt-1 block text-xs text-[#858b7d]">适合放置在收银台、台卡与社群海报</Text>
              </View>
            ) : null}

            <View className="mt-5 flex flex-col gap-3">
              <Button className="h-12 w-full rounded-2xl bg-[#dfff72] text-base font-bold text-[#171917]" disabled={qrLoading} onClick={openPoster}>
                <Download size={18} color="#171917" />
                <Text>保存推广海报</Text>
              </Button>
              <Button variant="outline" className="h-12 w-full rounded-2xl border-[#454a3e] bg-transparent text-white" disabled={qrLoading} onClick={copyCode}>
                <Copy size={17} color="#ffffff" />
                <Text>{qrLoading ? '生成中…' : '复制合伙人码'}</Text>
              </Button>
            </View>
            {!merchantId ? <Text className="mt-4 block text-xs leading-5 text-[#ffb4a8]">未获取到门店信息，请从「门店管理 → 营销模块管理 → 门店带货合伙人」重新进入。</Text> : null}
          </CardContent>
        </Card>
      </View>

      <View className="px-4 pt-8">
        <Text className="block text-xs font-semibold tracking-widest text-[#858b7d]">REWARD RULES</Text>
        <Text className="mt-1 block text-2xl font-black text-[#171917]">奖励规则</Text>
        <Text className="mt-2 block text-sm text-[#858b7d]">为本店设置独立的两层关系链与结算标准。</Text>

        <Card className="mt-4 rounded-3xl border border-[#e3e6dc] bg-white shadow-none">
          <CardContent className="p-5">
            <View className="flex flex-row items-center justify-between rounded-3xl bg-[#f1f3ec] p-4">
              <View className="flex-1 pr-4">
                <Text className="block text-base font-bold text-[#171917]">开启门店带货</Text>
                <Text className="mt-1 block text-xs leading-5 text-[#858b7d]">关闭后不再产生新的门店奖励</Text>
              </View>
              <Switch checked={enabled} onCheckedChange={setEnabled} className={enabled ? 'bg-[#a8cf48]' : 'bg-[#cdd2c5]'} />
            </View>

            <View className="mt-7 flex flex-row items-center">
              <View className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eff5df]">
                <BadgePercent size={18} color="#617432" />
              </View>
              <View className="ml-3">
                <Text className="block text-base font-bold text-[#171917]">分享奖励比例</Text>
                <Text className="mt-1 block text-xs text-[#858b7d]">按实际订单金额计算</Text>
              </View>
            </View>
            <View className="mt-4 grid grid-cols-2 gap-3">
              <View className="rounded-2xl bg-[#f5f6f2] p-4">
                <Label className="block text-xs font-medium text-[#69705f]">直接分享奖励</Label>
                <View className="mt-3 flex flex-row items-end border-b border-[#d9ded1] pb-2">
                  <Input className="partner-config-input flex-1" type="digit" value={level1Rate} onInput={(event) => setLevel1Rate(event.detail.value)} />
                  <Text className="pb-1 text-sm font-semibold text-[#858b7d]">%</Text>
                </View>
              </View>
              <View className="rounded-2xl bg-[#f5f6f2] p-4">
                <Label className="block text-xs font-medium text-[#69705f]">二层好友奖励</Label>
                <View className="mt-3 flex flex-row items-end border-b border-[#d9ded1] pb-2">
                  <Input className="partner-config-input flex-1" type="digit" value={level2Rate} onInput={(event) => setLevel2Rate(event.detail.value)} />
                  <Text className="pb-1 text-sm font-semibold text-[#858b7d]">%</Text>
                </View>
              </View>
            </View>

            <View className="mt-5 rounded-3xl bg-[#eff5df] p-4">
              <View className="flex flex-row items-end justify-between">
                <View>
                  <Text className="block text-xs text-[#69705f]">当前两层比例合计</Text>
                  <Text className="mt-2 block text-2xl font-black text-[#171917]">{Number(level1Rate || 0) + Number(level2Rate || 0)}%</Text>
                </View>
                <Badge className="border-transparent bg-[#dce8bd] px-3 py-1 text-[#53642e]">建议不超过 50%</Badge>
              </View>
            </View>

            <View className="mt-7 flex flex-row items-center">
              <View className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eff2e8]">
                <ShieldCheck size={18} color="#69725c" />
              </View>
              <View className="ml-3">
                <Text className="block text-base font-bold text-[#171917]">提现与结算</Text>
                <Text className="mt-1 block text-xs text-[#858b7d]">奖励经售后观察期后解冻</Text>
              </View>
            </View>
            <View className="mt-4 grid grid-cols-2 gap-3">
              <View className="rounded-2xl bg-[#f5f6f2] p-4">
                <Label className="block text-xs font-medium text-[#69705f]">最低提现金额</Label>
                <View className="mt-3 flex flex-row items-end border-b border-[#d9ded1] pb-2">
                  <Input className="partner-config-input flex-1" type="digit" value={minAmount} onInput={(event) => setMinAmount(event.detail.value)} />
                  <Text className="pb-1 text-sm font-semibold text-[#858b7d]">元</Text>
                </View>
              </View>
              <View className="rounded-2xl bg-[#f5f6f2] p-4">
                <Label className="block text-xs font-medium text-[#69705f]">售后观察期</Label>
                <View className="mt-3 flex flex-row items-end border-b border-[#d9ded1] pb-2">
                  <Input className="partner-config-input flex-1" type="number" value={settlementDays} onInput={(event) => setSettlementDays(event.detail.value)} />
                  <Text className="pb-1 text-sm font-semibold text-[#858b7d]">天</Text>
                </View>
              </View>
            </View>

            <Button className="mt-7 h-14 w-full rounded-2xl bg-[#171917] text-base font-bold text-white" disabled={loading} onClick={save}>
              <Text>{loading ? '保存中…' : '保存配置'}</Text>
              {!loading ? <ArrowUpRight size={19} color="#dfff72" /> : null}
            </Button>
            <Text className="mt-3 block text-center text-xs leading-5 text-[#92988a]">保存后新规则立即生效，历史订单与已产生奖励不受影响。</Text>
          </CardContent>
        </Card>
      </View>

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
  )
}
