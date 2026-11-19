import { View, Text } from '@tarojs/components'
import { Button } from '@/components/ui/button'
import type { ShakePhase } from './use-shake-draw'

export interface ShakePrizeItem {
  id: string
  kind?: string
  title?: string
}

interface ShakePanelProps {
  phase: ShakePhase
  message: string
  detail: string
  intensity: number
  swings: number
  remaining: number
  secondsLeft: number
  isMiniApp: boolean
  prizes: ShakePrizeItem[]
  prizeIcon: (kind?: string) => string
  prizeLabel: (title?: string) => string
  onManualDraw: () => void
  onRetryRecovery: () => void
}

const PHASE_BADGE: Record<ShakePhase, string> = {
  inactive: '准备中',
  calibrating: '拿稳校准中',
  ready: '可以摇动',
  swinging: '识别摇动中',
  submitting: '开奖中',
  unknown: '结果确认中',
  result: '开奖完成',
  exhausted: '机会已用完',
  'sensor-error': '手动开奖',
}

export function ShakePanel({
  phase,
  message,
  detail,
  intensity,
  swings,
  remaining,
  secondsLeft,
  isMiniApp,
  prizes,
  prizeIcon,
  prizeLabel,
  onManualDraw,
  onRetryRecovery,
}: ShakePanelProps) {
  const busy = phase === 'submitting' || phase === 'unknown'
  const shaking = phase === 'swinging' || phase === 'submitting'
  const exhausted = phase === 'exhausted' || remaining <= 0
  const showRipple = intensity > 0.25 || shaking

  return (
    <View className="sp-wrap">
      {/* 主体区：倒计时 + 状态 + 摇动舞台 + 主文案 */}
      <View className="sp-hero">
        <View className="sp-hero-top">
          <View className="sp-countdown">
            <Text className="sp-countdown-num">{String(Math.max(0, secondsLeft)).padStart(2, '0')}</Text>
            <Text className="sp-countdown-unit">秒</Text>
          </View>
          <View className={`sp-badge sp-badge-${phase}`}>
            <View className="sp-badge-dot" />
            <Text className="sp-badge-text">{PHASE_BADGE[phase]}</Text>
          </View>
        </View>

        <View className={`sp-stage ${shaking ? 'sp-stage-active' : ''}`}>
          <View className={`sp-ripple ${showRipple ? 'sp-ripple-show' : ''}`} />
          <View className={`sp-ripple sp-ripple-late ${showRipple ? 'sp-ripple-show' : ''}`} />
          <View className="sp-motion sp-motion-left">
            <View className="sp-motion-line" />
            <View className="sp-motion-line sp-motion-line-short" />
          </View>
          <View className="sp-motion sp-motion-right">
            <View className="sp-motion-line" />
            <View className="sp-motion-line sp-motion-line-short" />
          </View>
          <View className={`sp-phone ${shaking ? 'sp-phone-shake' : ''}`}>
            <View className="sp-phone-speaker" />
            <View className="sp-phone-screen">
              <Text className="sp-phone-emoji">{phase === 'submitting' ? '🎁' : '📱'}</Text>
              <Text className="sp-phone-text">{phase === 'submitting' ? '开奖中' : '摇一摇'}</Text>
            </View>
            <View className="sp-phone-home" />
          </View>
        </View>

        <View className="sp-progress">
          {[0, 1].map((i) => (
            <View key={i} className={`sp-progress-seg ${swings > i ? 'sp-progress-on' : ''}`} />
          ))}
        </View>

        <Text className="sp-message">{message}</Text>
        <Text className="sp-detail">
          {detail || (isMiniApp ? '用力摇动手机，完成 2 次往返即可开奖' : 'H5 预览可点击下方按钮模拟开奖')}
        </Text>
        {swings > 0 && !busy && <Text className="sp-swings">已识别 {swings} 次有效往返</Text>}
      </View>

      {/* 奖池预览：只展示真实奖池配置，不做滚动与假定格 */}
      <View className="sp-prizes">
        {prizes.slice(0, 3).map((item) => (
          <View key={item.id} className="sp-prize">
            <Text className="sp-prize-icon">{prizeIcon(item.kind)}</Text>
            <Text className="sp-prize-name">{prizeLabel(item.title)}</Text>
          </View>
        ))}
        {prizes.length === 0 && <Text className="sp-prize-empty">本档位奖品以实际开奖结果为准</Text>}
      </View>

      <View className="sp-meta">
        <Text className="sp-meta-text">剩余 {Math.max(0, remaining)} 次机会</Text>
        <Text className="sp-meta-text">本场倒计时 {secondsLeft}s</Text>
      </View>

      {phase === 'unknown' ? (
        <Button className="sp-button" onClick={onRetryRecovery}>
          <Text className="sp-button-text">重新查询开奖结果</Text>
        </Button>
      ) : (
        <Button className={`sp-button ${exhausted || busy ? 'sp-button-disabled' : ''}`} onClick={onManualDraw}>
          <Text className="sp-button-text">
            {busy ? '开奖处理中' : exhausted ? '本场机会已用完' : isMiniApp ? '摇一摇 / 点我开奖' : '点我模拟摇一摇'}
          </Text>
        </Button>
      )}
      <Text className="sp-tip">每次有效摇动只提交一次，结果由服务端决定，网络异常不会重复扣次数</Text>
    </View>
  )
}
