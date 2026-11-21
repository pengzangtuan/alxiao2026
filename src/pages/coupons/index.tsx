import { useCallback, useEffect, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { Network } from '@/network'
import { ensureLogin } from '@/lib/silent-login'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/utils'
import { Ticket, Egg, QrCode } from 'lucide-react-taro'

/** 组队摇券券（team_coupon 模块） */
interface TeamVoucher {
  id: string
  merchant_id: number
  kind: 'cash' | 'goods' | 'item_discount'
  title: string
  amount_cent: number
  min_spend_cent: number
  discount_bps: number
  discount_cap_cent: number
  product_names: string[]
  product_id?: string | null
  order_id?: string | null
  status: string
  code: string
  expires_at: string | null
}

function teamVoucherStatusMeta(status: string): { label: string; cls: string } {
  switch (status) {
    case 'unused':
      return { label: '可使用', cls: 'bg-emerald-50 text-emerald-600' }
    case 'used':
      return { label: '已使用', cls: 'bg-gray-100 text-gray-500' }
    default:
      return { label: '已过期', cls: 'bg-gray-100 text-gray-400' }
  }
}

interface DiscountCoupon {
  id: string
  code: string
  user_id: string
  merchant_id: number
  package_id: string | null
  title: string
  discount_rate: string
  discount_cap: string
  min_spend: string
  status: string
  source: string
  group_id: string | null
  used_order_id: string | null
  locked_at: string | null
  used_at: string | null
  expire_at: string | null
  created_at: string
  merchant_name?: string | null
}

type FilterKey = 'all' | 'unused' | 'used' | 'expired'

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'unused', label: '可使用' },
  { key: 'used', label: '已使用' },
  { key: 'expired', label: '已过期' },
]

function statusMeta(status: string): { label: string; cls: string } {
  switch (status) {
    case 'unused':
      return { label: '可使用', cls: 'bg-emerald-50 text-emerald-600' }
    case 'locked':
      return { label: '使用中', cls: 'bg-amber-50 text-amber-600' }
    case 'used':
      return { label: '已使用', cls: 'bg-gray-100 text-gray-500' }
    default:
      return { label: '已过期', cls: 'bg-gray-100 text-gray-400' }
  }
}

export default function CouponsPage() {
  const [userId, setUserId] = useState('')
  const [list, setList] = useState<DiscountCoupon[]>([])
  const [teamVouchers, setTeamVouchers] = useState<TeamVoucher[]>([])
  const [filter, setFilter] = useState<FilterKey>('unused')
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    if (!userId) return
    setLoading(true)
    try {
      const [couponRes, teamRes] = await Promise.all([
        Network.request({ url: `/api/coupons/${userId}` }),
        Network.request({ url: '/api/team-coupon/vouchers' }).catch((e) => {
          console.log('[Coupons] 组队摇券列表加载失败（可能未登录模块）:', e)
          return null
        }),
      ])
      console.log('[Coupons] 优惠券列表响应:', couponRes.data)
      const data = (couponRes.data?.data || couponRes.data) as DiscountCoupon[]
      if (Array.isArray(data)) setList(data)
      const teamData = (teamRes?.data?.data || []) as TeamVoucher[]
      if (Array.isArray(teamData)) setTeamVouchers(teamData)
    } catch (e) {
      console.error('[Coupons] 加载失败:', e)
    } finally {
      setLoading(false)
    }
  }, [userId])

  useDidShow(() => {
    if (!userId) {
      ensureLogin()
        .then((id) => setUserId(id))
        .catch((e) => {
          console.error('[Coupons] 静默登录失败:', e)
          Taro.showToast({ title: '登录失败，请稍后重试', icon: 'none' })
        })
      return
    }
    load()
  })

  useEffect(() => {
    if (userId) load()
  }, [userId, load])

  // 组队摇券的券在 discount_coupons 与 team_coupon_vouchers 各有一份记录，
  // 这里排除前者，统一由下方「组队摇券」分区的 TeamVoucherCard 展示，避免同一张券出现两次
  const filtered = list
    .filter((c) => c.source !== 'team_coupon')
    .filter((c) => {
      if (filter === 'all') return true
      if (filter === 'unused') return c.status === 'unused' || c.status === 'locked'
      if (filter === 'used') return c.status === 'used'
      return c.status === 'expired'
    })

  const filteredTeam = teamVouchers.filter((v) => {
    if (filter === 'all') return true
    if (filter === 'unused') return v.status === 'unused'
    if (filter === 'used') return v.status === 'used'
    return v.status === 'expired'
  })

  const isEmpty = filtered.length === 0 && filteredTeam.length === 0

  const goShopping = () => Taro.switchTab({ url: '/pages/index/index' })

  return (
    <View className="min-h-screen" style={{ backgroundColor: '#F9FAFB' }}>
      {/* 头部 */}
      <View
        className="px-4 pt-12 pb-6"
        style={{ background: 'linear-gradient(180deg, #FFE5EC 0%, #FFE5EC 14%, #FFF1F2 58%, rgba(249,250,251,0) 100%)' }}
      >
        <Text className="block text-2xl font-black" style={{ color: '#1c1917' }}>我的优惠券</Text>
        <Text className="block text-xs mt-1" style={{ color: '#78716c' }}>优惠券 · 下单时自动抵扣</Text>
      </View>

      {/* 状态筛选 */}
      <View className="px-4">
        <Tabs value={filter} onValueChange={(v) => setFilter(v as FilterKey)}>
          <TabsList className="w-full">
            {FILTERS.map((f) => (
              <TabsTrigger key={f.key} value={f.key} className="flex-1">
                {f.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </View>

      {/* 券列表 */}
      <View className="px-4 mt-4 pb-8">
        {loading ? (
          <Text className="block text-center text-sm text-gray-400 py-16">加载中…</Text>
        ) : isEmpty ? (
          <View className="flex flex-col items-center py-16">
            <Ticket size={48} color="#D1D5DB" />
            <Text className="block text-sm text-gray-400 mt-3">暂无优惠券</Text>
            <Text className="block text-xs text-gray-300 mt-1">参与组队摇券，有机会获得优惠券</Text>
            <Button className="mt-4 btn-spring" variant="secondary" size="sm" hoverClass="btn-spring-hover" hoverStayTime={120} onClick={goShopping}>去逛逛</Button>
          </View>
        ) : (
          <>
            {filtered.map((c, ci) => <CouponCard key={c.id} coupon={c} delay={Math.min(ci, 8) * 60} />)}
            {filteredTeam.length > 0 && (
              <>
                <View className="flex flex-row items-center gap-2 mt-2 mb-3">
                  <Egg size={16} color="#FF4757" />
                  <Text className="block text-sm font-bold text-gray-700">组队摇券</Text>
                </View>
                {filteredTeam.map((v, vi) => <TeamVoucherCard key={v.id} voucher={v} delay={Math.min(vi, 8) * 60} />)}
              </>
            )}
          </>
        )}
      </View>
    </View>
  )
}

function CouponCard({ coupon, delay }: { coupon: DiscountCoupon; delay?: number }) {
  const meta = statusMeta(coupon.status)
  const disabled = coupon.status === 'used' || coupon.status === 'expired'
  const rate = coupon.discount_rate ? String(parseFloat(coupon.discount_rate)) : '0'
  const cap = parseFloat(coupon.discount_cap || '0')
  const min = parseFloat(coupon.min_spend || '0')
  return (
    <Card className="mb-3 overflow-hidden card-anim" style={delay ? { animationDelay: `${delay}ms` } : undefined}>
      <CardContent className="p-0">
        <View className="flex flex-row items-stretch">
          <View
            className="w-24 shrink-0 flex flex-col items-center justify-center py-4"
            style={{
              background: disabled
                ? 'linear-gradient(135deg,#cbd5e1,#94a3b8)'
                : 'linear-gradient(135deg,#FF4757,#FB7185)',
            }}
          >
            <Text className="block text-3xl font-black text-white">{rate}<Text className="text-base">折</Text></Text>
            <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.9)' }}>
              {cap > 0 ? `最高减¥${cap}` : '优惠券'}
            </Text>
          </View>
          <View className="flex-1 p-4">
            <View className="flex flex-row items-center">
              <Text className="block text-base font-bold text-gray-800">{coupon.title}</Text>
              <Badge variant="outline" className={`ml-2 ${meta.cls}`}>{meta.label}</Badge>
            </View>
            {coupon.merchant_name ? (
              <Text className="block text-xs text-gray-500 mt-1">{coupon.merchant_name}</Text>
            ) : null}
            <Text className="block text-xs text-gray-400 mt-1">
              {min > 0 ? `满${min}元可用` : '无门槛'} · 券码 {coupon.code}
            </Text>
            <Text className="block text-xs text-gray-400 mt-1">
              {coupon.expire_at ? `有效期至 ${formatDateTime(coupon.expire_at)}` : '长期有效'}
            </Text>
            {coupon.status === 'locked' ? (
              <Text className="block text-xs mt-1" style={{ color: '#B45309' }}>
                订单待支付中占用，超时未支付会自动退回
              </Text>
            ) : null}
          </View>
        </View>
      </CardContent>
    </Card>
  )
}
/** 组队摇券券卡片：商品券突出核销码，现金券/折扣券展示面额 */
function TeamVoucherCard({ voucher, delay }: { voucher: TeamVoucher; delay?: number }) {
  const meta = teamVoucherStatusMeta(voucher.status)
  const disabled = voucher.status !== 'unused'
  const isGoods = voucher.kind === 'goods'
  const isCash = voucher.kind === 'cash'
  const zhe = voucher.discount_bps > 0 ? (voucher.discount_bps / 1000).toFixed(voucher.discount_bps % 1000 === 0 ? 0 : 1) : ''
  // 商品券对应一笔组队摇券订单，点击卡片直达订单详情（核销码/门店信息都在订单页）
  const openOrder = () => {
    if (voucher.status !== 'unused') return
    // 指定商品券：直达商品详情页，可直接下单购买
    if (voucher.kind === 'item_discount' && voucher.product_id) {
      Taro.navigateTo({ url: `/pages/package-detail/index?id=${voucher.product_id}` })
      return
    }
    if (isGoods && voucher.order_id) {
      Taro.navigateTo({ url: `/pages/order-detail/index?id=${voucher.order_id}` })
    }
  }

  return (
    <Card className="mb-3 overflow-hidden card-anim" style={delay ? { animationDelay: `${delay}ms` } : undefined} onClick={openOrder}>
      <CardContent className="p-0">
        <View className="flex flex-row items-stretch">
          <View
            className="w-24 shrink-0 flex flex-col items-center justify-center py-4"
            style={{
              background: disabled
                ? 'linear-gradient(135deg,#cbd5e1,#94a3b8)'
                : 'linear-gradient(135deg,#FF8FB3,#FFB86B)',
            }}
          >
            {isCash ? (
              <>
                <Text className="block text-3xl font-black text-white">
                  ¥{Math.round(voucher.amount_cent / 100)}
                </Text>
                <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.9)' }}>
                  {voucher.min_spend_cent > 0 ? `满${Math.round(voucher.min_spend_cent / 100)}元可用` : '无门槛'}
                </Text>
              </>
            ) : isGoods ? (
              <>
                <QrCode size={28} color="#fff" />
                <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.9)' }}>商品券</Text>
              </>
            ) : (
              <>
                <Text className="block text-3xl font-black text-white">
                  {zhe}<Text className="text-base">折</Text>
                </Text>
                <Text className="block text-xs mt-1" style={{ color: 'rgba(255,255,255,0.9)' }}>指定商品</Text>
              </>
            )}
          </View>
          <View className="flex-1 p-4">
            <View className="flex flex-row items-center">
              <Text className="block text-base font-bold text-gray-800">{voucher.title}</Text>
              <Badge variant="outline" className={`ml-2 ${meta.cls}`}>{meta.label}</Badge>
            </View>
            {voucher.kind === 'item_discount' && voucher.product_names?.length > 0 ? (
              <Text className="block text-xs text-gray-500 mt-1">
                限：{voucher.product_names.join('、')}
              </Text>
            ) : null}
            {isGoods && voucher.status === 'unused' ? (
              <View className="mt-2 bg-gray-50 rounded-lg px-2 py-1">
                <Text className="block text-xs" style={{ color: '#B45309' }}>
                  到店出示核销码：{voucher.code}
                </Text>
                <Text className="block text-xs mt-1" style={{ color: '#B45309' }}>
                  点击卡片查看订单详情 →
                </Text>
              </View>
            ) : (
              <Text className="block text-xs text-gray-400 mt-1">券码 {voucher.code}</Text>
            )}
            {voucher.kind === 'item_discount' && voucher.product_id && voucher.status === 'unused' ? (
              <Text className="block text-xs mt-1 font-medium" style={{ color: '#FF4757' }}>
                点击卡片选购该商品，下单自动抵扣 →
              </Text>
            ) : null}
            <Text className="block text-xs text-gray-400 mt-1">
              {voucher.expires_at ? `有效期至 ${formatDateTime(voucher.expires_at)}` : '长期有效'}
            </Text>
          </View>
        </View>
      </CardContent>
    </Card>
  )
}
