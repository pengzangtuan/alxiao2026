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
import { ImageCropper } from '@/components/image-cropper'
import { dataUrlToFile, uploadMiniAppImage, showUploadFailModal, ensurePrivacyAuthorized, uploadLocalImage } from '@/lib/upload-image'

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
  const [uploadingImage, setUploadingImage] = useState(false)
  const [cropTarget, setCropTarget] = useState<{ imagePath: string; h5File?: File } | null>(null)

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

  const isMiniApp = [Taro.ENV_TYPE.WEAPP, Taro.ENV_TYPE.TT].includes(Taro.getEnv() as any)

  const upload = async () => {
    if (uploadingImage) return
    if (isMiniApp) {
      try {
        await ensurePrivacyAuthorized()
        const res = await Taro.chooseMedia({ count: 1, mediaType: ['image'], sizeType: ['compressed'], sourceType: ['album', 'camera'] })
        const tempFile = res.tempFiles?.[0]
        if (!tempFile) return
        setCropTarget({ imagePath: tempFile.tempFilePath })
      } catch (error: any) {
        const errMsg = error?.errMsg || ''
        if (String(errMsg).includes('cancel')) return
        console.error('[MatchGameAds] 选图失败', error)
        showUploadFailModal(`选图阶段异常:${errMsg || String(error)}`, '广告图上传失败')
      }
      return
    }
    // H5：系统文件选择
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.style.display = 'none'
    document.body.appendChild(input)
    input.onchange = (e: any) => {
      const file = e.target.files?.[0]
      input.remove()
      if (!file) return
      setCropTarget({ imagePath: URL.createObjectURL(file), h5File: file })
    }
    input.click()
  }

  const handleCropConfirm = async (croppedPath: string) => {
    const target = cropTarget
    setCropTarget(null)
    if (!target) return
    setUploadingImage(true)
    try {
      let url: string | null = null
      if (isMiniApp) {
        const result = await uploadMiniAppImage(croppedPath)
        url = result.url
        if (!url) showUploadFailModal(result.errorMsg || '未知原因', '广告图上传失败')
      } else {
        const file = dataUrlToFile(croppedPath, target.h5File?.name || 'ad.png')
        url = await uploadLocalImage(croppedPath, file)
      }
      if (url) {
        setForm(prev => ({ ...prev, image_url: url! }))
        Taro.showToast({ title: '上传成功', icon: 'success' })
      }
    } catch (error) {
      console.error('[MatchGameAds] 图片上传失败', error)
      Taro.showToast({ title: '图片上传失败，请重试', icon: 'none' })
    } finally {
      setUploadingImage(false)
    }
  }

  const save = async () => {
    if (!form.title.trim()) return Taro.showToast({ title: '请输入广告标题（仅用于后台识别）', icon: 'none' })
    if (platform && !form.image_url) return Taro.showToast({ title: '请上传广告图片', icon: 'none' })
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
            <View className="flex flex-row items-center">
              <Label>广告图片{platform ? '（必传）' : '（可选）'}</Label>
              <Text className="block ml-auto text-[#A79DAE]" style={{ fontSize: 10 }}>最佳尺寸 1200×300（4:1 横条）</Text>
            </View>
            <Button variant="outline" className="w-full mt-1 mb-1 rounded-xl" disabled={uploadingImage} onClick={upload}><Upload size={15} color="#6D5CFF" /><Text className="ml-2" style={{ fontSize: 12 }}>{uploadingImage ? '上传中…' : form.image_url ? '重新上传图片' : '上传广告图片'}</Text></Button>
            {platform ? <Text className="block text-[#A79DAE] mb-2" style={{ fontSize: 10 }}>广告栏只展示图片，主/副标题仅用于后台识别，不会显示在广告位上</Text> : null}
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
      {cropTarget ? (
        <ImageCropper
          visible
          imagePath={cropTarget.imagePath}
          aspectRatio={4 / 1}
          title="裁剪广告图片（4:1）"
          onConfirm={handleCropConfirm}
          onCancel={() => setCropTarget(null)}
        />
      ) : null}
    </Card>
  )
}
