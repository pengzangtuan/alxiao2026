import { View, Text } from '@tarojs/components'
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
  onRetryRecovery: () => void
  onRetrySensor: () => void
  onOpenSensorSettings: () => void
  /** 降级入口：传感器不可用 / 不便摇动时手动开奖 */
  onManualPlay: () => void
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
  'sensor-error': '可手动摇奖',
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
  onRetryRecovery,
  onRetrySensor,
  onOpenSensorSettings,
  onManualPlay,
}: ShakePanelProps) {
  const busy = phase === 'submitting' || phase === 'unknown'
  const swinging = phase === 'swinging'
  /** 悬念等待：抽奖请求已发出、结果未知，进入蓄力揭晓动画 */
  const conjuring = phase === 'submitting' || phase === 'unknown'
  const showRipple = intensity > 0.25 || swinging || conjuring
  /** 降级入口：当前环境摇一摇不可用时显示 */
  const manualVisible = !busy && phase === 'sensor-error' && remaining > 0

  /** 实时摇动反馈：强度驱动手机倾斜与动效线亮度（hook 已做 120ms 节流） */
  const tilt = Math.min(1, intensity) * 12
  const phoneTilt = !swinging && !conjuring && tilt > 0.6 ? { transform: `rotate(${tilt.toFixed(1)}deg)` } : undefined
  const motionOpacity = Math.min(1, 0.25 + intensity * 1.4)

  const phoneEmoji = phase === 'unknown' ? '⏳' : phase === 'submitting' ? '🎁' : '📱'
  const phoneText = phase === 'unknown' ? '确认中' : phase === 'submitting' ? '开奖中' : '摇一摇'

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

        <View
          className={`sp-stage ${swinging ? 'sp-stage-active' : ''}`}
          onClick={phase === 'sensor-error' ? onManualPlay : undefined}
          hoverClass={phase === 'sensor-error' ? 'btn-spring-hover' : 'none'}
          hoverStayTime={0}
        >
          {conjuring && <View className="sp-conjure" />}
          <View className={`sp-ripple ${showRipple ? 'sp-ripple-show' : ''}`} />
          <View className={`sp-ripple sp-ripple-late ${showRipple ? 'sp-ripple-show' : ''}`} />
          <View className="sp-motion sp-motion-left" style={{ opacity: motionOpacity }}>
            <View className="sp-motion-line" />
            <View className="sp-motion-line sp-motion-line-short" />
          </View>
          <View className="sp-motion sp-motion-right" style={{ opacity: motionOpacity }}>
            <View className="sp-motion-line" />
            <View className="sp-motion-line sp-motion-line-short" />
          </View>
          <View
            className={`sp-phone ${swinging ? 'sp-phone-shake' : ''} ${conjuring ? 'sp-phone-conjure' : ''}`}
            style={phoneTilt}
          >
            <View className="sp-phone-speaker" />
            <View className="sp-phone-screen">
              <Text className="sp-phone-emoji">{phoneEmoji}</Text>
              <Text className="sp-phone-text">{phoneText}</Text>
            </View>
            <View className="sp-phone-home" />
          </View>
        </View>

        <View className="sp-progress">
          {[0, 1].map((i) => (
            <View key={i} className={`sp-progress-seg ${swings > i ? 'sp-progress-on' : ''}`} />
          ))}
        </View>

        <Text className="sp-message">{phase === 'sensor-error' ? '点手机，手动摇一把' : message}</Text>
        <Text className="sp-detail">
          {phase === 'sensor-error' ? '无需传感器，摇动动画结束后自动开奖' : detail || '拿稳手机，大幅摇动完成 2 次往返'}
        </Text>
        {swings > 0 && !busy && <Text className="sp-swings">已识别 {swings} 次有效往返</Text>}
      </View>

      {/* 降级入口：传感器不可用 / 非小程序环境，手动触发同一开奖流程 */}
      {manualVisible && (
        <View className="sp-sensor-actions">
          <View
            className="sp-manual-action"
            hoverClass="btn-spring-hover"
            hoverStayTime={0}
            onClick={onManualPlay}
          >
            <Text className="sp-manual-text">手动摇一把</Text>
            <Text className="sp-manual-sub">摇动两次自动开奖 · 每把最多一份奖品</Text>
          </View>
          <View
            className="sp-sensor-retry"
            hoverClass="btn-spring-hover"
            hoverStayTime={0}
            onClick={onRetrySensor}
          >
            <Text className="sp-sensor-retry-text">重新检测传感器</Text>
          </View>
          {isMiniApp && (
            <View
              className="sp-sensor-settings"
              hoverClass="btn-spring-hover"
              hoverStayTime={0}
              onClick={onOpenSensorSettings}
            >
              <Text className="sp-sensor-settings-text">打开权限设置</Text>
            </View>
          )}
        </View>
      )}

      <View className="sp-meta">
        <Text className="sp-meta-text">剩余 {Math.max(0, remaining)} 次机会</Text>
        <Text className="sp-meta-text">本场倒计时 {secondsLeft}s</Text>
      </View>

      {phase === 'unknown' && (
        <View className="sp-recovery-action" onClick={onRetryRecovery}>
          <Text className="sp-recovery-text">重新查询开奖结果</Text>
        </View>
      )}
    </View>
  )
}
