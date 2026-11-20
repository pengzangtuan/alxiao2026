import { View, Text, Image } from '@tarojs/components'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Crown, Tag, Gift } from 'lucide-react-taro'

export interface PrizeDetail {
  id: string
  name: string
  description?: string | null
  prize_type: string
  image_url?: string | null
  coupon_amount?: number | string | null
  coupon_min_spend?: number | string | null
  product_name?: string | null
  validity_hours?: number | null
  stock?: number | null
  probability?: number | null
  discount_rate?: number | string | null
  discount_cap?: number | string | null
}

interface PrizeDetailDialogProps {
  prize: PrizeDetail | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

const toNum = (v: number | string | null | undefined): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const TYPE_META: Record<string, { label: string; badgeBg: string }> = {
  free_meal: { label: '免单福利', badgeBg: 'linear-gradient(135deg, #FF9F2E 0%, #FF7A1A 100%)' },
  coupon: { label: '优惠券', badgeBg: 'linear-gradient(135deg, #3BC96F 0%, #24B653 100%)' },
  product: { label: '实物商品', badgeBg: 'linear-gradient(135deg, #FF5A71 0%, #F43F5E 100%)' },
}

interface InfoRowProps {
  label: string
  value: string
  highlight?: boolean
}

const InfoRow = ({ label, value, highlight }: InfoRowProps) => (
  <View className="flex flex-row items-center justify-between py-1">
    <Text className="text-sm" style={{ color: '#8A8F98' }}>{label}</Text>
    <Text className="text-sm font-semibold" style={{ color: highlight ? '#FF4D5E' : '#202124' }}>{value}</Text>
  </View>
)

const TypeIcon = ({ prizeType, size }: { prizeType: string; size: number }) => {
  if (prizeType === 'free_meal') return <Crown size={size} color="#FFFFFF" strokeWidth={2.4} />
  if (prizeType === 'coupon') return <Tag size={size} color="#FFFFFF" strokeWidth={2.4} />
  return <Gift size={size} color="#FFFFFF" strokeWidth={2.4} />
}

const PrizeDetailDialog = ({ prize, open, onOpenChange }: PrizeDetailDialogProps) => {
  const meta = (prize && TYPE_META[prize.prize_type]) || TYPE_META.product
  const probability = prize ? Math.max(0, Math.min(100, toNum(prize.probability))) : 0

  const rows: InfoRowProps[] = []
  if (prize) {
    rows.push({ label: '发放概率', value: `${probability}%`, highlight: true })
    if (typeof prize.stock === 'number') rows.push({ label: '剩余库存', value: `${prize.stock} 份` })
    if (prize.product_name) rows.push({ label: '商品名称', value: prize.product_name })
    if (toNum(prize.coupon_amount) > 0) rows.push({ label: '券面金额', value: `¥${toNum(prize.coupon_amount)}` })
    if (toNum(prize.discount_rate) > 0) rows.push({ label: '折扣力度', value: `${toNum(prize.discount_rate)} 折` })
    if (toNum(prize.discount_cap) > 0) rows.push({ label: '单笔最高优惠', value: `¥${toNum(prize.discount_cap)}` })
    if (toNum(prize.coupon_min_spend) > 0) rows.push({ label: '使用门槛', value: `满 ¥${toNum(prize.coupon_min_spend)} 可用` })
    if (typeof prize.validity_hours === 'number' && prize.validity_hours > 0) {
      rows.push({ label: '有效期', value: `领取后 ${prize.validity_hours} 小时内有效` })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 gap-0 rounded-2xl overflow-hidden" closeClassName="bg-black bg-opacity-30 rounded-full">
        {prize ? (
          <View className="flex flex-col">
            <View
              className="relative w-full h-56"
              style={{ background: 'linear-gradient(160deg, #FFF3E8 0%, #FFE3CC 100%)' }}
            >
              {prize.image_url ? (
                <Image src={prize.image_url} className="w-full h-full" mode="aspectFill" />
              ) : (
                <View className="w-full h-full flex items-center justify-center">
                  <Gift size={64} color="rgba(255,140,90,0.65)" />
                </View>
              )}
            </View>

            <View className="flex flex-col px-4 pt-3 pb-5">
              <View className="flex flex-row items-center gap-2 mb-2">
                <Text className="text-lg font-black truncate" style={{ color: '#202124', flex: 1 }}>{prize.name}</Text>
                <View
                  className="flex flex-row items-center gap-1 rounded-full pl-1 pr-2 py-1 shrink-0"
                  style={{ background: meta.badgeBg }}
                >
                  <TypeIcon prizeType={prize.prize_type} size={13} />
                  <Text className="text-xs font-bold text-white">{meta.label}</Text>
                </View>
              </View>

              {prize.description ? (
                <Text className="block text-sm leading-relaxed mb-2" style={{ color: '#6B7280' }}>{prize.description}</Text>
              ) : null}

              <View className="flex flex-col rounded-xl px-3 py-1 mt-1" style={{ background: '#F7F8FA' }}>
                {rows.map((r) => (
                  <InfoRow key={r.label} label={r.label} value={r.value} highlight={r.highlight} />
                ))}
              </View>
            </View>
          </View>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

export { PrizeDetailDialog }
