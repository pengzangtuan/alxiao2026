import { useEffect, useState } from 'react'
import Taro from '@tarojs/taro'
import { View, Text, ScrollView } from '@tarojs/components'
import { Crown, Tag, Gift, X, ChevronRight } from 'lucide-react-taro'
import { SmartImage } from '@/components/smart-image'
import type { CSSProperties } from 'react'

/**
 * 奖品共享元素转场（Shared Element Transition）
 * 点击奖品卡片后，卡片容器连续平滑缩放为居中的奖品详情弹窗（尺寸与原 Dialog 一致），
 * 背景同步轻微缩小并淡入遮罩；关闭时按原路径反向缩回卡片位置。
 */

export interface PrizeHeroPrize {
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
  probability?: number | string | null
  discount_rate?: number | string | null
  discount_cap?: number | string | null
}

export interface PrizeHeroOrigin {
  top: number
  left: number
  width: number
  height: number
}

const ENTER_MS = 420
const EXIT_MS = 320
// Material emphasized 减速曲线：前段加速后段长缓冲，比线性/常规 ease 更顺滑
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'

const TYPE_META: Record<string, {
  label: string
  detailLabel: string
  badgeBg: string
  cardBg: string
  accent: string
  arrowBg: string
  arrowColor: string
}> = {
  free_meal: {
    label: '免单福利',
    detailLabel: '免单福利',
    badgeBg: 'linear-gradient(135deg, #FF9F2E 0%, #FF7A1A 100%)',
    cardBg: 'linear-gradient(160deg, #FFE58A 0%, #FFC85A 46%, #FFB34D 100%)',
    accent: '#F08300',
    arrowBg: '#FFE2A6',
    arrowColor: '#E88712',
  },
  coupon: {
    label: '优惠',
    detailLabel: '优惠券',
    badgeBg: 'linear-gradient(135deg, #3BC96F 0%, #24B653 100%)',
    cardBg: 'linear-gradient(160deg, #B8F4B3 0%, #8FE7A8 48%, #78D99C 100%)',
    accent: '#21B55A',
    arrowBg: '#DDF7CF',
    arrowColor: '#21A55A',
  },
  product: {
    label: '实物',
    detailLabel: '实物商品',
    badgeBg: 'linear-gradient(135deg, #FF5A71 0%, #F43F5E 100%)',
    cardBg: 'linear-gradient(160deg, #FFC1D0 0%, #FF9DAB 50%, #FF8FA5 100%)',
    accent: '#F04461',
    arrowBg: '#FFDCE2',
    arrowColor: '#E83A5A',
  },
}

const toNum = (v: number | string | null | undefined): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

const TypeIcon = ({ prizeType, size }: { prizeType: string; size: number }) => {
  if (prizeType === 'free_meal') return <Crown size={size} color="#FFFFFF" strokeWidth={2.4} />
  if (prizeType === 'coupon') return <Tag size={size} color="#FFFFFF" strokeWidth={2.4} />
  return <Gift size={size} color="#FFFFFF" strokeWidth={2.4} />
}

// H5 端实测卡片圆角，保证转场第一帧与卡片完全重合；小程序端 rounded-xl 对应 12px
const measureOriginRadius = (id: string): number => {
  if (Taro.getEnv() !== Taro.ENV_TYPE.WEB) return 12
  try {
    const el = document.getElementById(`prize-card-${id}`)
    const r = el ? parseFloat(window.getComputedStyle(el).borderTopLeftRadius) : NaN
    return Number.isFinite(r) && r > 0 ? r : 12
  } catch {
    return 12
  }
}

/** 捕获奖品卡片在当前视口中的位置，作为共享元素转场起点 */
export function capturePrizeCardRect(id: string): Promise<PrizeHeroOrigin | null> {
  return new Promise((resolve) => {
    Taro.createSelectorQuery()
      .select(`#prize-card-${id}`)
      .boundingClientRect()
      .exec((res) => {
        const rect = res && res[0]
        if (rect && typeof rect.top === 'number' && rect.width > 0) {
          resolve({ top: rect.top, left: rect.left, width: rect.width, height: rect.height })
        } else {
          resolve(null)
        }
      })
  })
}

interface HeroMetrics {
  dialogW: number
  heroH: number
  radius: number
}

interface PrizeHeroTransitionProps {
  prize: PrizeHeroPrize
  origin: PrizeHeroOrigin | null
  closing: boolean
  onClose: () => void
}

export function PrizeHeroTransition({ prize, origin, closing, onClose }: PrizeHeroTransitionProps) {
  const win = Taro.getSystemInfoSync()
  const winW = win.windowWidth
  const winH = win.windowHeight

  const [ready, setReady] = useState(false)
  const [metrics, setMetrics] = useState<HeroMetrics | null>(null)
  const [contentH, setContentH] = useState<number | null>(null)
  const [originRadius] = useState<number>(() => measureOriginRadius(prize.id))

  useEffect(() => {
    // 等待首帧按卡片原位绘制完成后再展开，保证动画起点准确
    const timer = setTimeout(() => setReady(true), 80)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    let cancelled = false

    const fallback: HeroMetrics = {
      dialogW: Math.round(winW - 32),
      heroH: Math.round(winH * 0.28),
      radius: 16,
    }

    // 探针节点与原 Dialog 使用完全相同的宽度/头图高度/圆角类，
    // 运行时实测出目标弹窗尺寸，保证跨端与旧弹窗大小一致
    Taro.createSelectorQuery()
      .select('#prize-hero-probe')
      .boundingClientRect()
      .exec((res) => {
        if (cancelled) return
        const r = res && res[0]
        const measured: HeroMetrics =
          r && r.width > 0 && r.height > 0
            ? {
                dialogW: Math.round(r.width),
                heroH: Math.round(r.height),
                radius: measureExpandedRadius(),
              }
            : fallback
        setMetrics(measured)

        // 内容按目标弹窗宽度布局后，再实测其自然高度，作为容器目标高度
        setTimeout(() => {
          if (cancelled) return
          Taro.createSelectorQuery()
            .select('#prize-hero-content')
            .boundingClientRect()
            .exec((res2) => {
              if (cancelled) return
              const c = res2 && res2[0]
              setContentH(c && c.height > 0 ? Math.ceil(c.height) : 300)
            })
        }, 50)
      })

    // 测量异常兜底：600ms 后仍未就绪则按默认尺寸展开
    const guard = setTimeout(() => {
      if (cancelled) return
      setMetrics((prev) => prev || fallback)
      setContentH((prev) => (prev === null ? 300 : prev))
    }, 600)

    return () => {
      cancelled = true
      clearTimeout(guard)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // rect 捕获失败时兜底为屏幕居中的卡片尺寸，仍走同一转场
  const rect: PrizeHeroOrigin = origin || {
    top: Math.round(winH * 0.35),
    left: Math.round((winW - winW * 0.42) / 2),
    width: Math.round(winW * 0.42),
    height: Math.round((winW * 0.42) / 0.82),
  }

  const expanded = ready && metrics !== null && contentH !== null && !closing
  const ms = closing ? EXIT_MS : ENTER_MS
  const meta = TYPE_META[prize.prize_type] || TYPE_META.product
  const probability = Math.max(0, Math.min(100, toNum(prize.probability)))

  const dialogW = metrics ? metrics.dialogW : Math.round(winW - 32)
  const heroH = metrics ? metrics.heroH : Math.round(winH * 0.28)
  const dialogH = Math.min(heroH + (contentH ?? 300), winH - 40)
  // 内容超过可用高度时启用内滚
  const scrollMode = heroH + (contentH ?? 0) > winH - 40
  const dialogTop = Math.round((winH - dialogH) / 2)
  const dialogLeft = Math.round((winW - dialogW) / 2)

  const rows: { label: string; value: string; highlight?: boolean }[] = []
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

  // top/left/width/height 为运行时实测值，动态拼接 px 避免编译期单位转换造成错位
  const containerStyle: CSSProperties = {
    position: 'absolute',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    top: `${expanded ? dialogTop : rect.top}px`,
    left: `${expanded ? dialogLeft : rect.left}px`,
    width: `${expanded ? dialogW : rect.width}px`,
    height: `${expanded ? dialogH : rect.height}px`,
    borderRadius: `${expanded ? (metrics ? metrics.radius : 16) : originRadius}px`,
    boxShadow: expanded ? '0 24px 64px rgba(25, 18, 10, 0.32)' : '0 10px 20px rgba(255,128,60,0.12)',
    transition: `all ${ms}ms ${EASE}`,
  }

  const contentNode = (
    <View
      id="prize-hero-content"
      className="px-5 pt-4 pb-8"
      style={{ width: `${dialogW}px`, marginLeft: 'auto', marginRight: 'auto' }}
    >
      <View className="flex flex-row items-center gap-2">
        <Text className="block text-lg font-bold text-[#202124] flex-1" numberOfLines={2}>{prize.name}</Text>
        <View className="flex flex-row items-center gap-1 rounded-full pl-1 pr-2 py-1 shrink-0" style={{ background: meta.badgeBg }}>
          <TypeIcon prizeType={prize.prize_type} size={13} />
          <Text className="block text-xs font-bold text-white">{meta.detailLabel}</Text>
        </View>
      </View>

      {prize.description ? (
        <Text className="block text-sm leading-relaxed mt-2" style={{ color: '#6B7280' }}>{prize.description}</Text>
      ) : null}

      {rows.length > 0 && (
        <View className="rounded-xl mt-3 px-4 py-2" style={{ backgroundColor: '#F7F8FA' }}>
          {rows.map((r) => (
            <View key={r.label} className="flex flex-row items-center justify-between py-2">
              <Text className="block text-sm" style={{ color: '#8A8F98' }}>{r.label}</Text>
              <Text className="block text-sm font-semibold" style={{ color: r.highlight ? '#FF4D5E' : '#202124' }}>{r.value}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  )

  return (
    <View style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 300 }} catchMove>
      {/* 尺寸探针：与原 Dialog 相同的宽度 / 头图高度 / 圆角，仅用于实测，不显示 */}
      <View
        id="prize-hero-probe"
        className="h-56 w-[calc(100%_-_2rem)] max-w-lg rounded-2xl"
        style={{ position: 'fixed', top: 0, left: 0, opacity: 0, pointerEvents: 'none', zIndex: -1 }}
      />

      {/* 背景遮罩：随容器展开同步淡入 */}
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(24, 20, 16, 0.5)',
          opacity: expanded ? 1 : 0,
          transition: `opacity ${ms}ms ${EASE}`,
        }}
        onClick={onClose}
      />

      {/* 共享元素容器：奖品卡片 → 居中的详情弹窗 */}
      <View style={containerStyle}>
        {/* 奖品图：从卡片尺寸连续缩放为详情头图 */}
        <View
          style={{
            position: 'relative',
            flexShrink: 0,
            width: '100%',
            height: `${expanded ? heroH : rect.height}px`,
            backgroundColor: '#F5F0EA',
            transition: `height ${ms}ms ${EASE}`,
          }}
        >
          {prize.image_url ? (
            <SmartImage src={prize.image_url} className="w-full h-full" mode="aspectFill" placeholderClass="bg-transparent" />
          ) : (
            <View className="w-full h-full flex items-center justify-center" style={{ background: meta.cardBg }}>
              <Gift size={48} color="rgba(255,255,255,0.9)" />
            </View>
          )}

          {/* 卡片图层：展开后淡出，关闭时随容器还原为卡片形态 */}
          <View
            className={`absolute top-2 left-2 right-2 flex flex-row items-center justify-between transition-opacity duration-150 ${expanded ? 'opacity-0' : 'opacity-100'}`}
          >
            <View className="flex flex-row items-center gap-1 rounded-full pl-1 pr-2 py-1" style={{ background: meta.badgeBg }}>
              <TypeIcon prizeType={prize.prize_type} size={13} />
              <Text className="block text-xs font-bold" style={{ color: '#FFF7E8' }}>{meta.label}</Text>
            </View>
            <View className="flex flex-row items-center gap-1 rounded-full px-2 py-1" style={{ background: 'rgba(255,255,255,0.94)' }}>
              <Text className="block text-xs font-medium" style={{ color: '#4A4A4A' }}>份数</Text>
              <Text className="block text-sm font-black" style={{ color: meta.accent }}>{probability}%</Text>
            </View>
          </View>

          <View
            className={`absolute left-2 right-2 bottom-2 flex flex-row items-center justify-between rounded-full pl-3 pr-2 py-1 transition-opacity duration-150 ${expanded ? 'opacity-0' : 'opacity-100'}`}
            style={{ background: 'rgba(255,255,255,0.96)', boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}
          >
            <Text className="text-sm font-bold truncate" style={{ color: '#202124' }}>{prize.name}</Text>
            <View className="w-5 h-5 rounded-full flex items-center justify-center shrink-0" style={{ background: meta.arrowBg }}>
              <ChevronRight size={12} color={meta.arrowColor} strokeWidth={3} />
            </View>
          </View>
        </View>

        {/* 详情内容：容器展开过程中淡入；高度受限时启用内滚 */}
        <View
          className={`transition-all ${closing ? 'duration-150' : 'duration-300 delay-100'} ${expanded ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}`}
          style={expanded && scrollMode ? { flex: 1, minHeight: 0, overflow: 'hidden' } : { flexShrink: 0 }}
        >
          {expanded && scrollMode ? (
            <ScrollView scrollY style={{ height: '100%' }}>{contentNode}</ScrollView>
          ) : (
            contentNode
          )}
        </View>

        {/* 关闭按钮 */}
        <View
          className={`absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center transition-all duration-200 ${expanded ? 'opacity-100 scale-100' : 'opacity-0 scale-75'}`}
          style={{ background: 'rgba(255,255,255,0.92)', boxShadow: '0 2px 10px rgba(0,0,0,0.15)', zIndex: 5 }}
          onClick={onClose}
        >
          <X size={16} color="#202124" strokeWidth={2.4} />
        </View>
      </View>
    </View>
  )
}

// H5 端读取探针的圆角（rounded-2xl 在 H5 的换算值），保证展开帧与原弹窗圆角一致
function measureExpandedRadius(): number {
  if (Taro.getEnv() !== Taro.ENV_TYPE.WEB) return 16
  try {
    const el = document.getElementById('prize-hero-probe')
    const r = el ? parseFloat(window.getComputedStyle(el).borderTopLeftRadius) : NaN
    return Number.isFinite(r) && r > 0 ? r : 16
  } catch {
    return 16
  }
}
