import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text } from '@tarojs/components'
import Taro, { useLoad, useRouter, useShareAppMessage } from '@tarojs/taro'
import { HandHeart, PartyPopper, Sparkles, Gift, ChevronRight, Users, UserPlus } from 'lucide-react-taro'
import { Button } from '@/components/ui/button'
import { Network } from '@/network'
import { goLoginPage } from '@/utils/login-redirect'
import { getNavSafeAreaTop } from '@/lib/utils'
import { buildAssistPath, clearPendingShareParams, getPendingShareParams, readCachedUserId } from '@/lib/match-game/share'
import { isLocalAuthed } from '@/lib/auth/session'

interface AssistResult {
  added: boolean
  reason?: 'invalid' | 'expired' | 'self' | 'repeat' | 'full'
  bonus?: number
  maxBonus?: number
  sharerName?: string
  message?: string
}

const REASON_TITLE: Record<string, string> = {
  invalid: '助力链接已失效',
  expired: '这份邀请已过期',
  self: '不能给自己助力',
  repeat: '今天已经助力过啦',
  full: '好友今日助力已满',
}

export default function MatchGameAssistPage() {
  const router = useRouter()
  const [token, setToken] = useState(String(router.params.token || ''))
  const [sharerId, setSharerId] = useState(String(router.params.sharer_id || ''))

  // 参数兜底：分享卡片冷启动时 useRouter 可能拿不到 query，从 onLoad / 启动缓存补齐
  useLoad((options) => {
    let enterQuery: Record<string, unknown> = {}
    try {
      const enter = (Taro as unknown as { getEnterOptionsSync?: () => { query?: Record<string, unknown> } })
        .getEnterOptionsSync?.()
      enterQuery = enter?.query || {}
    } catch (error) {
      console.warn('[Assist] 读取启动参数失败:', error)
    }
    const pending = getPendingShareParams()
    const nextToken = String(options?.token || enterQuery.token || router.params.token || pending.token || '')
    const nextSharerId = String(options?.sharer_id || enterQuery.sharer_id || router.params.sharer_id || pending.sharerId || '')
    console.log('[Assist] 参数解析结果:', { nextToken, nextSharerId, pending, options })
    if (nextToken || nextSharerId) {
      setToken(nextToken)
      setSharerId(nextSharerId)
      // 已成功进入助力页，清理启动暂存，避免污染下次正常进入大厅
      clearPendingShareParams()
    }
  })
  const [loginChecked, setLoginChecked] = useState(false)
  const [loggedIn, setLoggedIn] = useState(false)
  const [helperId, setHelperId] = useState('')
  const [assisting, setAssisting] = useState(false)
  const assistingRef = useRef(false)
  const [result, setResult] = useState<AssistResult | null>(null)

  // 第一步：检查是否已在登录页完成登录（静默游客账号不算）
  const checkLogin = useCallback(() => {
    const cached = readCachedUserId()
    if (cached && isLocalAuthed()) {
      setHelperId(cached)
      setLoggedIn(true)
    } else {
      setLoggedIn(false)
    }
    setLoginChecked(true)
  }, [])

  useEffect(() => {
    checkLogin()
  }, [checkLogin])

  /** 未登录时点「授权登录」：进登录页，登录成功后带原参数回本页继续助力 */
  const goLogin = () => {
    const query = [
      token ? `token=${encodeURIComponent(token)}` : '',
      sharerId ? `sharer_id=${encodeURIComponent(sharerId)}` : '',
    ]
      .filter(Boolean)
      .join('&')
    const path = `/pages/match-game/assist/index${query ? `?${query}` : ''}`
    console.log('[MatchGame] 助力页去登录，登录后回:', path)
    goLoginPage(path)
  }

  // 第二步：已登录后，点击「为好友助力」按钮
  const doAssist = useCallback(async () => {
    if (!token && !sharerId) {
      setResult({ added: false, reason: 'invalid', message: '缺少助力参数，请让好友重新分享' })
      return
    }
    if (!helperId) {
      // 理论上未登录时看不到助力按钮，这里兜底引导去登录
      goLogin()
      return
    }
    // 请求锁：useRef 是同步原子锁，防止同一帧内多次点击重复提交（比 setState 更可靠）
    if (assistingRef.current) return
    assistingRef.current = true
    setAssisting(true)
    try {
      console.log('[MatchGame] 发起助力', { token, sharerId, helperId: helperId || readCachedUserId() })
      const res = await Network.request({
        url: '/api/match-game/assist',
        method: 'POST',
        data: { token, sharer_id: sharerId, helper_id: helperId || readCachedUserId() },
      })
      console.log('[MatchGame] 助力响应:', res.data)
      setResult(res.data?.data || { added: false, message: res.data?.msg || '助力失败' })
    } catch (error) {
      console.error('[MatchGame] 助力失败:', error)
      setResult({ added: false, message: '助力失败，请稍后重试' })
    } finally {
      assistingRef.current = false
      setAssisting(false)
    }
  }, [token, sharerId, helperId])

  useShareAppMessage(() => {
    const path = buildAssistPath({ uid: sharerId, token })
    console.log('[MatchGame] 助力页转发 path:', path)
    return {
      title: '一起玩消消乐，通关领门店奖品',
      path,
    }
  })

  const goLobby = () => {
    Taro.redirectTo({ url: '/pages/match-game/lobby/index' })
  }

  const added = !!result?.added
  const title = added
    ? '助力成功'
    : result?.reason
      ? REASON_TITLE[result.reason]
      : '为好友助力'

  return (
    <View
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'linear-gradient(180deg,#FF6E7F 0%,#FF4757 38%,#FFF7F5 38%)',
      }}
    >
      <View className="px-4" style={{ paddingTop: getNavSafeAreaTop() + 12 }}>
        <Text className="block text-white text-center font-semibold" style={{ fontSize: 15 }}>
          好友助力
        </Text>
      </View>

      <View className="px-4 mt-6">
        <View
          className="bg-white px-5 py-6 flex flex-col items-center"
          style={{ borderRadius: 24, boxShadow: '0 16px 34px rgba(255,71,87,0.16)' }}
        >
          <View
            className="flex items-center justify-center"
            style={{
              width: 76,
              height: 76,
              borderRadius: 38,
              background: added ? '#FFF1F2' : '#FFF7E6',
            }}
          >
            {added ? (
              <PartyPopper size={36} color="#FF4757" />
            ) : !loginChecked ? (
              <Sparkles size={34} color="#D48806" />
            ) : (
              <HandHeart size={34} color="#FF4757" />
            )}
          </View>

          <Text className="block text-[#3D2B2B] font-bold mt-4" style={{ fontSize: 20 }}>
            {title}
          </Text>

          {/* 未登录态 */}
          {!loginChecked ? (
            <Text className="block text-[#9A8F8F] mt-2 text-center" style={{ fontSize: 13, lineHeight: '20px' }}>
              正在检查登录状态…
            </Text>
          ) : !loggedIn ? (
            <>
              <Text className="block text-[#9A8F8F] mt-2 text-center" style={{ fontSize: 13, lineHeight: '20px' }}>
                请先登录后再帮好友助力
              </Text>
              <Button
                className="w-full mt-5 bg-[#FF4757]"
                style={{ borderRadius: 999 }}
                onClick={goLogin}
              >
                <View className="flex flex-row items-center justify-center">
                  <UserPlus size={16} color="#FFFFFF" />
                  <Text className="block text-white font-semibold ml-2" style={{ fontSize: 15 }}>
                    授权登录
                  </Text>
                </View>
              </Button>
            </>
          ) : added ? (
            <Text className="block text-[#9A8F8F] mt-2 text-center" style={{ fontSize: 13, lineHeight: '20px' }}>
              {result?.message || `已为 ${result?.sharerName || '好友'} 助力，可玩次数 +1`}
            </Text>
          ) : result ? (
            <Text className="block text-[#9A8F8F] mt-2 text-center" style={{ fontSize: 13, lineHeight: '20px' }}>
              {result?.message || '助力没有成功'}
            </Text>
          ) : (
            <Text className="block text-[#9A8F8F] mt-2 text-center" style={{ fontSize: 13, lineHeight: '20px' }}>
              好友邀请你帮他增加一次游玩机会，点击下方按钮即可助力
            </Text>
          )}

          {/* 助力成功后的进度信息 */}
          {added ? (
            <View className="w-full mt-4 px-4 py-3" style={{ background: '#FFF7F5', borderRadius: 16 }}>
              <View className="flex flex-row items-center">
                <Gift size={15} color="#FF4757" />
                <Text className="block text-[#3D2B2B] ml-2 font-semibold" style={{ fontSize: 13 }}>
                  {result?.sharerName || '好友'} 今日已获助力 {result?.bonus ?? 1}/{result?.maxBonus ?? 3} 次
                </Text>
              </View>
              <Text className="block text-[#9A8F8F] mt-1" style={{ fontSize: 11 }}>
                每天最多帮同一位好友助力 1 次，明天还可以再来
              </Text>
            </View>
          ) : null}

          {/* 未助力时的玩法说明 */}
          {loginChecked && loggedIn && !added && !result ? (
            <View className="w-full mt-4 px-4 py-3" style={{ background: '#FFF7F5', borderRadius: 16 }}>
              <View className="flex flex-row items-center">
                <Users size={15} color="#9A8F8F" />
                <Text className="block text-[#6B5B5B] ml-2" style={{ fontSize: 12 }}>
                  点击「为好友助力」即可为 TA 增加一次游玩机会
                </Text>
              </View>
            </View>
          ) : null}

          {/* 主操作按钮 */}
          {loginChecked && loggedIn && !added ? (
            <Button
              className="w-full mt-5 bg-[#FF4757]"
              style={{ borderRadius: 999 }}
              disabled={assisting}
              onClick={() => void doAssist()}
            >
              <View className="flex flex-row items-center justify-center">
                {assisting ? (
                  <Text className="block text-white font-semibold" style={{ fontSize: 15 }}>
                    助力中…
                  </Text>
                ) : (
                  <>
                    <HandHeart size={16} color="#FFFFFF" />
                    <Text className="block text-white font-semibold ml-2" style={{ fontSize: 15 }}>
                      为好友助力
                    </Text>
                  </>
                )}
              </View>
            </Button>
          ) : null}

          {/* 重新助力 */}
          {!assisting && !added && result && !result.reason ? (
            <Button
              className="w-full mt-3 border-0"
              style={{ borderRadius: 999, background: '#FFF1F2' }}
              onClick={() => {
                setResult(null)
                void doAssist()
              }}
            >
              <Text className="block font-semibold" style={{ fontSize: 14, color: '#FF4757' }}>
                重新助力
              </Text>
            </Button>
          ) : null}

          {/* 去大厅 */}
          <Button className="w-full mt-3 border-0" style={{ borderRadius: 999, background: '#FFF1F2' }} onClick={goLobby}>
            <View className="flex flex-row items-center justify-center">
              <Text className="block font-semibold" style={{ fontSize: 14, color: '#FF4757' }}>
                我也要玩消消乐
              </Text>
              <ChevronRight size={16} color="#FF4757" />
            </View>
          </Button>

          {added ? (
            <View className="mt-4 flex flex-row items-center justify-center">
              <Text className="block text-[#9A8F8F]" style={{ fontSize: 12 }}>
                感谢帮忙，好友可以继续闯关啦
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  )
}
