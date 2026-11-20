import { useState, useEffect, useMemo, useRef } from 'react'
import Taro, { useRouter, useShareAppMessage, useDidShow, useLoad } from '@tarojs/taro'
import { View, Text, Image } from '@tarojs/components'
import { Network } from '@/network'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { PopAlert } from '@/components/pop-alert'
import { copyText } from '@/lib/clipboard'
import { goLoginPage } from '@/utils/login-redirect'
import { Crown, Gift, Users, Share2, Trophy, Sparkles, CircleAlert, MapPin, Navigation, Coins, TicketPercent } from 'lucide-react-taro'
import {
  TEAM_SHARE_COPIES,
  TEAM_SHARE_COVERS,
  getShareCopy,
  getShareCover,
  nextShareIndex,
} from '@/lib/team-share'
import './index.css'

interface PrizeItem {
  id: string
  name: string
  probability: number
  image_url: string | null
  prize_type?: string
}

interface MerchantInfo {
  id: number
  name: string
  address: string | null
  phone: string | null
  logo: string | null
  latitude?: number | null
  longitude?: number | null
}

interface PackageInfo {
  id: string
  name: string
  description: string | null
  price: number
  original_price: number | null
  cover_image: string | null
}

interface Member {
  id: string
  user_id: string
  role: 'leader' | 'member'
  is_leader?: boolean
  nick_name: string | null
  avatar_url: string | null
  joined_at: string
  drew_at: string | null
  is_winner: boolean
  prize_id?: string | null
  prize_name: string | null
  prize_type?: string | null
  prize_image?: string | null
  redemption_code?: string | null
  refund_amount?: number | null
  refund_status?: string | null
  coupon_code?: string | null
  discount_rate?: number | null
  discount_cap?: number | null
  product_name?: string | null
}

interface Group {
  id: string
  merchant_id: number
  package_id: string
  order_id?: string
  leader_order_id?: string
  leader_id?: string
  leader_user_id?: string
  is_leader?: boolean
  is_member?: boolean
  status: 'active' | 'full' | 'expired' | 'drawed'
  invite_code: string
  expires_at: string
  created_at: string
  current_count?: number
  team_size?: number
  leader_prize_name: string | null
  leader_refunded?: boolean
  members: Member[]
  merchant?: MerchantInfo
  package?: PackageInfo
  leader_prize?: PrizeItem
  member_prizes?: PrizeItem[]
  leader_bonus_prizes?: PrizeItem[]
  leader_bonus_rate?: number
}


export default function TeamLotteryPage() {
  const router = useRouter()
  const [packageId, setPackageId] = useState<string>('')
  const [inviteCode, setInviteCode] = useState<string>('')
  const [userId, setUserId] = useState<string>('')
  const [orderId, setOrderId] = useState<string>('')
  // 邀请链接场景下 merchant_id 会在拉到预览后动态设置为队伍的 merchant_id
  const [merchantId, setMerchantId] = useState<number>(0)

  const [teamStatus, setTeamStatus] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [orders, setOrders] = useState<any[]>([])
  const [group, setGroup] = useState<Group | null>(null)
  const [creating, setCreating] = useState(false)
  const [joining, setJoining] = useState(false)
  const [toast, setToast] = useState('')
  // 邀请预览的错误态（邀请码无效/队伍已结束）
  const [previewError, setPreviewError] = useState<string>('')
  // 邀请链接预览：仅通过 invite_code 拉到的未加入队伍
  const [previewGroup, setPreviewGroup] = useState<Group | null>(null)
  const loginPromptShownRef = useRef(false)

  // 盲盒动画统一在 lottery/index 页实现，本页仅展示队伍状态

  // 未登录点邀请链接/开团/入队的拦截提示
  const [loginTip, setLoginTip] = useState('')

  // 中奖核销二维码（免单福利/商品）
  const [winnerQrUrl, setWinnerQrUrl] = useState('')
  const [winnerQrLoading, setWinnerQrLoading] = useState(false)

  // 同时支持 merchant_id/merchantId、package_id/packageId、order_id/orderId 两种命名风格
  const applyParams = (raw: Record<string, any>) => {
    const params = raw || {}
    const mid = Number(params.merchant_id || params.merchantId || 0)
    const pid = String(params.package_id || params.packageId || '')
    const code = String(params.invite_code || params.inviteCode || '').toUpperCase()
    const oid = String(params.order_id || params.orderId || '')
    const isLoggedIn = !!Taro.getStorageSync('is_logged_in')
    const storedUserId = Taro.getStorageSync('user_id') || ''
    // 游客 user_id 仅用于浏览邀请队伍，不得视为已登录或用于入队。
    let uid = isLoggedIn ? storedUserId : ''
    if (!uid) {
      Taro.removeStorageSync('user_id')
    }
    if (pid) setPackageId((prev) => prev || pid)
    // 分享进入时 invite_code 只在有值时更新，避免 onShow 空参数把它覆盖掉
    if (code) setInviteCode((prev) => prev || code)
    if (oid) setOrderId((prev) => prev || oid)
    setMerchantId((prev) => {
      if (mid && !prev) return mid
      return prev
    })
    setUserId(uid)
  }

  // onLoad 一定带 query（含分享卡片进入的 invite_code），冷启动/分享进入都从这里读参数
  useLoad((options) => {
    // 微信分享卡片冷启动：useLoad 的 options 与 getEnterOptionsSync().query 可能不一致，合并兜底，确保 invite_code 必被解析
    let enterQuery: Record<string, any> = {}
    try {
      const enter = (Taro as any).getEnterOptionsSync?.()
      enterQuery = enter?.query || {}
    } catch (e) {}
    applyParams({ ...enterQuery, ...(options || {}) })
  })

  // 从登录页/盲盒页返回后重新读取并刷新（兼容 iOS 参数延迟到达）
  useDidShow(() => {
    applyParams(router.params || ({} as Record<string, unknown>))
  })

  // 邀请预览：只要 inviteCode 有值就独立触发（不依赖 userId/merchantId 等）
  useEffect(() => {
    if (!inviteCode) return
    let cancelled = false
    const run = async () => {
      setLoading(true)
      setPreviewError('')
      setPreviewGroup(null)
      try {
        const isLoggedIn = !!Taro.getStorageSync('is_logged_in')
        const uid = isLoggedIn ? (Taro.getStorageSync('user_id') || '') : ''
        const res = await Network.request({ url: `/api/team-lottery/groups/by-code/${inviteCode}${uid ? `?user_id=${encodeURIComponent(uid)}` : ''}` })
        const preview = res.data?.data as Group | null
        const memberIds = (preview?.members || []).map((m) => m.user_id)
        console.log('[TeamLottery] invite preview inviteCode=', inviteCode, 'uid=', uid, 'memberIds=', JSON.stringify(memberIds), 'alreadyIn=', uid ? memberIds.includes(uid) : false)
        if (cancelled) return
        if (!preview) {
          setPreviewError(res.data?.msg || '邀请码无效')
        } else {
          setPreviewGroup(preview)
          const previewMerchantId = Number(preview.merchant_id || merchantId || 0)
          if (previewMerchantId && !merchantId) {
            setMerchantId(previewMerchantId)
          }
          // 邀请预览态也要展示「和发起页一致」的门店信息 + 该门店的奖品配置
          if (previewMerchantId) {
            try {
              const previewPid = preview.package_id || packageId
              const statusRes = await Network.request({
                url: `/api/team-lottery/merchants/${previewMerchantId}/status${previewPid ? `?package_id=${previewPid}` : ''}`,
              })
              console.log('[TeamLottery] invite preview merchant status', statusRes.data)
              if (!cancelled) setTeamStatus(statusRes.data?.data || null)
            } catch (e) {
              console.warn('[TeamLottery] invite preview status error', e)
            }
          }
          // 如果当前用户已经在队伍里，直接展示队伍
          if (uid && preview.members?.some((m) => m.user_id === uid)) {
            setGroup(preview)
            setPreviewGroup(null)
          }
        }
      } catch (e: any) {
        if (!cancelled) setPreviewError(e?.message || '邀请链接无效')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    run()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviteCode])

  // 店内组队加载：有 merchantId + userId 时触发（仅店内开团/无邀请码场景）
  useEffect(() => {
    const currentInviteCode = inviteCode
    const uid = userId
    const mid = merchantId
    if (!mid || !uid) return
    // 邀请链接场景：队伍预览完全由 inviteCode 的 useEffect 负责，
    // 绝不能跑 loadAll 用 my-groups 把自己（或旧）队伍覆盖成"团长页面"，导致好友看不到"加入队伍"按钮
    if (currentInviteCode) return
    loadAll(uid)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [merchantId, userId])

  // 分享数据用 ref 保存并在每次渲染时同步，避免 useShareAppMessage 闭包捕获到过期的
  // group/inviteCode（Taro 分享回调闭包陷阱），导致分享链接丢失 invite_code，
  // 好友打开后无法进入"加入队伍"预览页
  const shareDataRef = useRef<{ inviteCode: string; packageId: string; merchantId: number }>({
    inviteCode: '',
    packageId: '',
    merchantId: 0,
  })
  shareDataRef.current = {
    inviteCode: inviteCode || group?.invite_code || previewGroup?.invite_code || '',
    packageId: group?.package_id || previewGroup?.package_id || packageId,
    merchantId: merchantId || group?.merchant_id || previewGroup?.merchant_id || 0,
  }
  // 持久化最新 invite_code 到 storage：微信端分享时若遇 group 异步加载的时序问题，
  // 分享回调可从 storage 兜底，确保分享链接必带邀请码（好友才能进入"加入队伍"预览）
  if (shareDataRef.current.inviteCode) {
    try { Taro.setStorageSync('team_share_invite_code', shareDataRef.current.inviteCode) } catch (e) {}
  }

  // 分享话术 / 封面轮换：每次触发分享切到下一套，避免反复刷屏同一句
  const shareRotateRef = useRef(0)
  const sharePoolRef = useRef<{
    variants: { title: string; desc: string }[]
    covers: string[]
  }>({ variants: [], covers: [] })

  useShareAppMessage(() => {
    const share = shareDataRef.current
    // ref 优先；若分享瞬间 group 尚未加载导致 inviteCode 为空，从 storage 兜底最近一次邀请码
    let invite = share.inviteCode
    if (!invite) {
      try { invite = Taro.getStorageSync('team_share_invite_code') || '' } catch (e) { invite = '' }
    }
    const qs = [`merchant_id=${share.merchantId}`]
    if (share.packageId) qs.push(`package_id=${share.packageId}`)
    if (invite) qs.push(`invite_code=${invite}`)
    const path = `/pages/team-lottery/index?${qs.join('&')}`
    console.log('[TeamLottery] onShareAppMessage build path =', path, JSON.stringify(share), 'invite=', invite)
    const pool = sharePoolRef.current
    const variants = pool.variants.length > 0 ? pool.variants : TEAM_SHARE_COPIES
    const covers = pool.covers.length > 0 ? pool.covers : TEAM_SHARE_COVERS
    const index = nextShareIndex(variants.length)
    const copy = getShareCopy(index, variants)
    const imageUrl = getShareCover(index, covers) || teamStatus?.share_image_url || undefined
    const title = copy.title || teamStatus?.share_title || '快来组队开盲盒，满员即发券！'
    console.log('[TeamLottery] onShareAppMessage', { path, title, imageUrl })
    return { title, path, imageUrl }
  })

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(''), 2500)
  }

  const requireLogin = (action: string): boolean => {
    const isLoggedIn = !!Taro.getStorageSync('is_logged_in')
    const storedUserId = Taro.getStorageSync('user_id') || ''
    if (isLoggedIn && storedUserId) {
      setUserId(storedUserId)
      return true
    }
    setUserId('')
    setLoginTip(action)
    return false
  }

  const goLogin = () => {
    // 登录后必须回到本页并保留参数（含 invite_code），不能落回首页
    const pages = Taro.getCurrentPages()
    const current = pages[pages.length - 1]
    const fullPath = `/${current?.route || 'pages/team-lottery/index'}?merchant_id=${merchantId}${packageId ? `&package_id=${packageId}` : ''}${orderId ? `&order_id=${orderId}` : ''}${inviteCode ? `&invite_code=${inviteCode}` : ''}`
    goLoginPage(fullPath)
  }

  const loadAll = async (uid: string) => {
    // 仅店内开团/已有队伍的场景使用；邀请链接的预览已由独立 useEffect 处理
    if (!merchantId) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      // 若带了 order_id 则优先按订单查询对应的队伍（每笔订单对应一个队伍）
      let foundByOrder = false
      if (orderId) {
        try {
          const ogRes = await Network.request({ url: `/api/team-lottery/by-order/${orderId}?user_id=${uid}` })
          console.log('[TeamLottery] by-order', ogRes.data)
          if (ogRes.data?.data) {
            setGroup(ogRes.data.data)
            setPreviewGroup(null)
            setPreviewError('')
            foundByOrder = true
          }
        } catch (e) {
          console.warn('[TeamLottery] by-order error', e)
        }
      }

      const [statusRes, ordersRes, myGroupsRes] = await Promise.all([
        Network.request({ url: `/api/team-lottery/merchants/${merchantId}/status${packageId ? `?package_id=${packageId}` : ''}` }),
        Network.request({ url: `/api/team-lottery/orders/${uid}/${merchantId}` }),
        Network.request({ url: `/api/team-lottery/my-groups/${uid}?merchant_id=${merchantId}` }),
      ])
      console.log('[TeamLottery] status', statusRes.data)
      console.log('[TeamLottery] orders', ordersRes.data)
      console.log('[TeamLottery] myGroups', myGroupsRes.data)
      const statusData = statusRes.data?.data || null
      setTeamStatus(statusData)
      if (statusData) {
        const variants = Array.isArray(statusData.share_variants) ? statusData.share_variants : []
        const covers = Array.isArray(statusData.share_covers)
          ? statusData.share_covers.filter(Boolean)
          : []
        sharePoolRef.current = {
          variants: variants.length > 0 ? variants : TEAM_SHARE_COPIES,
          covers:
            covers.length > 0 ? covers : statusData.share_image_url ? [statusData.share_image_url] : TEAM_SHARE_COVERS,
        }
        // 每次进入页面随机起一个轮换位置，避免所有用户看到同一句
        shareRotateRef.current = Math.floor(Math.random() * 1000)
      }
      setOrders(ordersRes.data?.data || [])

      // 指定订单场景下：若该订单尚未入队/开团，则不兜底跳到旧队伍，让用户在新订单上开团
      // 只有在没有指定订单（店内入口/邀请码入队）时才用旧队伍兜底
      if (!group && !foundByOrder && !orderId) {
        const groups: Group[] = myGroupsRes.data?.data || []
        const candidates = groups.filter(
          (g) => g.merchant_id === merchantId && g.status !== 'expired' && (!packageId || g.package_id === packageId),
        )
        const active = candidates.find((g) => g.status === 'active' || g.status === 'full') || candidates[0]
        if (active) {
          await loadGroup(active.id, uid)
          setPreviewGroup(null)
          setPreviewError('')
        }
      }
    } catch (e: any) {
      // 静默：网络错误不阻塞页面渲染
      console.warn('[TeamLottery] loadAll error', e)
    } finally {
      setLoading(false)
    }
  }

  // 用户已登录且有邀请预览时，自动尝试加入队伍
  useEffect(() => {
    if (!userId || !previewGroup) return
    // 自己已经是成员则直接进队伍
    if (previewGroup.members?.some((m) => m.user_id === userId)) {
      setGroup(previewGroup)
      setPreviewGroup(null)
      return
    }
    // 已登录但还没进队伍：保持在预览页，用户点按钮再加入
  }, [userId, previewGroup])

  // 未登录点开邀请链接：自动提示先登录（每次进入页面只弹一次）
  useEffect(() => {
    if (!inviteCode || !previewGroup || userId) return
    if (previewGroup.members?.some((m) => m.user_id === userId)) return
    if (loginPromptShownRef.current) return
    loginPromptShownRef.current = true
    setLoginTip('好友邀请你加入队伍，请先登录')
    PopAlert.confirm({
      title: '先登录，才能一起玩',
      content: '登录之后才能加入队伍，别让队友等太久啦～',
      confirmText: '去登录',
      cancelText: '先逛逛',
      type: 'lottery',
      onConfirm: () => goLogin(),
    })
  }, [inviteCode, previewGroup, userId])

  const handleJoinInvite = async () => {
    if (!previewGroup) return
    if (!requireLogin('请先登录，登录后才能加入队伍')) {
      PopAlert.confirm({
        title: '先登录，才能一起玩',
        content: '登录之后才能加入队伍，别让队友等太久啦～',
        confirmText: '去登录',
        cancelText: '先逛逛',
        type: 'lottery',
        onConfirm: () => goLogin(),
      })
      return
    }
    setJoining(true)
    try {
      const res = await Network.request({
        url: `/api/team-lottery/groups/${previewGroup.invite_code}/join`,
        method: 'POST',
        data: { user_id: userId },
      })
      console.log('[TeamLottery] join invite', res.data)
      if (res.data?.code === 200 && res.data?.data) {
        const newGroup = res.data.data as Group
        setGroup(newGroup)
        setPreviewGroup(null)
        Taro.showToast({ title: '加入队伍成功', icon: 'success' })
        // 满员后非团长自动跳到盲盒页抽奖
        if (newGroup.status === 'full' && newGroup.is_leader === false) {
          setTimeout(() => {
            Taro.navigateTo({ url: `/pages/lottery/index?team_group_id=${newGroup.id}` })
          }, 800)
        }
      } else {
        const msg = res.data?.msg || '加入失败'
        const needBuy = msg.includes('订单') || msg.includes('购买') || msg.includes('套餐')
        PopAlert.confirm({
          title: needBuy ? '还得先下单哦' : '没能进队',
          content: msg,
          showCancel: needBuy,
          type: 'error',
          confirmText: needBuy ? '去购买' : '知道啦',
          cancelText: '再看看',
          onConfirm: () => {
            if (needBuy) Taro.switchTab({ url: '/pages/index/index' })
          },
        })
      }
    } catch (e: any) {
      const msg = e?.message || e?.response?.data?.msg || '加入失败'
      const needBuy = msg.includes('订单') || msg.includes('购买') || msg.includes('套餐')
      PopAlert.confirm({
        title: needBuy ? '还得先下单哦' : '没能进队',
        content: msg,
        showCancel: needBuy,
        type: 'error',
        confirmText: needBuy ? '去购买' : '知道啦',
        cancelText: '再看看',
        onConfirm: () => {
          if (needBuy) Taro.switchTab({ url: '/pages/index/index' })
        },
      })
    } finally {
      setJoining(false)
    }
  }

  const loadGroup = async (groupId: string, uid: string) => {
    try {
      const res = await Network.request({ url: `/api/team-lottery/groups/${groupId}?user_id=${uid}` })
      console.log('[TeamLottery] group detail', res.data)
      setGroup(res.data?.data || null)
    } catch (e) {
      console.warn('[TeamLottery] loadGroup error', e)
    }
  }

  const createGroup = async () => {
    if (!requireLogin('登录后才能开团哦')) return
    // 优先用 URL 传入的 order_id 对应的订单（新订单场景），否则兜底用 orders 列表第一个可用订单
    let order = orders.find((o) => o.id === orderId)
    if (!order && orders.length) {
      // 有指定订单但 orders 列表没匹配到（可能还没加载完）时，用该 orderId 构造临时对象
      order = orderId
        ? ({ id: orderId, package_id: packageId, merchant_id: merchantId, total_amount: 0, status: 'paid' } as any)
        : orders[0]
    }
    if (!order) {
      showToast('暂无可用订单，购买套餐后即可开团')
      return
    }
    setCreating(true)
    try {
      const res = await Network.request({
        url: '/api/team-lottery/groups',
        method: 'POST',
        data: {
          merchant_id: merchantId,
          package_id: order.package_id || packageId,
          order_id: order.id,
          user_id: userId,
        },
      })
      console.log('[TeamLottery] create', res.data)
      if (res.data?.data) {
        setGroup(res.data.data)
        // 同步 inviteCode state，确保分享链接一定能带上邀请码（兜底）
        if (res.data.data.invite_code) setInviteCode(res.data.data.invite_code)
        showToast('组队成功，快去邀请好友吧')
      } else {
        showToast(res.data?.msg || '创建失败')
      }
    } catch (e: any) {
      showToast(e?.message || '创建失败')
    } finally {
      setCreating(false)
    }
  }

  // 满员后队员点"立即开盲盒"：跳转到膨胀盲盒页，复用盲盒动画
  const onStartDraw = () => {
    if (!requireLogin('登录后才能领券')) return
    if (!group) return
    const me = group.members.find((m) => m.user_id === userId)
    if (!me) {
      showToast('你不是队伍成员')
      return
    }
    if (me.drew_at || me.prize_id) {
      showToast('你已完成领取，可在领券记录查看')
      return
    }
    if (group.is_leader) {
      showToast('团长奖励已自动发放，可在领券记录查看')
      return
    }
    if (group.status !== 'full') {
      showToast('队伍还未满员，邀请好友成团后再抽')
      return
    }
    if (group.leader_refunded) {
      showToast('团长订单已退款，本次活动已结束')
      return
    }
    // 跳转到普通盲盒页，带 team_group_id 参数走组队模式
    Taro.navigateTo({
      url: `/pages/lottery/index?team_group_id=${group.id}`,
    })
  }

  // 当前登录用户在队伍中的成员
  // 邀请预览优先：只要通过邀请链接看到"自己尚未加入"的队伍，就展示加入队伍卡片
  // （即使本人在其他队伍有活跃组队，也不能用旧队伍卡片顶掉好友的邀请）
  const isMemberOfPreview = !!previewGroup && !!userId && !!previewGroup.members?.some((m) => m.user_id === userId)
  const isPreviewMode = !!previewGroup && !isMemberOfPreview
  // 当前展示的队伍：邀请预览（未加入）优先，其次已加入的队伍
  const displayGroup = isPreviewMode ? previewGroup : group
  const me = useMemo(() => displayGroup?.members.find((m) => m.user_id === userId) || null, [displayGroup, userId])
  const teamFailed = !!displayGroup && !isPreviewMode && (!!displayGroup.leader_refunded || displayGroup.status === 'expired')
  // 满员后团长不参与抽奖（团长奖已自动发放），只有未抽过奖的队员可以抽
  const canDraw = !!displayGroup && !isPreviewMode && !teamFailed && displayGroup.status === 'full' && !!me && !me.drew_at && !displayGroup.is_leader
  const alreadyDrewPrize = me?.drew_at ? me : null
  // 团长已自动获奖
  const leaderPrizeReady = !!displayGroup && !isPreviewMode && displayGroup.is_leader && displayGroup.status === 'full'

  // 当前中奖者（团长奖 或 队员已开奖），统一驱动核销二维码 / 优惠券引导
  const winnerMember = useMemo<Member | null>(() => {
    if (!me) return null
    const hasPrize = leaderPrizeReady || !!me.drew_at
    return hasPrize && me.prize_name ? me : null
  }, [me, leaderPrizeReady])

  // 中奖免单福利 / 商品时，拉取核销二维码；优惠券无需二维码，走「去门店下单」引导
  useEffect(() => {
    const needQr = !!winnerMember?.id && !!winnerMember.redemption_code && winnerMember.prize_type !== 'coupon'
    if (!needQr) {
      setWinnerQrUrl('')
      setWinnerQrLoading(false)
      return
    }
    let cancelled = false
    setWinnerQrLoading(true)
    Network.request({ url: `/api/lottery/qrcode/${winnerMember.id}` })
      .then((res) => {
        const data = (res.data as any)?.data || res.data
        if (cancelled) return
        if (data?.qrcode) setWinnerQrUrl(data.qrcode)
        setWinnerQrLoading(false)
      })
      .catch((e) => {
        console.error('[TeamLottery] 获取核销二维码失败', e)
        if (!cancelled) setWinnerQrLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [winnerMember?.id, winnerMember?.redemption_code, winnerMember?.prize_type])

  // 折扣券奖在两个场景下叫法不同：团长/已下单成员 → 按面额原路退还现金（返现）；队员 → 发放门店优惠券
  const prizeHeadline = (member: Member) =>
    member.prize_type === 'coupon' && Number(member.refund_amount || 0) > 0
      ? `${Number(member.refund_amount).toFixed(2)}元折扣返现`
      : (member.prize_name || '奖品')

  // 中奖结果内容：
  // - 折扣券 + 有订单（团长专享奖 / 已下单成员）→ 按折扣面额原路退还现金，不发券、无需下单
  // - 折扣券 + 免费入队（队员）→ 发放门店优惠券，引导到店下单抵扣
  // - 免单福利 / 实物 → 核销二维码
  const renderPrizeContent = (member: Member) => {
    if (member.prize_type === 'coupon') {
      const refundYuan = Number(member.refund_amount || 0)
      const isLeaderWinner = member.role === 'leader' || !!member.is_leader || !!displayGroup?.is_leader
      // 团长奖/已下单成员：直接退还抽到的折扣金额，不发放优惠券
      if (refundYuan > 0) {
        const refundFailed = member.refund_status === 'refund_failed'
        const refundHint =
          member.refund_status === 'refunded'
            ? '已经到账啦，去账户里查收一下～'
            : refundFailed
              ? '退款遇到点小状况，我们会尽快处理，也可以联系门店客服～'
              : '退款已原路发起，到账后会有通知～'
        return (
          <View className="pop-prize-note">
            <View className="flex flex-row items-center justify-center gap-2">
              <Coins size={20} color={refundFailed ? '#e11d48' : '#B45309'} />
              <Text className="block text-sm font-black text-[#B45309]">
                ¥{refundYuan.toFixed(2)}
              </Text>
              <Text className="block text-xs font-bold text-[#B45309]">
                {refundFailed ? '退款待处理' : '已原路退回'}
              </Text>
            </View>
            <Text className="block text-xs text-amber-700 mt-2 text-center leading-5">
              {isLeaderWinner ? '队长奖不发优惠券，' : ''}已按折扣面额退到你的付款账户，{refundHint}
            </Text>
          </View>
        )
      }
      // 队员免费入队抽到折扣券：发放门店优惠券，鼓励到店下单使用
      return (
        <>
          <View className="pop-prize-note">
            <View className="flex flex-row items-center justify-center gap-2">
              <TicketPercent size={18} color="#FF4757" />
              <Text className="block text-sm font-black text-[#be123c]">
                优惠券已到账，结账自动抵扣
              </Text>
            </View>
            <Text className="block text-xs text-amber-700 mt-2 text-center leading-5">
              去门店下单买套餐，付款时自动抵扣～
            </Text>
          </View>
          <Button
            onClick={goMerchantHome}
            className="mt-3 w-full h-12 pop-btn-gold text-base border-0"
          >
            去门店下单
          </Button>
        </>
      )
    }
    return (
      <View className="pop-prize-body">
        {/* 门店名称/地址/导航已由页面头图承载，核销区不再重复展示 */}
        <View className="pop-ticket-divider" />
        {/* 核销码：单行胶囊，长码不折行 */}
        {member.redemption_code && (
          <View className="pop-code-strip">
            <Text className="block pop-code-strip-label">核销码</Text>
            <Text className="block pop-code-strip-value">{member.redemption_code}</Text>
          </View>
        )}

        {/* 核销二维码：到店让店员扫一扫 */}
        <View className="pop-qr-card">
          {winnerQrUrl ? (
            <Image src={winnerQrUrl} mode="aspectFit" className="pop-qr-img" />
          ) : (
            <View className="pop-qr-img pop-qr-placeholder">
              <Text className="block text-xs text-amber-600 text-center">
                {winnerQrLoading ? '二维码马上就好…' : '二维码生成中，稍等片刻'}
              </Text>
            </View>
          )}
          <Text className="block pop-qr-caption">
            {winnerQrUrl ? '店员扫一扫码即可核销' : '正在生成核销二维码…'}
          </Text>
        </View>
      </View>
    )
  }

  // 中奖卡：标题 + 奖品胶囊 + 履约内容（整体紧凑，避免大块留白）
  const renderPrizeCard = (label: string, member: Member | null | undefined) => (
    <View className="pop-prize-card">
      <View className="pop-prize-head">
        <Text className="block pop-prize-label font-black">{label}</Text>
        {member?.prize_name ? (
          <View className="pop-prize-chip">
            <Text className="pop-prize-name font-black">{prizeHeadline(member)}</Text>
          </View>
        ) : (
          <Text className="block pop-prize-empty">奖品已自动到账，「领券记录」里可以看</Text>
        )}
      </View>
      {member?.prize_name ? renderPrizeContent(member) : null}
    </View>
  )

  if (loading) {
    return (
      <View className="min-h-screen page-canvas p-4">
        <Skeleton className="h-48 w-full rounded-2xl mb-4" />
        <Skeleton className="h-32 w-full rounded-2xl mb-4" />
        <Skeleton className="h-32 w-full rounded-2xl" />
      </View>
    )
  }

  // 未开启活动：非邀请链接场景才展示；邀请链接即使未启用也先看到队伍再提示
  if (!teamStatus?.enabled && !previewGroup && !inviteCode && !previewError) {
    return (
      <View className="min-h-screen page-canvas flex items-center justify-center p-6">
        <View className="pop-card w-full p-8 text-center">
          <CircleAlert size={48} color="#FF4757" className="mx-auto mb-4" />
          <Text className="block text-lg font-black text-[#2b1417] mb-2">这家店还没开组队盲盒哦</Text>
          <Text className="block text-sm text-[#8a6a6e] mb-6">换个活动逛逛，说不定有惊喜</Text>
          <Button onClick={() => Taro.navigateBack()} className="w-full pop-btn h-12 border-0">
            返回上一页
          </Button>
        </View>
      </View>
    )
  }

  // 邀请链接无效/队伍已结束
  const showInviteInvalid = inviteCode && !!previewError && !previewGroup && !group

  // 头图展示的门店信息（以商家状态接口为准，邀请预览场景回退到队伍里的门店）
  const storeInfo: MerchantInfo | null = teamStatus?.merchant || displayGroup?.merchant || null
  const storeLat = Number(storeInfo?.latitude)
  const storeLng = Number(storeInfo?.longitude)
  // 奖品展示：优先用商家状态接口（配置最全），邀请预览场景回退到队伍接口带回的奖品
  const leaderPrize: PrizeItem | null = teamStatus?.leader_prize || displayGroup?.leader_prize || null
  const memberPrizes: PrizeItem[] =
    (teamStatus?.member_prizes && teamStatus.member_prizes.length > 0
      ? teamStatus.member_prizes
      : displayGroup?.member_prizes) || []
  const packageInfo: PackageInfo | null = teamStatus?.package || displayGroup?.package || null

  // 跳转门店首页（门店主页内含套餐列表，可自行挑选下单）
  const goMerchantHome = () => {
    const mid = displayGroup?.merchant_id || storeInfo?.id || merchantId
    if (!mid) {
      setToast('门店信息还没加载好，稍后再试')
      return
    }
    Taro.navigateTo({ url: `/pages/merchant/index?id=${mid}` })
  }

  // 点击导航：有坐标走地图导航，没坐标就复制地址兜底
  const handleNavigateToStore = async () => {
    if (!storeInfo?.name) return
    const hasCoord = Number.isFinite(storeLat) && Number.isFinite(storeLng) && (storeLat !== 0 || storeLng !== 0)
    if (hasCoord) {
      try {
        await Taro.openLocation({
          latitude: storeLat,
          longitude: storeLng,
          name: storeInfo.name,
          address: storeInfo.address || '',
          scale: 18,
        })
      } catch (error) {
        console.log('[TeamLottery] openLocation failed', error)
        PopAlert.show({ title: '打开地图失败', content: '可以稍后再试，或直接复制门店地址手动导航。', type: 'error' })
      }
      return
    }
    if (storeInfo.address) {
      const copied = await copyText(storeInfo.address)
      if (copied) {
        Taro.showToast({ title: '已复制门店地址', icon: 'none' })
      } else {
        PopAlert.show({ title: storeInfo.name, content: `门店地址：${storeInfo.address}`, type: 'info' })
      }
      return
    }
    PopAlert.show({ title: '暂无位置信息', content: '这家门店还没有填写定位，先联系门店问问吧。', type: 'info' })
  }

  return (
    <View className="min-h-screen page-canvas pb-24">
      {/* 未登录提示：仅在非邀请预览场景才弹遮罩；邀请预览的登录按钮在卡片内 */}
      {!userId && !isPreviewMode && (
        <View className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50 px-6">
          <View className="pop-card w-full max-w-sm p-6">
            <Text className="block text-center text-lg font-black text-[#2b1417] mb-2">先登录一下呗</Text>
            <Text className="block text-center text-sm text-[#8a6a6e] mb-5 leading-6">
              {loginTip || '登录后就能开团、入队、开盲盒啦'}
            </Text>
            <Button onClick={goLogin} className="w-full pop-btn h-12 border-0">
              微信一键登录
            </Button>
            <View onClick={() => { setLoginTip(''); Taro.navigateBack({ delta: 1, fail() {} }) }} className="mt-3 text-center">
              <Text className="text-sm text-[#b09a9d]">再想想</Text>
            </View>
          </View>
        </View>
      )}

      {/* 顶部品牌头图：门店信息是主视觉 */}
      <View className="brand-head px-6 pt-6 pb-10">
        <View className="flex flex-col items-center">
          {storeInfo?.name ? (
            <View className="brand-store">
              <View className="brand-store-name-row">
                <MapPin size={20} color="#ffffff" />
                <Text className="brand-store-name">{storeInfo.name}</Text>
              </View>
              {storeInfo.address ? <Text className="brand-store-addr">{storeInfo.address}</Text> : null}
              <View className="brand-store-nav" onClick={handleNavigateToStore}>
                <Navigation size={14} color="#FF4757" />
                <Text className="brand-store-nav-text">导航到店</Text>
              </View>
            </View>
          ) : null}

          {showInviteInvalid ? (
            <Text className="brand-subtitle block mt-3 text-center">这个邀请好像过期了，换一个试试？</Text>
          ) : (
            <Text className="brand-subtitle block mt-3 text-center">
              {isPreviewMode
                ? `${displayGroup?.members.length || 1} 位小伙伴已经在队里，就等你啦`
                : `凑满 ${displayGroup?.team_size || teamStatus?.team_size || 2} 人就开盒 · 团长有专属好礼 · 组队成员均可领券`}
            </Text>
          )}
        </View>
      </View>

      <View className="brand-body px-4 -mt-6">
      {/* 队伍卡片 */}
      {displayGroup && (() => {
        const g = displayGroup
        const previewFailed = isPreviewMode && g.status !== 'active'
        const voided = !!g.leader_refunded
        return (
        <View className={`${voided ? 'pop-card-void' : 'pop-card'} mb-4 overflow-hidden`}>
          <View className="p-5">
            <View className="flex items-center justify-between mb-5">
              <View className="flex items-center gap-2">
                <Users size={20} color={voided ? '#71717a' : '#FF4757'} />
                <Text className="pop-section-title">
                  {isPreviewMode ? '有人喊你来拼团' : '我的拼团队伍'}
                </Text>
              </View>
              <View
                className={`pop-chip ${
                  previewFailed || teamFailed
                    ? 'bg-zinc-200 text-zinc-600'
                    : isPreviewMode
                    ? 'bg-sky-100 text-sky-700'
                    : g.status === 'drawed'
                    ? 'bg-emerald-100 text-emerald-700'
                    : g.status === 'full'
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-rose-100 text-rose-600'
                }`}
              >
                <Text className="text-xs font-extrabold">
                  {previewFailed
                    ? '活动结束'
                    : isPreviewMode
                    ? '等你加入'
                    : teamFailed
                    ? '活动结束'
                    : g.status === 'active'
                    ? '正在拉人'
                    : g.status === 'full'
                    ? '人齐啦，开盒！'
                    : '已开盒'}
                </Text>
              </View>
            </View>

            {/* 成员：头像 + 昵称（团长带皇冠角标） */}
            <View className="flex flex-row items-start justify-center gap-3 mb-5 flex-wrap">
              {Array.from({ length: Math.max(g.team_size || 0, g.members.length, 2) }).map((_, idx) => {
                const member = g.members[idx]
                const displayName = member?.nick_name ? (member.nick_name.length > 5 ? member.nick_name.slice(0, 5) + '…' : member.nick_name) : (member ? '微信用户' : '虚位以待')
                const initial = displayName.slice(0, 1)
                const isLeader = member?.role === 'leader' || member?.is_leader
                const isMe = member?.user_id === userId
                return (
                  <View key={idx} className="flex flex-col items-center w-16">
                    <View className="relative w-14 h-14">
                      <View className={`w-14 h-14 rounded-full overflow-hidden flex items-center justify-center ${member ? 'seat-filled' : 'seat-empty seat-empty-pulse'}`}>
                        {member?.avatar_url ? (
                          <Image src={member.avatar_url} className="w-full h-full" mode="aspectFill" />
                        ) : (
                          <Text className={`block text-lg font-black ${member ? 'text-[#FF4757]' : 'text-[#ff9aa5]'}`}>
                            {member ? initial : '＋'}
                          </Text>
                        )}
                      </View>
                      {isLeader && (
                        <View className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-gradient-to-br from-[#FBBF24] to-[#F97316] flex items-center justify-center shadow-md border-2 border-white">
                          <Crown size={12} color="#ffffff" />
                        </View>
                      )}
                      {member?.is_winner && member.drew_at && (
                        <View className="absolute -bottom-1 left-1/2 -translate-x-1/2 px-2 py-[1px] rounded-full bg-[#FF4757]">
                          <Text className="block text-[10px] text-white font-black">中啦</Text>
                        </View>
                      )}
                    </View>
                    <Text className={`block mt-1 text-xs font-bold truncate max-w-full ${isMe ? 'text-[#FF4757]' : member ? 'text-[#5b3a3d]' : 'text-[#c4aeb1]'}`}>
                      {displayName}{isMe ? '(我)' : ''}
                    </Text>
                  </View>
                )
              })}
            </View>

            {/* 预览模式：未加入队伍 */}
            {isPreviewMode && !previewFailed && (
              <View className="pop-card-soft p-4 mb-4">
                <Text className="block text-sm text-[#c02a3c] text-center font-bold mb-3 leading-6">
                  还差 {Math.max(0, (g.team_size || g.members.length + 1) - g.members.length)} 位小伙伴，凑齐就能一起开盒
                </Text>
                {!userId ? (
                  <Button
                    onClick={goLogin}
                    className="w-full pop-btn h-12 text-base border-0"
                  >
                    登录后加入
                  </Button>
                ) : (
                  <Button
                    onClick={handleJoinInvite}
                    disabled={joining}
                    className="w-full pop-btn h-12 text-base border-0"
                  >
                    {joining ? '正在挤进队伍…' : '🎁 加入这个队'}
                  </Button>
                )}
              </View>
            )}

            {/* 组队失败提示 */}
            {(teamFailed || previewFailed) && (
              <View className="bg-zinc-100 rounded-2xl p-4 mb-4 text-center">
                <Text className="block text-sm text-zinc-500 font-bold leading-6">
                  {previewFailed
                    ? (g.status === 'expired' ? '这轮活动已经结束啦，下次早点来～' : g.leader_refunded ? '队长已经返现，这轮奖品都失效啦' : '这轮活动已经结束啦，下次早点来～')
                    : teamFailed
                    ? (g.leader_refunded ? '队长已经返现，这轮奖品都失效啦' : '这轮没能凑齐人，下次一定行')
                    : ''}
                </Text>
              </View>
            )}

            {/* 团长奖品提示 */}
            {g.leader_prize_name && !teamFailed && !previewFailed && (
              <View className="flex items-center gap-2 bg-amber-50 rounded-2xl p-3 mb-4">
                <Trophy size={18} color="#F97316" />
                <Text className="block text-sm text-amber-700 font-bold">
                  队长专属：<Text className="font-black">{g.leader_prize_name}</Text>
                </Text>
              </View>
            )}

            {/* 队员奖品提示：让被邀请的人一眼看到自己入队后能抽到什么 */}
            {memberPrizes.length > 0 && !teamFailed && !previewFailed && (
              <View className="bg-rose-50 rounded-2xl p-3 mb-4">
                <View className="flex items-center gap-2">
                  <Gift size={18} color="#FF4757" />
                  <Text className="block text-sm text-[#be123c] font-bold">队员队友也可领券（随机开盒）</Text>
                </View>
                <View className="flex flex-row flex-wrap gap-2 mt-2">
                  {memberPrizes.map((p) => (
                    <View key={p.id} className="pop-pool-chip">
                      <Text className="pop-pool-chip-name">{p.name}</Text>
                      {p.probability ? (
                        <Text className="pop-pool-chip-pct">{p.probability}%</Text>
                      ) : null}
                    </View>
                  ))}
                </View>
              </View>
            )}

            {/* 抽奖按钮 / 团长奖 / 已开奖信息（仅已加入队伍时显示） */}
            {!isPreviewMode && !teamFailed && (
              <View className="text-center">
                {canDraw ? (
                  <Button
                    onClick={onStartDraw}
                    className="pop-btn pop-btn-breathe w-full h-14 text-lg border-0"
                  >
                    🎁 开我的盲盒
                  </Button>
                ) : leaderPrizeReady ? (
                  renderPrizeCard('👑 队伍凑齐啦，队长奖已到账', me)
                ) : alreadyDrewPrize ? (
                  alreadyDrewPrize.is_winner ? (
                    renderPrizeCard('🎉 手气不错，你获得了', alreadyDrewPrize)
                  ) : (
                    <View className="bg-zinc-100 rounded-3xl px-5 py-6">
                      <Text className="block text-base font-black text-zinc-500 text-center">
                        🫥 这次是谢谢参与
                      </Text>
                      <Text className="block text-xs text-zinc-400 mt-2 text-center">
                        下一局接着来，好礼还在盒子里等你～
                      </Text>
                    </View>
                  )
                ) : g.status === 'active' ? (
                  <View className="bg-rose-50 rounded-full py-3 px-4">
                    <Text className="block text-sm font-bold text-[#c02a3c] text-center">
                      还差 {Math.max(0, (g.team_size || teamStatus?.team_size || 2) - g.members.length)} 位小伙伴，喊人来一起开盒
                    </Text>
                  </View>
                ) : null}
              </View>
            )}

            {/* 分享按钮（我的队伍 + 组队中显示） */}
            {!isPreviewMode && g.status === 'active' && !teamFailed && (
              <View className="mt-4">
                <Button
                  onClick={() => {
                    const share = shareDataRef.current
                    if (!share.inviteCode) {
                      showToast('邀请码还在路上，稍等一下下')
                      return
                    }
                    const params = [`merchant_id=${share.merchantId}`]
                    if (share.packageId) params.push(`package_id=${share.packageId}`)
                    params.push(`invite_code=${share.inviteCode}`)
                    Taro.navigateTo({ url: `/pages/team-invite-share/index?${params.join('&')}` })
                  }}
                  className="w-full pop-btn-primary h-12 border-0"
                >
                  <View className="flex flex-row items-center justify-center gap-2">
                    <Share2 size={18} color="#FFFFFF" />
                    <Text className="block text-white font-black">喊人来组队</Text>
                  </View>
                </Button>
              </View>
            )}
          </View>
        </View>
        )
      })()}

      {/* 开团/加入入口：无队伍 或 队伍已开奖/失败 且 不在邀请预览中；邀请的队伍已结束也允许自己开团 */}
      {(!isPreviewMode && (!group || teamFailed || group.status === 'drawed')) ||
      (isPreviewMode && !!previewGroup && previewGroup.status !== 'active') ? (
        <>
          <View className="pop-card mb-4">
            <View className="p-5">
              <View className="flex items-center gap-3 mb-3">
                <Sparkles size={22} color="#FF4757" />
                <Text className="pop-section-title">当队长，开个新局</Text>
              </View>
              {orders.length > 0 ? (
                <>
                  <Text className="block text-sm text-[#8a6a6e] mb-4 leading-6">
                    你有 {orders.length} 笔可用订单，开团喊上好友，凑齐就开盒，队长还有专属好礼
                  </Text>
                  <Button
                    onClick={createGroup}
                    disabled={creating || !userId}
                    className="pop-btn w-full h-12 text-base border-0"
                  >
                    {creating ? '正在开团…' : userId ? '立即开团' : '登录后开团'}
                  </Button>
                </>
              ) : (
                <>
                  <Text className="block text-sm text-[#8a6a6e] mb-4 leading-6">在店里买个套餐，付款成功就能开团啦</Text>
                  <Button
                    onClick={goMerchantHome}
                    className="pop-btn w-full h-12 text-base border-0"
                  >
                    去挑个套餐
                  </Button>
                </>
              )}
            </View>
          </View>
        </>
      ) : null}

      {/* 奖品展示：门店配置的奖品（邀请预览页同样展示） */}
      {(leaderPrize || memberPrizes.length > 0) && (
        <View className="pop-card mt-4 mb-4">
          <View className="p-5">
            <View className="flex items-center gap-2 mb-4">
              <Gift size={20} color="#FF4757" />
              <Text className="pop-section-title">盒子里都有啥</Text>
            </View>
            {leaderPrize && (
              <View className="mb-4">
                <View className="flex items-center gap-2 mb-2">
                  <Trophy size={16} color="#F97316" />
                  <Text className="block text-sm font-black text-[#2b1417]">队长专属好礼</Text>
                </View>
                <View className="pop-card-soft p-3 flex items-center gap-3">
                  <View className="w-16 h-16 rounded-2xl bg-white overflow-hidden shrink-0 flex items-center justify-center shadow-sm">
                    {leaderPrize.image_url ? (
                      <Image src={leaderPrize.image_url} className="w-full h-full" mode="aspectFill" />
                    ) : (
                      <Trophy size={28} color="#F97316" />
                    )}
                  </View>
                  <View className="flex-1 min-w-0">
                    <Text className="block text-sm font-black text-[#2b1417] mb-1">{leaderPrize.name}</Text>
                    <View className="pop-chip bg-amber-100 text-amber-700">
                      <Text className="text-[10px] font-black">👑 队长专享</Text>
                    </View>
                  </View>
                </View>
              </View>
            )}
            {memberPrizes.length > 0 && (
              <View>
                <View className="flex items-center gap-2 mb-3">
                  <Users size={16} color="#FF4757" />
                  <Text className="block text-sm font-black text-[#2b1417]">人人都有机会</Text>
                </View>
                <View className="grid grid-cols-3 gap-3">
                  {memberPrizes.map((p) => (
                    <View key={p.id} className="bg-rose-50 rounded-2xl p-3 text-center">
                      <View className="w-14 h-14 rounded-2xl bg-white overflow-hidden mx-auto mb-2 flex items-center justify-center shadow-sm">
                        {p.image_url ? <Image src={p.image_url} className="w-full h-full" mode="aspectFill" /> : <Gift size={22} color="#FF4757" />}
                      </View>
                      <Text className="block text-xs text-[#2b1417] font-bold truncate mb-1">{p.name}</Text>
                      <Text className="block text-xs text-[#FF4757] font-black">{p.probability}%</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}
          </View>
        </View>
      )}

      {/* 推荐套餐 */}
      {packageInfo && (
        <View className="pop-card mt-4 mb-4">
          <View className="p-5">
            <View className="flex items-center gap-2 mb-4">
              <Sparkles size={18} color="#FF4757" />
              <Text className="pop-section-title">顺手看看这个套餐</Text>
            </View>
            <View className="flex items-center gap-3">
              <View
                className="flex items-center gap-3 flex-1 min-w-0"
                onClick={() => Taro.navigateTo({ url: `/pages/package-detail/index?id=${packageInfo.id}` })}
              >
                <View className="w-20 h-20 rounded-2xl bg-rose-50 overflow-hidden shrink-0 flex items-center justify-center">
                  {packageInfo.cover_image ? (
                    <Image src={packageInfo.cover_image} className="w-full h-full" mode="aspectFill" />
                  ) : (
                    <Gift size={28} color="#FF4757" />
                  )}
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="block text-base font-black text-[#2b1417] mb-1">{packageInfo.name}</Text>
                  {packageInfo.description && (
                    <Text className="block text-xs text-[#8a6a6e] leading-5 mb-2">{packageInfo.description}</Text>
                  )}
                  <View className="flex items-baseline gap-2">
                    <Text className="block text-lg font-black text-[#FF4757]">¥{Number(packageInfo.price || 0).toFixed(2)}</Text>
                    {packageInfo.original_price && Number(packageInfo.original_price) > 0 && (
                      <Text className="block text-xs text-gray-400 line-through">¥{Number(packageInfo.original_price).toFixed(2)}</Text>
                    )}
                  </View>
                </View>
              </View>
              <Button
                onClick={() => Taro.navigateTo({ url: `/pages/package-detail/index?id=${packageInfo.id}` })}
                className="pop-btn shrink-0 h-9 px-4 text-sm rounded-full border-0"
              >
                下单
              </Button>
            </View>
          </View>
        </View>
      )}

      {/* 玩法说明 */}
      <View className="mt-6 px-4 pb-2">
        <Text className="block text-xs text-[#a08a8d] text-center leading-6 font-semibold" style={{ fontSize: '11px' }}>
          1. 队长下单后即可开局，好友不用下单、免费入队抽一次{'\n'}
          2. 把邀请链接丢给好友，点开登录就能进队{'\n'}
          3. 凑满 {displayGroup?.team_size || teamStatus?.team_size || 2} 人后队长直接拿专属好礼，队员点「开我的盲盒」{'\n'}
          4. 队伍保质期 {teamStatus?.duration_hours || 24} 小时，别让好友错过啦
        </Text>
      </View>

      {/* Toast */}
      {toast && (
        <View className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-black bg-opacity-75 px-5 py-3 rounded-xl z-[1000]">
          <Text className="block text-white text-sm text-center">{toast}</Text>
        </View>
      )}
      </View>
    </View>
  )
}
