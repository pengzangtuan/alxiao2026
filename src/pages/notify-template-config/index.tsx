import { useEffect, useState } from 'react'
import { View, Text, ScrollView } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { Network } from '@/network'
import {
  Wallet,
  ShoppingBag,
  CreditCard,
  Ticket,
  Timer,
  BadgeCheck,
  ChevronRight,
  Copy,
  Sparkles,
  MessageSquareText,
  SquarePen,
  RefreshCw,
  ListChecks
} from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'

type TemplateItem = {
  type: string
  label: string
  templateId: string
  configured: boolean
  templateTitle?: string
  keywords?: string[]
  keywordCount?: number
  synced?: boolean
  description?: string
}

type ParsedItem = TemplateItem & { displayName: string }

type WechatTemplateOption = {
  priTmplId: string
  title: string
  label: string
  keywords: string[]
}

/** 当前登录用户的 user_id（后台接口按管理员身份校验） */
const getAdminUserId = () => String(Taro.getStorageSync('user_id') || '')

type IconComponent = React.ComponentType<{ size?: string | number; color?: string | number; strokeWidth?: string | number }>

const ICON_RULES: Array<{ keys: string[]; icon: IconComponent }> = [
  { keys: ['提现'], icon: Wallet },
  { keys: ['下单'], icon: ShoppingBag },
  { keys: ['付款', '支付'], icon: CreditCard },
  { keys: ['优惠券'], icon: Ticket },
  { keys: ['到期'], icon: Timer },
  { keys: ['核销'], icon: BadgeCheck }
]

function resolveIcon(label: string): IconComponent {
  const hit = ICON_RULES.find((rule) => rule.keys.some((k) => label.includes(k)))
  return hit ? hit.icon : MessageSquareText
}

function parseDisplayName(label: string): string {
  return label.replace(/（(商家|用户)）/g, '').trim()
}

export default function NotifyTemplateConfigPage() {
  const [items, setItems] = useState<ParsedItem[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [editTarget, setEditTarget] = useState<ParsedItem | null>(null)
  const [editTemplateId, setEditTemplateId] = useState('')
  const [templateLib, setTemplateLib] = useState<WechatTemplateOption[]>([])
  const [libLoading, setLibLoading] = useState(false)

  const loadConfigs = async () => {
    setLoading(true)
    try {
      const res = await Network.request<{ code: number; data: { list: TemplateItem[] } }>({
        url: '/api/notifications/admin/template-configs',
        method: 'GET',
        data: { admin_user_id: getAdminUserId() }
      })
      const list = res.data?.data?.list || []
      setItems(list.map((it) => ({ ...it, displayName: parseDisplayName(it.label) })))
    } catch (err) {
      console.error('[NotifyTemplateConfig] 加载模板配置失败:', err)
      Taro.showToast({ title: '加载失败，请重试', icon: 'none' })
    } finally {
      setLoading(false)
    }
  }

  /** 从微信同步模板标题与关键字（修复字段不匹配导致的 47003） */
  const handleSync = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const res = await Network.request<any>({
        url: '/api/notifications/admin/templates/sync',
        method: 'POST',
        data: { admin_user_id: getAdminUserId() }
      })
      const body = res.data
      if (body?.code !== 200) throw new Error(body?.message || '同步失败')
      console.log('[NotifyTemplateConfig] 同步结果:', body?.data)
      const synced = body?.data?.synced ?? 0
      Taro.showToast({ title: `已同步 ${synced} 个模板`, icon: 'none' })
      loadConfigs()
    } catch (err: any) {
      console.error('[NotifyTemplateConfig] 同步微信模板失败:', err)
      Taro.showToast({
        title: err?.data?.message || err?.message || '同步失败，请检查小程序配置',
        icon: 'none'
      })
    } finally {
      setSyncing(false)
    }
  }

  /** 打开模板库，供选择正确的模板 ID */
  const loadTemplateLib = async () => {
    if (libLoading) return
    setLibLoading(true)
    try {
      const res = await Network.request<{ code: number; data: { list: WechatTemplateOption[] } }>({
        url: '/api/notifications/admin/wechat-templates',
        method: 'GET'
      })
      setTemplateLib(res.data?.data?.list || [])
    } catch (err) {
      console.error('[NotifyTemplateConfig] 加载微信模板库失败:', err)
      Taro.showToast({ title: '模板库加载失败', icon: 'none' })
    } finally {
      setLibLoading(false)
    }
  }

  useEffect(() => {
    loadConfigs()
  }, [])

  const openEdit = (item: ParsedItem) => {
    setEditTarget(item)
    setEditTemplateId(item.templateId)
    if (!templateLib.length) loadTemplateLib()
  }

  const handleCopy = (text: string, tip: string) => {
    Taro.setClipboardData({
      data: text,
      success: () => Taro.showToast({ title: tip, icon: 'none' })
    })
  }

  const handleSave = async () => {
    if (!editTarget || saving) return
    setSaving(true)
    try {
      const res = await Network.request<any>({
        url: '/api/notifications/admin/template-configs',
        method: 'POST',
        data: {
          admin_user_id: getAdminUserId(),
          type: editTarget.type,
          template_id: editTemplateId.trim()
        }
      })
      const body = res.data
      if (body?.code !== 200) {
        throw new Error(body?.message || '保存失败')
      }
      console.log('[NotifyTemplateConfig] 保存结果:', body?.data)
      Taro.showToast({ title: body?.data?.message || '已保存', icon: 'none' })
      setEditTarget(null)
      loadConfigs()
    } catch (err: any) {
      console.error('[NotifyTemplateConfig] 保存模板配置失败:', err)
      Taro.showToast({
        title: err?.data?.message || err?.message || '保存失败',
        icon: 'none'
      })
    } finally {
      setSaving(false)
    }
  }

  const configuredCount = items.filter((item) => item.configured).length
  const totalCount = items.length
  const percent = totalCount > 0 ? Math.round((configuredCount / totalCount) * 100) : 0

  const merchantItems = items.filter((it) => it.label.includes('（商家）'))
  const userItems = items.filter((it) => !it.label.includes('（商家）'))
  const groups = [
    { key: 'merchant', name: '商家通知', list: merchantItems },
    { key: 'user', name: '用户通知', list: userItems }
  ].filter((g) => g.list.length > 0)

  const renderCard = (item: ParsedItem) => {
    const IconCmp = resolveIcon(item.label)
    return (
      <Card
        key={item.type}
        className="rounded-2xl border-0 shadow-sm shadow-gray-100"
        onClick={() => openEdit(item)}
      >
        <CardContent className="p-4">
          <View className="flex flex-row items-center gap-3">
            <View
              className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl ${
                item.configured ? 'bg-red-50' : 'bg-gray-100'
              }`}
            >
              <IconCmp size={20} color={item.configured ? '#FF4757' : '#9ca3af'} />
            </View>

            <View className="min-w-0 flex-1">
              <View className="flex flex-row items-center gap-2">
                <View className="min-w-0 flex-1">
                  <Text className="block truncate text-sm font-semibold text-gray-900">{item.displayName}</Text>
                </View>
                <Badge
                  variant="secondary"
                  className={`flex-shrink-0 whitespace-nowrap rounded-full px-2 py-0 text-xs leading-4 ${
                    item.configured
                      ? 'bg-green-50 text-green-600'
                      : 'bg-gray-100 text-gray-400'
                  }`}
                >
                  {item.configured ? '已启用' : '未配置'}
                </Badge>
              </View>
              {item.configured ? (
                <View className="mt-1">
                  <View
                    className="flex flex-row items-center gap-1"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleCopy(item.templateId, '模板 ID 已复制')
                    }}
                  >
                    <View className="min-w-0 flex-1">
                      <Text className="block truncate text-xs text-gray-400">{item.templateId}</Text>
                    </View>
                    <Copy size={12} color="#9ca3af" />
                  </View>
                  <Text
                    className={`mt-1 block text-xs ${
                      item.synced ? 'text-gray-400' : 'text-orange-500'
                    }`}
                  >
                    {item.synced
                      ? `${item.templateTitle || '模板已同步'} · ${item.keywordCount || 0} 个模板字段`
                      : '模板字段未同步，点开重新保存一次即可修复推送'}
                  </Text>
                </View>
              ) : (
                <Text className="mt-1 block text-xs text-gray-400">
                  {item.description || '仅发送站内通知，点击配置微信推送'}
                </Text>
              )}
            </View>

            <View className="flex-shrink-0">
              <ChevronRight size={16} color="#d1d5db" />
            </View>
          </View>
        </CardContent>
      </Card>
    )
  }

  const selectedTpl = templateLib.find((tpl) => tpl.priTmplId === editTemplateId.trim())
  const previewKeywords = selectedTpl?.keywords?.length ? selectedTpl.keywords : editTarget?.keywords || []

  return (
    <View className="min-h-screen w-full overflow-x-hidden bg-gray-50 pb-8">
      {/* 头部概览卡 */}
      <View className="mx-4 mt-4 rounded-3xl bg-gradient-to-br from-red-500 to-rose-400 p-5 shadow-lg shadow-red-100">
        <View className="flex flex-row items-center justify-between">
          <View className="flex flex-row items-center gap-2">
            <Sparkles size={14} color="#ffffff" />
            <Text className="text-xs tracking-wide text-white">微信订阅消息</Text>
          </View>
          <View
            className="flex flex-row items-center gap-1 rounded-full px-3 py-1"
            style={{ backgroundColor: 'rgba(255,255,255,0.24)' }}
            onClick={handleSync}
          >
            <RefreshCw size={12} color="#ffffff" />
            <Text className="text-xs text-white">{syncing ? '同步中…' : '同步模板'}</Text>
          </View>
        </View>

        <View className="mt-4 flex flex-row items-end gap-2">
          <Text className="text-3xl font-bold leading-9 text-white">
            {loading ? '--' : configuredCount}
          </Text>
          <Text className="pb-1 text-sm" style={{ color: 'rgba(255,255,255,0.72)' }}>
            / {loading ? '--' : totalCount} 已启用
          </Text>
        </View>

        <View className="mt-3 h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'rgba(255,255,255,0.28)' }}>
          <View className="h-2 rounded-full bg-white" style={{ width: `${percent}%` }} />
        </View>

        <Text className="mt-3 block text-xs leading-relaxed" style={{ color: 'rgba(255,255,255,0.85)' }}>
          在微信公众平台「功能 → 订阅消息」申请模板后，复制模板 ID 填入对应通知类型。保存时会自动读取模板字段，
          字段不匹配会导致推送失败（47003），点右上角「同步模板」可一键修复。
        </Text>
      </View>

      {/* 加载骨架 */}
      {loading && (
        <View className="mx-4 mt-5 flex flex-col gap-3">
          <Skeleton className="h-4 w-24 rounded-full" />
          <Skeleton className="h-20 w-full rounded-2xl" />
          <Skeleton className="h-20 w-full rounded-2xl" />
          <Skeleton className="h-20 w-full rounded-2xl" />
        </View>
      )}

      {/* 分组列表 */}
      {!loading &&
        groups.map((group) => (
          <View key={group.key}>
            <View className="mx-4 mb-2 mt-5 flex flex-row items-center gap-2">
              <View className="h-4 w-1 rounded-full bg-red-500" />
              <Text className="text-sm font-bold text-gray-800">{group.name}</Text>
              <Text className="text-xs text-gray-400">{group.list.length} 项</Text>
            </View>
            <View className="mx-4 flex flex-col gap-3">{group.list.map(renderCard)}</View>
          </View>
        ))}

      {/* 空状态 */}
      {!loading && items.length === 0 && (
        <View className="mt-20 flex flex-col items-center">
          <MessageSquareText size={48} color="#d1d5db" strokeWidth={1.2} />
          <Text className="mt-4 block text-sm text-gray-400">暂无通知类型</Text>
        </View>
      )}

      {/* 编辑弹窗 */}
      <Dialog open={!!editTarget} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className="overflow-hidden" style={{ width: '86%', maxWidth: '92%' }}>
          <View className="flex w-full min-w-0 flex-col">
            <DialogHeader className="w-full pr-8">
              <DialogTitle className="text-base break-words">
                配置「{editTarget?.displayName}」
              </DialogTitle>
            </DialogHeader>

            <ScrollView scrollY className="mt-2 w-full overflow-hidden" style={{ height: '46vh' }}>
              <View className="flex w-full min-w-0 flex-col pb-1">
                <Text className="mb-2 block text-xs leading-relaxed text-gray-500">
                  粘贴微信公众平台订阅消息模板 ID，保存时会自动读取模板字段；清空后保存可停用微信推送
                </Text>
                <Input
                  className="h-11 rounded-xl border-gray-200"
                  placeholder="粘贴模板 ID"
                  value={editTemplateId}
                  onInput={(e) => setEditTemplateId(e.detail.value)}
                />

                {!!previewKeywords.length && (
                  <View className="mt-3 w-full min-w-0 rounded-xl bg-gray-50 p-3">
                    <View className="flex flex-row items-center gap-1">
                      <ListChecks size={12} color="#6b7280" />
                      <Text className="text-xs font-semibold text-gray-700">
                        {editTarget?.synced || selectedTpl ? '该模板字段' : '模板字段待同步'}
                      </Text>
                    </View>
                    <Text className="mt-1 block text-xs leading-relaxed text-gray-500 break-all">
                      {previewKeywords.join('、')}
                    </Text>
                  </View>
                )}

                {/* 从微信模板库选择 */}
                <View className="mt-3 w-full min-w-0">
                  <View className="mb-2 flex flex-row items-center justify-between">
                    <Text className="block text-xs font-semibold text-gray-700">本小程序已申请的模板</Text>
                    {templateLib.length > 0 && (
                      <Text className="block text-xs text-gray-400">{templateLib.length} 个</Text>
                    )}
                  </View>
                  {libLoading ? (
                    <Skeleton className="h-16 w-full rounded-xl" />
                  ) : templateLib.length === 0 ? (
                    <Text className="block text-xs text-gray-400 break-words">
                      未读取到模板库，请先在微信公众平台申请订阅消息模板
                    </Text>
                  ) : (
                    <View className="flex w-full min-w-0 flex-col gap-2">
                      {templateLib.map((tpl) => {
                        const active = tpl.priTmplId === editTemplateId.trim()
                        return (
                          <View
                            key={tpl.priTmplId}
                            className={`w-full min-w-0 overflow-hidden rounded-xl border px-3 py-2 ${
                              active ? 'border-red-400 bg-red-50' : 'border-gray-200 bg-white'
                            }`}
                            onClick={() => setEditTemplateId(tpl.priTmplId)}
                          >
                            <Text
                              className={`block text-xs font-semibold break-words ${
                                active ? 'text-red-500' : 'text-gray-800'
                              }`}
                            >
                              {tpl.title}
                            </Text>
                            <Text className="mt-1 block text-xs leading-4 text-gray-400 break-all">
                              {tpl.label || (tpl.keywords?.length ? tpl.keywords.join('、') : tpl.priTmplId)}
                            </Text>
                          </View>
                        )
                      })}
                    </View>
                  )}
                </View>
              </View>
            </ScrollView>

            <View className="mt-4 flex w-full flex-row items-center gap-3">
              <View className="min-w-0 flex-1">
                <Button variant="outline" className="w-full rounded-xl" onClick={() => setEditTarget(null)}>
                  取消
                </Button>
              </View>
              <View className="min-w-0 flex-1">
                <Button className="w-full rounded-xl bg-red-500 text-white" disabled={saving} onClick={handleSave}>
                  <SquarePen size={16} color="#fff" />
                  <Text className="ml-1 text-white">{saving ? '保存中…' : '保存'}</Text>
                </Button>
              </View>
            </View>
          </View>
        </DialogContent>
      </Dialog>
    </View>
  )
}
