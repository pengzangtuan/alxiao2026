import { useCallback, useEffect, useState } from 'react'
import Taro, { useDidShow, useLoad, useShareAppMessage } from '@tarojs/taro'
import { Image, ScrollView, Text, View } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Network } from '@/network'
import { PopAlert } from '@/components/pop-alert'
import { ChevronRight, Copy, Gift, ImagePlus, LoaderCircle, RefreshCw, ScanLine, Share2, Store, Trash2, WalletCards, X } from 'lucide-react-taro'
import { copyText } from '@/lib/clipboard'
import { chooseImageH5, ensurePrivacyAuthorized, isMiniAppEnv, uploadLocalImage } from '@/lib/upload-image'
import { goLoginPage } from '@/utils/login-redirect'
import './index.css'

type TabKey = 'partner' | 'stores' | 'share' | 'rewards' | 'withdraw'

type StoreItem = {
  id: string
  merchant_id: number
  merchant_name: string
  merchant_address: string
  merchant_logo: string
  invite_code: string
  status: string
  joined_at: string
  enabled: boolean
  level1_rate: number
  level2_rate: number
}

type Summary = {
  total_amount: number
  available_amount: number
  frozen_amount: number
  withdrawn_amount: number
  withdrawing_amount: number
}

type ShareCard = {
  merchant_id: number
  merchant_name: string
  merchant_address: string
  merchant_logo: string
  invite_code: string
  bound: boolean
  share_title: string
  share_desc: string
  share_text: string
}

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'partner', label: '带货合伙人' },
  { key: 'stores', label: '绑定门店' },
  { key: 'share', label: '分享与圈子' },
  { key: 'rewards', label: '带货奖励' },
  { key: 'withdraw', label: '申请收米' },
]

const API = '/api/distribution/store'

export default function StorePartnerPage() {
  const [activeTab, setActiveTab] = useState<TabKey>('partner')
  const [userId, setUserId] = useState('')
  const [stores, setStores] = useState<StoreItem[]>([])
  const [selectedMerchantId, setSelectedMerchantId] = useState<number | null>(null)
  const [summary, setSummary] = useState<Summary>({ total_amount: 0, available_amount: 0, frozen_amount: 0, withdrawn_amount: 0, withdrawing_amount: 0 })
  const [shareCard, setShareCard] = useState<ShareCard | null>(null)
  const [circle, setCircle] = useState<{ level1_count: number; level2_count: number; invite_code: string; merchant_name: string } | null>(null)
  const [amount, setAmount] = useState('')
  const [accountId, setAccountId] = useState('')
  const [accountType, setAccountType] = useState<'wechat_qr' | 'bank_card'>('wechat_qr')
  const [accountName, setAccountName] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [qrCodeUrl, setQrCodeUrl] = useState('')
  const [qrUploading, setQrUploading] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [bindCode, setBindCode] = useState('')
  const [showBindPanel, setShowBindPanel] = useState(false)
  const [bindPreviewMerchant, setBindPreviewMerchant] = useState<{ merchant_id: number; merchant_name: string; merchant_address?: string; code_type?: string; inviter_name?: string } | null>(null)

  const loadStores = useCallback(async (uid: string) => {
    const res = await Network.request({ url: `${API}/my/${uid}/stores`, method: 'GET' })
    console.log('[StorePartner] stores response', res)
    const nextStores = (res?.data?.data || []) as StoreItem[]
    setStores(nextStores)
    setSelectedMerchantId((current) => current || nextStores[0]?.merchant_id || null)
    return nextStores
  }, [])

  const loadSummary = useCallback(async (uid: string) => {
    const res = await Network.request({ url: `${API}/my/${uid}/rewards-summary`, method: 'GET' })
    console.log('[StorePartner] summary response', res)
    setSummary(res?.data?.data || { total_amount: 0, available_amount: 0, frozen_amount: 0, withdrawn_amount: 0, withdrawing_amount: 0 })
  }, [])

  /** 读取已保存的收款方式，回填表单（含已上传的收款二维码图片） */
  const loadPayoutAccount = useCallback(async (uid: string) => {
    try {
      const res = await Network.request({ url: `${API}/my/${uid}/payout-accounts`, method: 'GET' })
      console.log('[StorePartner] payout accounts response', res?.data?.data)
      const list = (res?.data?.data || []) as Array<{
        id?: string
        account_type?: string
        account_name?: string
        account_number?: string
        qr_code_url?: string
      }>
      const latest = list[0]
      if (!latest) return
      setAccountId(latest.id || '')
      setAccountType(latest.account_type === 'bank_card' ? 'bank_card' : 'wechat_qr')
      setAccountName(latest.account_name || '')
      setAccountNumber(latest.account_number || '')
      setQrCodeUrl(latest.qr_code_url || '')
    } catch (error) {
      console.warn('[StorePartner] load payout account failed', error)
    }
  }, [])

  const loadShareAndCircle = useCallback(async (uid: string, merchantId: number) => {    const [shareRes, circleRes] = await Promise.all([
      Network.request({ url: `${API}/my/${uid}/share-card?merchant_id=${merchantId}`, method: 'GET' }),
      Network.request({ url: `${API}/my/${uid}/circle?merchant_id=${merchantId}`, method: 'GET' }),
    ])
    console.log('[StorePartner] share response', shareRes)
    console.log('[StorePartner] circle response', circleRes)
    setShareCard(shareRes?.data?.data || null)
    setCircle(circleRes?.data?.data || null)
  }, [])

  const loadPage = useCallback(async () => {
    const storedUserId = Taro.getStorageSync('user_id') || Taro.getStorageSync('userId') || ''
    if (!storedUserId) {
      setUserId('')
      return
    }
    setUserId(String(storedUserId))
    setLoading(true)
    try {
      const nextStores = await loadStores(String(storedUserId))
      await loadSummary(String(storedUserId))
      await loadPayoutAccount(String(storedUserId))
      const merchantId = selectedMerchantId || nextStores[0]?.merchant_id
      if (merchantId) await loadShareAndCircle(String(storedUserId), merchantId)
    } catch (error) {
      console.error('[StorePartner] load error', error)
    } finally {
      setLoading(false)
    }
  }, [loadShareAndCircle, loadPayoutAccount, loadStores, loadSummary, selectedMerchantId])

  useEffect(() => {
    loadPage()
  }, [loadPage])

  useDidShow(() => {
    loadPage()
  })

  /**
   * 扫码 / 分享进入时自动带码：支持 partner_code（门店合伙人码）、invite_code（用户邀请码）、
   * merchant_id（门店维度直绑）以及 scene（微信太阳码短码中转）。
   */
  useLoad((options: Record<string, string>) => {
    console.log('[StorePartner] page options', options)
    const scene = options?.scene ? decodeURIComponent(options.scene) : ''
    // 太阳码 scene 有两种形态：a) 10 位短码；b) partner_code=xxx&merchant_id=1（直达参数）
    const sceneParams: Record<string, string> = {}
    if (scene && scene.includes('=')) {
      scene.split('&').forEach((pair) => {
        const [key, value] = pair.split('=')
        if (key && value) sceneParams[key] = value
      })
    }
    const directCode =
      options?.partner_code || sceneParams.partner_code ||
      options?.invite_code || sceneParams.invite_code ||
      options?.code || ''
    const merchantIdFromScene = Number(options?.merchant_id || sceneParams.merchant_id || 0)
    if (merchantIdFromScene > 0) setSelectedMerchantId(merchantIdFromScene)
    if (!directCode && !(scene && !scene.includes('='))) return
    setActiveTab('stores')
    setShowBindPanel(true)
    const storedUserId = Taro.getStorageSync('user_id') || Taro.getStorageSync('userId') || ''
    if (!storedUserId) {
      if (directCode) previewBindCode(String(directCode))
      return
    }
    setUserId(String(storedUserId))
    if (directCode) {
      previewBindCode(String(directCode))
      return
    }
    // 短码（旧太阳码 scene）需先解析成真实参数
    Network.request({ url: `/api/share/resolve/${encodeURIComponent(scene)}`, method: 'GET' })
      .then((res) => {
        const params = res?.data?.data?.params || {}
        const code = params.partner_code || params.invite_code || ''
        if (params.merchant_id) setSelectedMerchantId(Number(params.merchant_id) || null)
        if (code) previewBindCode(String(code))
      })
      .catch((error) => console.error('[StorePartner] resolve scene error', error))
  })

  useEffect(() => {
    if (userId && selectedMerchantId) loadShareAndCircle(userId, selectedMerchantId)
  }, [loadShareAndCircle, selectedMerchantId, userId])

  useShareAppMessage(() => ({
    title: shareCard?.share_title || '发现附近好店，点开看看',
    path: `/pages/store-partner/index?merchant_id=${shareCard?.merchant_id || selectedMerchantId || ''}&invite_code=${shareCard?.invite_code || ''}`,
  }))

  const progress = Math.min(100, summary.total_amount > 0 ? (summary.available_amount / summary.total_amount) * 100 : 0)

  const requireLogin = () => {
    if (userId) return true
    PopAlert.confirm({
      title: '先登录再加入',
      content: '登录后才能绑定门店、分享活动和查看带货奖励。',
      confirmText: '去登录',
      cancelText: '先看看',
      onConfirm: () => goLoginPage(),
    })
    return false
  }

  const handleCopy = async (text: string, title: string) => {
    if (!text) return
    const copied = await copyText(text)
    Taro.showToast({ title: copied ? title : '复制失败，请手动长按复制', icon: copied ? 'success' : 'none' })
  }

  /** 统一预览：门店合伙人码与用户邀请码走同一入口 */
  const previewBindCode = async (rawCode: string) => {
    const code = rawCode.trim().replace(/\s+/g, '').toUpperCase()
    if (!code) {
      PopAlert.show({ title: '绑定码不能为空', content: '扫码或输入门店合伙人码都能建立关系。', type: 'info' })
      return
    }
    try {
      setLoading(true)
      const preview = await Network.request({ url: `${API}/preview?code=${encodeURIComponent(code)}`, method: 'GET' })
      console.log('[StorePartner] preview status =', preview?.statusCode, 'body =', preview?.data)
      const merchant = preview?.data?.data
      const status = preview?.statusCode
      if (status !== 200) {
        console.error('[StorePartner] preview failed', status, preview?.data)
        const serverMsg = (preview?.data as any)?.message || (preview?.data as any)?.msg || ''
        // 400/404：绑定码本身无效；5xx / 无状态码：才是服务或网络异常
        if (status === 400 || status === 404) {
          PopAlert.show({
            title: '绑定码无效或已失效',
            content: serverMsg || '检查一下码是否输全，或直接扫海报上的二维码。',
            type: 'error',
          })
          return
        }
        if (status === undefined || status === null || status >= 500) {
          PopAlert.show({
            title: '服务开小差了',
            content: '没能连上服务器，稍后再试一次；也可以直接扫海报二维码绑定。',
            type: 'error',
          })
          return
        }
        PopAlert.show({ title: '暂时没能绑定', content: serverMsg || '请稍后再试一次。', type: 'error' })
        return
      }
      if (!merchant?.merchant_id) {
        PopAlert.show({ title: '没找到这家门店', content: '绑定码可能已失效，检查后再试一次。', type: 'error' })
        return
      }
      if (merchant.enabled === false) {
        PopAlert.show({ title: '这家店暂未开启', content: '门店还没开启带货合伙人，先看看别家吧。', type: 'info' })
        return
      }
      setBindCode(code)
      setBindPreviewMerchant(merchant)
    } catch (error) {
      console.error('[StorePartner] preview error', error)
      const errMsg = String((error as any)?.errMsg || (error as any)?.message || '')
      // 只有真正没连上服务器才是网络问题，其余是业务/参数问题
      const isNetwork = /fail|timeout|network|abort/i.test(errMsg)
      PopAlert.show({
        title: isNetwork ? '网络不太顺畅' : '没找到这家门店',
        content: isNetwork ? '检查网络后再试一次；也可以直接扫海报二维码绑定。' : errMsg || '绑定码可能已失效，检查后再试一次。',
        type: 'error',
      })
    } finally {
      setLoading(false)
    }
  }

  const handleBindByCode = () => {
    if (!requireLogin()) return
    previewBindCode(bindCode)
  }

  /** 短码解析：把海报太阳码里的 scene 短码还原出门店合伙人码 */
  const resolveSceneCode = async (scene: string): Promise<string> => {
    try {
      const res = await Network.request({ url: `/api/share/resolve/${encodeURIComponent(scene)}`, method: 'GET' })
      console.log('[StorePartner] resolve scene status =', res?.statusCode, 'body =', res?.data)
      const params = (res?.data as any)?.data?.params || {}
      return String(params.partner_code || params.invite_code || params.code || '')
    } catch (error) {
      console.warn('[StorePartner] resolve scene error', error)
      return ''
    }
  }

  /** 扫码绑定：支持门店合伙人码、分享链接、海报太阳码（scene 短码） */
  const handleScanBind = async () => {
    if (!requireLogin()) return
    let scan: any = null
    try {
      // wxCode 用于识别小程序码（海报里的太阳码），qrCode 用于识别普通二维码
      scan = await Taro.scanCode({ scanType: ['qrCode', 'wxCode'], onlyFromCamera: false } as any)
    } catch (error: any) {
      const errMsg = String(error?.errMsg || '')
      if (errMsg.includes('cancel')) return // 用户主动取消，不打扰
      console.error('[StorePartner] scan error', error)
      PopAlert.show({
        title: '没扫到二维码',
        content: '可以点相册选海报图片识别，或直接输入门店合伙人码绑定。',
        type: 'info',
      })
      return
    }
    console.log('[StorePartner] scan result', scan)
    const raw = String(scan?.result || scan?.path || '').trim()
    if (!raw) {
      PopAlert.show({
        title: '没扫到内容',
        content: '换个角度再试一次，或直接输入门店合伙人码绑定。',
        type: 'info',
      })
      return
    }

    let code = ''
    // 1) 链接 / 小程序路径中直接带参
    const matched = raw.match(/(?:partner_code|invite_code|code)=([^&#]+)/)
    if (matched?.[1]) code = decodeURIComponent(matched[1])
    // 2) 海报太阳码：scene 短码需解析成真实码
    if (!code) {
      const sceneMatched = raw.match(/scene=([^&#]+)/)
      if (sceneMatched?.[1]) {
        const scene = decodeURIComponent(sceneMatched[1])
        code = (await resolveSceneCode(scene)) || scene
      }
    }
    // 3) 纯码文本
    if (!code && /^[A-Za-z0-9_-]{4,32}$/.test(raw)) code = raw

    if (!code) {
      PopAlert.show({
        title: '这不是门店合伙人码',
        content: '请扫描门店台卡或海报上的二维码，也可以直接输入门店合伙人码。',
        type: 'info',
      })
      return
    }
    setShowBindPanel(true)
    setBindCode(code)
    await previewBindCode(code)
  }

  const confirmBind = async () => {
    if (!bindPreviewMerchant) return
    try {
      setLoading(true)
      const res = await Network.request({ url: `${API}/bind-by-code`, method: 'POST', data: { user_id: userId, code: bindCode.trim() } })
      console.log('[StorePartner] bind status =', res?.statusCode, 'body =', res?.data)
      if (res?.statusCode !== 200) {
        const bindMsg = (res?.data as any)?.message || (res?.data as any)?.msg || ''
        PopAlert.show({ title: '绑定没成功', content: bindMsg || '绑定码可能已失效，检查后再试一次。', type: 'error' })
        return
      }
      const created = res?.data?.data || {}
      const alreadyBound = created.already_bound === true
      const targetMerchantId = Number(created.merchant_id || bindPreviewMerchant?.merchant_id || 0)
      setBindPreviewMerchant(null)
      setShowBindPanel(false)
      setBindCode('')
      // 回查校验：只有真的能在已绑定列表里查到，才算绑定成功，避免「假成功」
      const nextStores = await loadStores(userId)
      const hit = targetMerchantId > 0 && nextStores.some((item) => Number(item.merchant_id) === targetMerchantId)
      if (!hit) {
        console.warn('[StorePartner] bind not persisted', created)
        PopAlert.show({
          title: '绑定结果待确认',
          content: '服务器还没返回这家门店的绑定记录，请点「刷新」或稍后重试。',
          type: 'error',
        })
        return
      }
      Taro.showToast({ title: alreadyBound ? '这家店已经绑过啦' : '门店绑定成功', icon: 'success' })
      await loadPage()
    } catch (error) {
      console.error('[StorePartner] bind error', error)
      PopAlert.show({ title: '绑定没成功', content: '绑定码可能已失效，检查后再试一次。', type: 'error' })
    } finally {
      setLoading(false)
    }
  }

  /** 上传微信收款二维码图片：小程序走 chooseMedia + 七牛直传，H5 走 input[file] + 直传 */
  const handleChooseQrCode = async () => {
    if (qrUploading) return
    setQrUploading(true)
    try {
      let url: string | null = null
      if (isMiniAppEnv()) {
        await ensurePrivacyAuthorized()
        const choose = await Taro.chooseMedia({
          count: 1,
          mediaType: ['image'],
          sizeType: ['compressed'],
          sourceType: ['album', 'camera'],
        })
        console.log('[StorePartner] 选择收款二维码:', choose.tempFiles?.[0]?.tempFilePath)
        const path = choose.tempFiles?.[0]?.tempFilePath
        if (path) url = await uploadLocalImage(path)
      } else {
        const picked = await chooseImageH5()
        console.log('[StorePartner] 选择收款二维码(H5):', picked?.file?.name)
        if (picked) url = await uploadLocalImage(picked.localUrl, picked.file)
      }
      if (url) {
        setQrCodeUrl(url)
        Taro.showToast({ title: '二维码已上传', icon: 'success' })
      }
    } catch (error: any) {
      const errMsg = String(error?.errMsg || error?.message || '')
      // 用户取消选择不提示
      if (!/cancel|取消/i.test(errMsg)) {
        console.error('[StorePartner] 上传收款二维码失败:', errMsg)
        PopAlert.show({ title: '上传失败', content: '二维码图片上传失败，请检查网络后重试。', type: 'error' })
      }
    } finally {
      setQrUploading(false)
    }
  }

  const handleSaveAccount = async () => {
    if (!requireLogin()) return
    if (!accountName.trim()) {
      PopAlert.show({ title: '还差一步', content: '请先填写收款人姓名。', type: 'error' })
      return
    }
    if (accountType === 'bank_card') {
      if (!accountNumber.trim()) {
        PopAlert.show({ title: '还差一步', content: '请先填写银行卡号。', type: 'error' })
        return
      }
    } else {
      if (!qrCodeUrl) {
        PopAlert.show({ title: '还差一步', content: '请先上传微信收款二维码图片。', type: 'error' })
        return
      }
      if (!confirmed) {
        PopAlert.show({ title: '还差一步', content: '请勾选「我确认二维码清晰、有效且可正常收款」。', type: 'error' })
        return
      }
    }
    try {
      const res = await Network.request({
        url: `${API}/my/${userId}/payout-accounts`,
        method: 'POST',
        data: { account_type: accountType, account_name: accountName, account_number: accountNumber, qr_code_url: qrCodeUrl, confirmed },
      })
      console.log('[StorePartner] save account response', res)
      setAccountId(res?.data?.data?.id || accountId)
      Taro.showToast({ title: '收款方式已保存', icon: 'success' })
    } catch (error) {
      console.error('[StorePartner] save account error', error)
      PopAlert.show({ title: '还差一步', content: '把收款信息填完整，再保存哦。', type: 'error' })
    }
  }

  const handleWithdraw = async () => {
    if (!requireLogin()) return
    try {
      const res = await Network.request({ url: `${API}/my/${userId}/withdrawals`, method: 'POST', data: { amount: Number(amount), account_id: accountId } })
      console.log('[StorePartner] withdrawal response', res)
      Taro.showToast({ title: '申请已提交', icon: 'success' })
      setAmount('')
      await loadSummary(userId)
    } catch (error) {
      console.error('[StorePartner] withdrawal error', error)
      PopAlert.show({ title: '暂时提不了', content: '检查可提现余额和收款方式，确认无误后重新提交。', type: 'error' })
    }
  }

  const renderPartner = () => (
    <View className="space-y-4">
      <Card className="overflow-hidden rounded-3xl border border-[#eee9e1] bg-white shadow-sm">
        <CardContent className="p-0">
          <View className="relative overflow-hidden rounded-t-3xl bg-[#242226] p-6">
            <View className="absolute -right-10 -top-10 h-40 w-40 rounded-full border-[20rpx] border-[#3b3940]" />
            <Text className="block text-sm font-semibold text-[#ffb09b]">本月带货奖励</Text>
            <Text className="mt-3 block text-4xl font-bold text-white">¥ {summary.total_amount.toFixed(2)}</Text>
            <Text className="mt-2 block text-sm text-[#c9c6ce]">可提现 ¥ {summary.available_amount.toFixed(2)} · 观察期 ¥ {summary.frozen_amount.toFixed(2)}</Text>
          </View>
          <View className="grid grid-cols-2 gap-3 p-4">
            <View className="rounded-2xl border border-[#eee9e1] p-4"><Text className="block text-2xl font-bold text-[#202027]">¥ {summary.available_amount.toFixed(2)}</Text><Text className="mt-1 block text-sm text-[#77747d]">可提现</Text></View>
            <View className="rounded-2xl border border-[#eee9e1] p-4"><Text className="block text-2xl font-bold text-[#202027]">¥ {summary.frozen_amount.toFixed(2)}</Text><Text className="mt-1 block text-sm text-[#77747d]">售后观察期</Text></View>
          </View>
        </CardContent>
      </Card>
      <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm">
        <CardContent className="p-5">
          <View className="flex items-center justify-between"><Text className="text-xl font-bold text-[#202027]">我的带货等级</Text><Text className="rounded-full bg-[#fff0eb] px-3 py-2 text-sm font-semibold text-[#b84b35]">新星 Lv.2</Text></View>
          <View className="mt-5 partner-progress-track"><View className="partner-progress-fill" style={{ width: `${progress}%` }} /></View>
          <View className="mt-2 flex items-center justify-between"><Text className="text-sm text-[#77747d]">累计有效成交 ¥ {summary.total_amount.toFixed(2)}</Text><Text className="text-sm text-[#77747d]">分享越多，奖励越稳</Text></View>
        </CardContent>
      </Card>
      <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm">
        <CardContent className="p-5"><View className="flex items-center justify-between"><Text className="text-xl font-bold text-[#202027]">我绑定的门店</Text><Text className="text-sm font-semibold text-[#d5543f]" onClick={() => setActiveTab('stores')}>查看全部 <ChevronRight size={16} color="#d5543f" /></Text></View>
          {stores.slice(0, 2).map((store) => <View key={store.id} className="mt-4 flex items-center justify-between border-b border-[#eee9e1] pb-4"><View className="flex items-center gap-3"><View className="rounded-2xl bg-[#fff0eb] p-3"><Store size={24} color="#ff5a52" /></View><View><Text className="block font-bold text-[#202027]">{store.merchant_name}</Text><Text className="mt-1 block text-sm text-[#77747d]">带货比例 {store.level1_rate}% · {store.enabled ? '进行中' : '暂未开启'}</Text></View></View><Text className="rounded-full bg-[#e8f7f0] px-3 py-2 text-sm font-semibold text-[#16805d]">{store.enabled ? '进行中' : '未开启'}</Text></View>)}
          <Button className="mt-4 w-full rounded-2xl border border-[#e6e1d9] bg-white text-[#202027]" onClick={() => { setBindPreviewMerchant(null); setShowBindPanel(true) }}>＋ 再绑定一家店</Button>
        </CardContent>
      </Card>
    </View>
  )

  const renderStores = () => (
    <View className="space-y-4">
      <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="mt-5 block text-2xl font-bold text-[#202027]">绑定门店</Text><Text className="mt-2 block text-sm text-[#77747d]">一店一条关系链，可绑定多家门店，互不影响。扫门店合伙人码、从相册识别海报，或输入绑定码都能建立关系。</Text><Button className="mt-5 w-full rounded-2xl bg-[#ff563f] text-white" onClick={() => { setBindPreviewMerchant(null); setShowBindPanel(true) }}><ScanLine size={18} color="#fff" />扫码 / 输码绑定门店</Button></CardContent></Card>
      <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><View className="flex items-center justify-between"><Text className="block text-xl font-bold text-[#202027]">已绑定的门店</Text><View onClick={() => { if (!requireLogin()) return; loadStores(userId) }} className="rounded-full bg-[#fff0eb] px-3 py-1"><Text className="text-sm font-semibold text-[#ff5a52]">刷新</Text></View></View>{stores.length === 0 ? <Text className="mt-5 block text-center text-sm text-[#77747d]">还没有绑定门店，先找一家喜欢的店吧。</Text> : stores.map((store) => <View key={store.id} className="mt-5 flex items-center gap-3 border-b border-[#eee9e1] pb-4"><View className="rounded-2xl bg-[#fff0eb] p-3"><Store size={24} color="#ff5a52" /></View><View className="flex-1"><Text className="block font-bold text-[#202027]">{store.merchant_name}</Text><Text className="mt-1 block text-sm text-[#77747d]">{store.merchant_address || '门店关系已建立'} · {store.joined_at?.slice(0, 10)}</Text></View><Text className="rounded-full bg-[#e8f7f0] px-3 py-2 text-sm font-semibold text-[#16805d]">{store.status === 'active' ? '有效' : '暂停'}</Text></View>)}</CardContent></Card>
    </View>
  )

  const renderShare = () => (
    <View className="space-y-4">
      <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="block text-2xl font-bold text-[#202027]">分享与圈子</Text><Text className="mt-2 block text-sm text-[#77747d]">分享门店活动，好友成交后按门店规则获得奖励。</Text><View className="mt-5 flex gap-2 overflow-hidden"><ScrollView scrollX className="w-full whitespace-nowrap">{stores.map((store) => <Text key={store.id} className={`mr-2 inline-block rounded-full px-4 py-2 text-sm ${selectedMerchantId === store.merchant_id ? 'bg-[#ffece9] text-[#ff4757]' : 'bg-[#f3f4f6] text-[#77747d]'}`} onClick={() => setSelectedMerchantId(store.merchant_id)}>{store.merchant_name}</Text>)}</ScrollView></View></CardContent></Card>
      {shareCard ? <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><View className="rounded-3xl bg-[#242226] p-6"><Text className="inline-block rounded-full bg-[#fff0eb] px-3 py-2 text-sm font-semibold text-[#b84b35]">门店活动</Text><Text className="mt-5 block text-2xl font-bold text-white">{shareCard.merchant_name}</Text><Text className="mt-3 block text-sm text-[#c9c6ce]">今日有活动 · 新客到店有礼</Text><Text className="mt-8 block text-sm text-[#c9c6ce]">分享给朋友，一起发现附近好店</Text><Text className="mt-3 block rounded-2xl bg-white px-4 py-3 text-center font-bold text-[#202027]">推广码 {shareCard.invite_code}</Text></View><View className="mt-4 flex gap-3"><Button className="flex-1 rounded-2xl border border-[#e6e1d9] bg-white text-[#202027]" onClick={() => handleCopy(shareCard.share_text, '分享文案已复制')}><Copy size={18} color="#202027" />复制文案</Button><Button className="flex-1 rounded-2xl bg-[#ff563f] text-white" openType="share"><Share2 size={18} color="#fff" />转发给好友</Button></View></CardContent></Card> : <Text className="block py-10 text-center text-sm text-[#77747d]">先绑定一家门店，就能生成专属分享卡。</Text>}
      {circle && <Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="block text-xl font-bold text-[#202027]">我的圈子</Text><View className="mt-5 partner-arrow-flow"><View className="flex-1 rounded-2xl border border-[#e6e1d9] p-3 text-center"><Text className="block font-bold">门店</Text><Text className="mt-1 block text-xs text-[#77747d]">奖励规则提供方</Text></View><Text className="text-2xl font-bold text-[#ff5a52]">→</Text><View className="flex-1 rounded-2xl border border-[#e6e1d9] p-3 text-center"><Text className="block font-bold">你</Text><Text className="mt-1 block text-xs text-[#77747d]">直接分享 {circle.level1_count} 人</Text></View><Text className="text-2xl font-bold text-[#ff5a52]">→</Text><View className="flex-1 rounded-2xl border border-[#e6e1d9] p-3 text-center"><Text className="block font-bold">二层好友</Text><Text className="mt-1 block text-xs text-[#77747d]">共 {circle.level2_count} 人</Text></View></View><View className="mt-5 rounded-2xl border-l-4 border-[#e1a42c] bg-[#fff3dc] p-4 text-sm text-[#765619]">最多两层。二层好友继续分享带来的用户，不进入本门店奖励关系。</View></CardContent></Card>}
    </View>
  )

  const renderRewards = () => (
    <View className="space-y-4"><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="block text-2xl font-bold text-[#202027]">带货奖励</Text><Text className="mt-2 block text-sm text-[#77747d]">订单完成后进入售后观察期，确认有效后解冻。</Text><View className="mt-5 grid grid-cols-2 gap-3"><View className="rounded-2xl bg-[#fff7f1] p-4"><Text className="block text-sm text-[#77747d]">累计奖励</Text><Text className="mt-2 block text-2xl font-bold">¥ {summary.total_amount.toFixed(2)}</Text></View><View className="rounded-2xl bg-[#e8f7f0] p-4"><Text className="block text-sm text-[#16805d]">可提现</Text><Text className="mt-2 block text-2xl font-bold text-[#16805d]">¥ {summary.available_amount.toFixed(2)}</Text></View></View><Button className="mt-5 w-full rounded-2xl bg-[#ff563f] text-white" onClick={() => setActiveTab('withdraw')}>去申请收米 <ChevronRight size={18} color="#fff" /></Button></CardContent></Card><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="block text-xl font-bold text-[#202027]">奖励明细</Text><Text className="mt-2 block text-sm text-[#77747d]">按门店、状态、订单号查每一笔带货奖励的来龙去脉。</Text><Button className="mt-4 w-full rounded-2xl border border-[#e6e1d9] bg-white text-[#202027]" onClick={() => Taro.navigateTo({ url: '/pages/store-partner-rewards/index' })}>查看奖励明细</Button></CardContent></Card></View>
  )

  const renderWithdraw = () => (
    <View className="space-y-4 partner-safe-bottom"><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="block text-2xl font-bold text-[#202027]">申请收米</Text><Text className="mt-2 block text-sm text-[#77747d]">平台审核后由财务统一打款，微信收款码与银行卡同一处理周期。</Text><View className="mt-5 rounded-2xl bg-[#fff7f1] p-4"><Text className="block text-sm text-[#77747d]">当前可提现</Text><Text className="mt-2 block text-3xl font-bold">¥ {summary.available_amount.toFixed(2)}</Text><Text className="mt-1 block text-xs text-[#77747d]">申请后会经历：平台审核 → 财务打款 → 凭证通知到账</Text></View><Text className="mt-5 block font-bold text-[#202027]">本次提现金额</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full text-lg" type="digit" value={amount} onInput={(event) => setAmount(event.detail.value)} placeholder="请输入金额" /></View><Text className="mt-2 block text-xs text-[#77747d]">最低提现门槛按已绑定门店规则执行</Text></CardContent></Card><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-5"><Text className="block text-xl font-bold text-[#202027]">收款方式</Text><View className="mt-4 flex gap-2"><Button className={`flex-1 rounded-2xl ${accountType === 'wechat_qr' ? 'bg-[#ffece9] text-[#ff4757]' : 'bg-[#f3f4f6] text-[#77747d]'}`} onClick={() => setAccountType('wechat_qr')}><WalletCards size={18} color={accountType === 'wechat_qr' ? '#ff4757' : '#77747d'} />微信收款二维码</Button><Button className={`flex-1 rounded-2xl ${accountType === 'bank_card' ? 'bg-[#ffece9] text-[#ff4757]' : 'bg-[#f3f4f6] text-[#77747d]'}`} onClick={() => setAccountType('bank_card')}><WalletCards size={18} color={accountType === 'bank_card' ? '#ff4757' : '#77747d'} />收款银行卡</Button></View><View className="mt-4 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" value={accountName} onInput={(event) => setAccountName(event.detail.value)} placeholder="收款人姓名" /></View>{accountType === 'bank_card' ? <View className="mt-3 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" type="number" value={accountNumber} onInput={(event) => setAccountNumber(event.detail.value)} placeholder="银行卡号" /></View> : <View className="mt-3 rounded-2xl border border-dashed border-[#e1c5bc] bg-[#fff7f1] p-4"><Text className="block text-sm text-[#77747d]">上传微信收款二维码图片，用于财务打款</Text><View className="mt-3 flex items-center gap-3"><View className="w-24 h-24 rounded-2xl border border-[#e6e1d9] bg-white flex items-center justify-center overflow-hidden">{qrCodeUrl ? <Image src={qrCodeUrl} mode="aspectFit" className="w-20 h-20" onError={(e: any) => console.warn('[StorePartner] 二维码加载失败:', e?.detail?.errMsg || e)} /> : <Text className="text-xs text-[#c9c4bd]">未上传</Text>}</View><View className="flex-1"><Button className="w-full rounded-2xl bg-[#ff563f] text-white" disabled={qrUploading} onClick={handleChooseQrCode}><View className="flex flex-row items-center justify-center gap-1">{qrUploading ? <LoaderCircle size={16} color="#fff" className="animate-spin" /> : qrCodeUrl ? <RefreshCw size={16} color="#fff" /> : <ImagePlus size={16} color="#fff" />}<Text className="text-white text-sm">{qrUploading ? '上传中...' : qrCodeUrl ? '重新上传' : '上传二维码'}</Text></View></Button>{qrCodeUrl ? <Button className="mt-2 w-full rounded-2xl border border-[#e6e1d9] bg-white text-[#77747d]" onClick={() => setQrCodeUrl('')}><View className="flex flex-row items-center justify-center gap-1"><Trash2 size={14} color="#77747d" /><Text className="text-[#77747d] text-sm">删除重传</Text></View></Button> : null}</View></View><View className="mt-3 flex items-center gap-2"><Switch checked={confirmed} onCheckedChange={setConfirmed} /><Text className="text-sm text-[#77747d]">我确认二维码清晰、有效且可正常收款</Text></View></View>}<Button className="mt-4 w-full rounded-2xl border border-[#e6e1d9] bg-white text-[#202027]" onClick={handleSaveAccount}>保存收款方式</Button></CardContent></Card><Button className="w-full rounded-2xl bg-[#ff563f] py-4 text-lg font-bold text-white" disabled={loading} onClick={handleWithdraw}>提交提现申请</Button></View>
  )

  if (!userId) return <View className="min-h-screen bg-[#faf7f2] px-5 pt-16"><Card className="rounded-3xl border border-[#eee9e1] bg-white shadow-sm"><CardContent className="p-6 text-center"><Gift size={48} color="#ff5a52" /><Text className="mt-4 block text-2xl font-bold text-[#202027]">带货合伙人</Text><Text className="mt-2 block text-sm text-[#77747d]">绑定门店，分享活动，奖励按规则到账。</Text><Button className="mt-6 w-full rounded-2xl bg-[#ff563f] text-white" onClick={() => goLoginPage()}>登录后开启</Button></CardContent></Card></View>

  return <View className="min-h-screen bg-[#faf7f2] pb-6"><View className="border-b border-[#eee9e1] bg-white px-3 py-3"><ScrollView scrollX className="partner-tab-scroll">{TABS.map((tab) => <Text key={tab.key} className={`partner-tab mr-2 ${activeTab === tab.key ? 'partner-tab--active' : ''}`} onClick={() => setActiveTab(tab.key)}>{tab.label}</Text>)}</ScrollView></View>{showBindPanel && <View className="fixed inset-0 z-50" style={{ backgroundColor: 'rgba(28,22,18,0.38)', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}><View className="w-full bg-white p-5" style={{ borderTopLeftRadius: '32rpx', borderTopRightRadius: '32rpx', paddingBottom: '48rpx' }}><View className="flex justify-center"><View style={{ width: '72rpx', height: '8rpx', borderRadius: '999rpx', backgroundColor: '#E8E2D9' }} /></View><View className="mt-4 flex flex-row items-start justify-between"><View style={{ flex: 1 }}><Text className="block text-xl font-bold" style={{ color: '#202027' }}>绑定门店</Text><Text className="block text-xs mt-1" style={{ color: '#8A8578' }}>绑定后，顾客通过你的专属链接下单，你可获得佣金</Text></View><View className="ml-3 flex items-center justify-center" style={{ width: '56rpx', height: '56rpx', borderRadius: '999rpx', backgroundColor: '#F5F1EA', flexShrink: 0 }} onClick={() => setShowBindPanel(false)}><X size={16} color="#7A7568" /></View></View>{bindPreviewMerchant ? <View className="mt-5 rounded-2xl bg-[#fff7f1] p-4"><Text className="block text-lg font-bold">{bindPreviewMerchant.merchant_name}</Text><Text className="mt-2 block text-sm text-[#77747d]">{bindPreviewMerchant.merchant_address || '门店推广关系'}</Text><Text className="mt-2 block text-sm text-[#b84b35]">{bindPreviewMerchant.code_type === 'partner' && bindPreviewMerchant.inviter_name ? `由 ${bindPreviewMerchant.inviter_name} 邀请加入` : '扫码加入本店带货关系'}</Text><View className="mt-4 flex gap-3"><Button className="flex-1 rounded-2xl border border-[#e6e1d9] bg-white text-[#202027]" onClick={() => setBindPreviewMerchant(null)}>换一个码</Button><Button className="flex-1 rounded-2xl bg-[#ff563f] text-white" disabled={loading} onClick={confirmBind}>确认绑定</Button></View></View> : <View><Button className="mt-5 w-full rounded-2xl border border-[#f0b3a5] bg-[#fff7f1] text-[#ff563f]" onClick={handleScanBind}><ScanLine size={18} color="#ff563f" />扫码绑定门店</Button><Text className="mt-3 block text-xs text-[#77747d]">支持扫海报二维码，也可从相册选海报图片识别；收到海报的顾客长按图片即可直接进入绑定页。</Text><Text className="mt-4 block text-sm text-[#77747d]">也可以直接输入门店合伙人码</Text><View className="mt-2 rounded-2xl border border-[#e6e1d9] px-4 py-3"><Input className="w-full" value={bindCode} onInput={(event) => setBindCode(event.detail.value.replace(/\s+/g, '').toUpperCase())} placeholder="如 PP8K3D9Q" /></View><Button className="mt-4 w-full rounded-2xl bg-[#ff563f] text-white" disabled={loading} onClick={handleBindByCode}>确认绑定码</Button></View>}</View></View>}<View className="px-4 pt-5">{activeTab === 'partner' && renderPartner()}{activeTab === 'stores' && renderStores()}{activeTab === 'share' && renderShare()}{activeTab === 'rewards' && renderRewards()}{activeTab === 'withdraw' && renderWithdraw()}</View></View>
}
