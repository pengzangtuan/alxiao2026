import { View, Text } from '@tarojs/components'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Gift, PartyPopper, Ticket } from 'lucide-react-taro'
import './win-award-modal.css'

export interface WinAwardInfo {
  kind?: string
  title: string
  amount_cent?: number
  min_spend_cent?: number
  discount_bps?: number
  discount_cap_cent?: number
  product_names?: string[]
  code?: string
  expires_at?: string | null
  order_id?: string | null
}

interface WinAwardModalProps {
  info: WinAwardInfo | null
  merchantName?: string
  onClose: () => void
  onGoUse: () => void
  onAgain: () => void
}

const money = (cent?: number) => {
  const n = (cent || 0) / 100
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

/** 折扣率：discount_bps 8500 → 8.5 折 */
const discountText = (bps?: number) => {
  const v = (bps || 0) / 1000
  if (!v || v >= 10) return '特价'
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}

const deadlineText = (iso?: string | null) => {
  if (!iso) return '长期有效'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '长期有效'
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())} 前`
}

interface Theme {
  heroBg: string
  badgeText: string
  headline: string
  subline: string
  bigValue: string
  bigUnit: string
  tagLabel: string
  tagCls: string
  primaryText: string
  btnStyle: { background: string }
  icon: 'cash' | 'goods' | 'discount'
}

const THEMES: Record<'cash' | 'goods' | 'discount', Theme> = {
  cash: {
    heroBg: 'linear-gradient(135deg,#8B5CF6 0%,#EC4899 52%,#FB923C 100%)',
    badgeText: '恭喜中得',
    headline: '这波直接回血，白捡的快乐',
    subline: '券已经躺进你的券包，下单自动抵扣，不用自己算',
    bigValue: '',
    bigUnit: '元',
    tagLabel: '现金券',
    tagCls: 'bg-[#FFF1F2] text-[#E11D48]',
    primaryText: '去挑点好吃的',
    btnStyle: { background: 'linear-gradient(135deg,#FB7185 0%,#FF4757 100%)' },
    icon: 'cash',
  },
  goods: {
    heroBg: 'linear-gradient(135deg,#059669 0%,#06B6D4 52%,#3B82F6 100%)',
    badgeText: '恭喜获得',
    headline: '摇中啦！这份直接请你吃',
    subline: '订单已经生成，到店把核销码给老板扫一下就行',
    bigValue: '免费',
    bigUnit: '拿',
    tagLabel: '商品券',
    tagCls: 'bg-[#ECFDF5] text-[#047857]',
    primaryText: '看我的订单',
    btnStyle: { background: 'linear-gradient(135deg,#10B981 0%,#0EA5A4 100%)' },
    icon: 'goods',
  },
  discount: {
    heroBg: 'linear-gradient(135deg,#6366F1 0%,#A855F7 52%,#F472B6 100%)',
    badgeText: '奖励到账',
    headline: '指定好物，直接给你打折',
    subline: '券已到账，买指定商品自动抵扣，结账时直接用',
    bigValue: '',
    bigUnit: '折',
    tagLabel: '折扣券',
    tagCls: 'bg-[#F5F3FF] text-[#6D28D9]',
    primaryText: '去看看好物',
    btnStyle: { background: 'linear-gradient(135deg,#8B5CF6 0%,#EC4899 100%)' },
    icon: 'discount',
  },
}

function resolveTheme(info: WinAwardInfo): Theme {
  const base = info.kind === 'goods' ? THEMES.goods : info.kind === 'item_discount' ? THEMES.discount : THEMES.cash
  if (base === THEMES.cash) {
    return { ...base, bigValue: money(info.amount_cent) }
  }
  if (base === THEMES.discount) {
    return { ...base, bigValue: discountText(info.discount_bps) }
  }
  return base
}

/** 使用条件：按券类型给出门店、门槛、适用范围、有效期、券码，保证下单前一眼看懂 */
function buildRows(info: WinAwardInfo, merchantName?: string) {
  const rows: Array<{ label: string; value: string }> = []
  rows.push({ label: '适用门店', value: merchantName ? `${merchantName}（本店通用）` : '本店通用' })

  if (info.kind === 'goods') {
    rows.push({ label: '券内含', value: info.title || '指定商品 1 份' })
    rows.push({ label: '怎么用', value: '到店出示核销码，店员扫码即用' })
  } else if (info.kind === 'item_discount') {
    const products = (info.product_names || []).filter(Boolean)
    rows.push({ label: '适用商品', value: products.length ? products.join('、') : '指定商品' })
    rows.push({ label: '优惠力度', value: `指定商品享 ${discountText(info.discount_bps)} 折` })
    if ((info.discount_cap_cent || 0) > 0) {
      rows.push({ label: '最多可减', value: `${money(info.discount_cap_cent)} 元` })
    }
    rows.push({
      label: '使用门槛',
      value: (info.min_spend_cent || 0) > 0 ? `订单满 ${money(info.min_spend_cent)} 元可用` : '无门槛，直接打折',
    })
  } else {
    rows.push({
      label: '使用门槛',
      value: (info.min_spend_cent || 0) > 0 ? `订单满 ${money(info.min_spend_cent)} 元可用` : '无门槛，直接抵现',
    })
    rows.push({ label: '怎么用', value: '本店下单结算时勾选该券即可' })
  }

  rows.push({ label: '有效期', value: deadlineText(info.expires_at) })
  if (info.code) rows.push({ label: '券码', value: info.code })
  return rows
}

export function WinAwardModal({ info, merchantName, onClose, onGoUse, onAgain }: WinAwardModalProps) {
  const visible = !!info
  const data: WinAwardInfo = info || { title: '', kind: 'cash' }
  const theme = resolveTheme(data)
  const rows = buildRows(data, merchantName)

  return (
    <Dialog open={visible} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="wm-sheet max-w-md gap-0 overflow-hidden rounded-3xl border-0 bg-white p-0">
        {/* 顶部主视觉：高饱和渐变 + 光斑，突出「摇中了」的情绪 */}
        <View className="wm-hero" style={{ background: theme.heroBg }}>
          <View className="wm-hero-blob wm-hero-blob-a" />
          <View className="wm-hero-blob wm-hero-blob-b" />
          {/* 中奖彩带：纯 CSS 粒子，营造揭晓仪式感 */}
          <View className="wm-confetti">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) => (
              <View key={i} className={`wm-cp wm-cp-${i}`} />
            ))}
          </View>
          <View className="flex flex-row items-center justify-between relative">
            <View className="flex flex-row items-center rounded-full bg-white bg-opacity-20 px-3 py-1">
              <Text className="text-xs font-bold text-white">{theme.badgeText}</Text>
            </View>
            <Text className="text-xs text-white opacity-70">组队摇券 · 刚摇到</Text>
          </View>
          <View className="relative flex flex-row items-center mt-4">
            <View className="wm-hero-icon">
              {theme.icon === 'goods' ? (
                <Gift size={22} color="#ffffff" />
              ) : theme.icon === 'discount' ? (
                <Ticket size={22} color="#ffffff" />
              ) : (
                <PartyPopper size={22} color="#ffffff" />
              )}
            </View>
            <Text className="block flex-1 ml-2 text-2xl font-black leading-snug text-white">{theme.headline}</Text>
          </View>
          <Text className="block relative mt-2 text-xs leading-relaxed text-white opacity-85">{theme.subline}</Text>
        </View>

        {/* 票根：面额 + 奖品名 + 使用条件 */}
        <View className="px-5 wm-body">
          <View className="wm-ticket">
            <View className="flex flex-row items-center justify-between px-5 pt-5">
              <View className="flex flex-row items-baseline">
                {data.kind === 'cash' ? (
                  <Text className="text-xl font-black text-[#FF4757] mr-1">¥</Text>
                ) : null}
                <Text className="wm-amount">{theme.bigValue}</Text>
                <Text className="ml-1 text-sm font-bold text-gray-900">{theme.bigUnit}</Text>
              </View>
              <Badge className={`rounded-full px-3 py-1 text-xs font-bold border-0 ${theme.tagCls}`}>
                {theme.tagLabel}
              </Badge>
            </View>
            <Text className="block px-5 mt-2 text-base font-black text-gray-900">{data.title}</Text>

            <View className="wm-perf" />

            <View className="px-5 pb-5">
              <Text className="block text-xs font-bold text-gray-400">使用条件</Text>
              <View className="mt-1">
                {rows.map((row) => (
                  <View key={row.label} className="flex flex-row items-start py-2">
                    <Text className="text-xs text-gray-400 w-16 shrink-0">{row.label}</Text>
                    <Text className="block flex-1 text-xs font-semibold leading-relaxed text-gray-800 text-right">
                      {row.value}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          </View>

          <View className="mt-4">
            <Button
              className="w-full h-12 rounded-full text-base font-black text-white border-0"
              style={theme.btnStyle}
              onClick={onGoUse}
            >
              {theme.primaryText}
            </Button>
            <Button
              className="w-full h-10 mt-2 rounded-full bg-gray-50 text-gray-500 border-0 text-xs font-semibold"
              onClick={onAgain}
            >
              先放着，再摇一把
            </Button>
          </View>
        </View>
      </DialogContent>
    </Dialog>
  )
}

export default WinAwardModal
