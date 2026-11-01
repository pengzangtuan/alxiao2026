import { useCallback, useEffect, useState } from 'react'
import { Image, ScrollView, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { Megaphone, Pencil, Plus, Trash2, Upload } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Network } from '@/network'

interface AdItem {
  id: string
  title: string
  subtitle: string
  image_url: string | null
  target_url: string
  accent_color: string
  sort_order: number
  is_active: boolean
  starts_at: string | null
  ends_at: string | null
}

const emptyForm = { title: '', subtitle: '', image_url: '', target_url: '', sort_order: '0', is_active: true }

export function MatchGameAdManager({ merchantId, platform = false }: { merchantId?: string; platform?: boolean }) {
  const [items, setItems] = useState<AdItem[]>([])
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<AdItem | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (!platform && !merchantId) return
    const suffix = platform ? '' : `?merchant_id=${merchantId}`
    const res = await Network.request({ url: `/api/match-game/ads/manage${suffix}` })
    setItems(res.data?.data || [])
  }, [merchantId, platform])

  useEffect(() => { load().catch(error => console.error('[MatchGameAds] 加载失败', error)) }, [load])

  const edit = (item?: AdItem) => {
    setEditing(item || null)
    setForm(item ? { title: item.title, subtitle: item.subtitle, image_url: item.image_url || '', target_url: item.target_url, sort_order: String(item.sort_order), is_active: item.is_active } : emptyForm)
    setOpen(true)
  }

  const upload = async () => {
    try {
      const res = await Taro.chooseImage({ count: 1, sizeType: ['compressed'], sourceType: ['album', 'camera'] })
      const uploadRes = await Network.uploadFile({ url: '/api/upload', filePath: res.tempFilePaths[0], name: 'file' })
      const body = typeof uploadRes.data === 'string' ? JSON.parse(uploadRes.data) : uploadRes.data
      const url = body?.data?.url || body?.data?.data?.url
      if (!url) throw new Error('上传结果缺少图片地址')
      setForm(prev => ({ ...prev, image_url: url }))
    } catch (error) {
      console.error('[MatchGameAds] 图片上传失败', error)
      Taro.showToast({ title: '图片上传失败，请重试', icon: 'none' })
    }
  }

  const save = async () => {
    if (!form.title.trim()) return Taro.showToast({ title: '请输入广告标题', icon: 'none' })
    setSaving(true)
    try {
      await Network.request({ url: editing ? `/api/match-game/ads/manage/${editing.id}` : '/api/match-game/ads/manage', method: editing ? 'PUT' : 'POST', data: { ...form, merchant_id: Number(merchantId), sort_order: Number(form.sort_order) } })
      setOpen(false)
      await load()
      Taro.showToast({ title: '广告已保存', icon: 'success' })
    } catch (error: any) {
      Taro.showToast({ title: error?.message || '保存失败', icon: 'none' })
    } finally { setSaving(false) }
  }

  const remove = async (item: AdItem) => {
    const confirm = await Taro.showModal({ title: '删除广告', content: `确定删除「${item.title}」？` })
    if (!confirm.confirm) return
    await Network.request({ url: `/api/match-game/ads/manage/${item.id}`, method: 'DELETE' })
    await load()
  }

  return (
    <Card className="border-0 bg-white mb-3" style={{ borderRadius: 20 }}>
      <CardContent className="p-4">
        <View className="flex flex-row items-center mb-3">
          <Megaphone size={17} color="#6D5CFF" />
          <Text className="block ml-2 font-bold text-[#302A38]" style={{ fontSize: 15 }}>通关页广告位</Text>
          <Button size="sm" className="ml-auto border-0 text-white" style={{ borderRadius: 14, background: '#6D5CFF' }} onClick={() => edit()}>
            <Plus size={14} color="#FFFFFF" /><Text className="text-white ml-1" style={{ fontSize: 12 }}>新增</Text>
          </Button>
        </View>
        {!items.length ? <Text className="block text-[#9A8F9F]" style={{ fontSize: 12 }}>暂无广告，新增后会展示在通关页底部。</Text> : null}
        {items.map(item => (
          <View key={item.id} className="py-3 border-t border-[#F2EDF4] flex flex-row items-center">
            <View className="flex-1">
              <View className="flex flex-row items-center">
                <Text className="block font-semibold text-[#3D2B3D]" style={{ fontSize: 14 }}>{item.title}</Text>
                <Badge className="ml-2 border-0" style={{ background: item.is_active ? '#E7F9F1' : '#EEE9EF' }}><Text style={{ fontSize: 10, color: item.is_active ? '#1A936F' : '#8C818D' }}>{item.is_active ? '投放中' : '已下架'}</Text></Badge>
              </View>
              <Text className="block mt-1 text-[#9A8F9F]" style={{ fontSize: 11 }}>{item.subtitle || '未填写副标题'}</Text>
            </View>
            <Button variant="ghost" size="icon" onClick={() => edit(item)}><Pencil size={16} color="#6D5CFF" /></Button>
            <Button variant="ghost" size="icon" onClick={() => remove(item)}><Trash2 size={16} color="#FF4757" /></Button>
          </View>
        ))}
      </CardContent>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-white p-5" style={{ borderRadius: 22 }}>
          <DialogHeader><DialogTitle>{editing ? '编辑广告' : '新增广告'}</DialogTitle></DialogHeader>
          <ScrollView scrollY style={{ maxHeight: '60vh' }}>
            <Label>广告标题</Label>
            <Input className="w-full bg-[#F8F5FA] border-0 rounded-xl px-3 py-2 mt-1 mb-3" value={form.title} onInput={e => setForm({ ...form, title: e.detail.value })} placeholder="例如：本周会员福利" />
            <Label>副标题</Label>
            <Input className="w-full bg-[#F8F5FA] border-0 rounded-xl px-3 py-2 mt-1 mb-3" value={form.subtitle} onInput={e => setForm({ ...form, subtitle: e.detail.value })} placeholder="一句话吸引点击" />
            <Label>图片（可选）</Label>
            <Button variant="outline" className="w-full mt-1 mb-3 rounded-xl" onClick={upload}><Upload size={15} color="#6D5CFF" /><Text className="ml-2" style={{ fontSize: 12 }}>{form.image_url ? '重新上传图片' : '上传广告图片'}</Text></Button>
            {form.image_url ? <Image src={form.image_url} mode="aspectFill" className="w-full rounded-xl mb-3" style={{ height: 100 }} /> : null}
            <Label>跳转路径（可选）</Label>
            <Input className="w-full bg-[#F8F5FA] border-0 rounded-xl px-3 py-2 mt-1 mb-3" value={form.target_url} onInput={e => setForm({ ...form, target_url: e.detail.value })} placeholder="/pages/... 或 https://..." />
            <Label>排序（越小越靠前）</Label>
            <Input type="number" className="w-full bg-[#F8F5FA] border-0 rounded-xl px-3 py-2 mt-1 mb-3" value={form.sort_order} onInput={e => setForm({ ...form, sort_order: e.detail.value })} />
            <View className="flex flex-row items-center mb-4"><Text className="block" style={{ fontSize: 13 }}>立即上架</Text><View className="ml-auto"><Switch checked={form.is_active} onCheckedChange={checked => setForm({ ...form, is_active: checked })} /></View></View>
            <Button className="w-full border-0 text-white rounded-xl" style={{ background: '#6D5CFF' }} disabled={saving} onClick={save}><Text className="text-white font-semibold">{saving ? '保存中…' : '保存广告'}</Text></Button>
          </ScrollView>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
