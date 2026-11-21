import { useCallback, useEffect, useRef, useState } from 'react'
import Taro from '@tarojs/taro'
import { Network } from '@/network'
import { ShakeDetector } from './shake-detector'
import { ShakeSensorManager } from './shake-sensor'

/** 摇一摇开奖的 UI 状态机，与请求生命周期一一对应 */
export type ShakePhase =
  | 'inactive'
  | 'calibrating'
  | 'ready'
  | 'swinging'
  | 'submitting'
  | 'unknown'
  | 'result'
  | 'exhausted'
  | 'sensor-error'

export interface ShakeDrawPayload {
  result?: 'won' | 'miss'
  remaining?: number
  remaining_attempts?: number
  voucher?: unknown
  [key: string]: unknown
}

interface PendingDraw {
  sessionId: string
  requestId: string
  createdAt: number
}

interface UseShakeDrawOptions {
  sessionId: string | null
  /** 仅在摇奖视图可见时启用传感器 */
  active: boolean
  isMiniApp: boolean
  /** 后台活动配置的灵敏度阈值（原 shake_threshold），数值越大越不灵敏 */
  sensitivity?: number
  onSettled: (payload: ShakeDrawPayload) => void
  onExhausted: (message: string) => void
}

const PENDING_KEY = 'team-coupon:pending-shake-draw'
const RECOVERY_TIMES = 5
const RECOVERY_INTERVAL = 2000

function readPending(): PendingDraw | null {
  try {
    const value = Taro.getStorageSync(PENDING_KEY)
    if (!value) return null
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (!parsed?.sessionId || !parsed?.requestId) return null
    // 超过 5 分钟的挂起请求不再自动恢复，避免跨场次串扰
    if (Date.now() - Number(parsed.createdAt || 0) > 5 * 60 * 1000) return null
    return parsed as PendingDraw
  } catch {
    return null
  }
}

function writePending(value: PendingDraw | null) {
  try {
    if (value) Taro.setStorageSync(PENDING_KEY, JSON.stringify(value))
    else Taro.removeStorageSync(PENDING_KEY)
  } catch {
    // 存储不可用时退化为内存态，不影响主流程
  }
}

/** 错误分类：可重试、业务失败、结果未知（必须查询而非重新抽） */
function classifyError(error: unknown): { kind: 'exhausted' | 'retry' | 'unknown'; message: string } {
  const anyError = error as { statusCode?: number; message?: string; data?: { msg?: string; message?: string } }
  const status = anyError?.statusCode || (anyError?.data as { statusCode?: number } | undefined)?.statusCode || 0
  const message =
    anyError?.data?.msg || anyError?.data?.message || anyError?.message || '网络异常，请稍后再试'
  const text = String(message)
  if (status === 410 || /时间已结束|已结束|已过期|次数已用完|机会已用完|次数用完/.test(text)) {
    return { kind: 'exhausted', message: text }
  }
  if (status === 429 || /太快|频繁|稍后再试/.test(text)) {
    return { kind: 'retry', message: text }
  }
  if (status >= 400 && status < 500 && status !== 408) {
    // 明确的业务拒绝：不查询、不重复抽取
    return { kind: 'retry', message: text }
  }
  return { kind: 'unknown', message: '结果确认中，请稍候' }
}

export function useShakeDraw({ sessionId, active, isMiniApp, sensitivity, onSettled, onExhausted }: UseShakeDrawOptions) {
  const [phase, setPhase] = useState<ShakePhase>('inactive')
  const [message, setMessage] = useState('准备就绪，摇一摇手机开奖')
  const [detail, setDetail] = useState('')
  const [intensity, setIntensity] = useState(0)
  const [swings, setSwings] = useState(0)

  const detectorRef = useRef<ShakeDetector | null>(null)
  const sensorRef = useRef<ShakeSensorManager | null>(null)
  const busyRef = useRef(false)
  const activeRef = useRef(active)
  const sessionRef = useRef(sessionId)
  const phaseRef = useRef<ShakePhase>('inactive')
  const mountedRef = useRef(true)
  const lastUiUpdateRef = useRef(0)
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const settledTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const manualTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])
  const manualPlayingRef = useRef(false)
  const onSettledRef = useRef(onSettled)
  const onExhaustedRef = useRef(onExhausted)

  activeRef.current = active
  sessionRef.current = sessionId
  onSettledRef.current = onSettled
  onExhaustedRef.current = onExhausted

  const setSafePhase = useCallback((next: ShakePhase) => {
    phaseRef.current = next
    if (mountedRef.current) setPhase(next)
  }, [])

  /** 触觉反馈：仅在支持的小程序端生效，失败静默 */
  const vibrate = useCallback(
    (type: 'heavy' | 'medium') => {
      if (!isMiniApp) return
      try {
        Taro.vibrateShort({ type, fail: () => undefined })
      } catch {
        // 端上不支持震动时静默
      }
    },
    [isMiniApp],
  )

  const stopSensor = useCallback(() => {
    sensorRef.current?.stop()
    manualPlayingRef.current = false
    manualTimersRef.current.forEach((timer) => clearTimeout(timer))
    manualTimersRef.current = []
  }, [])

  const queryDrawByRequest = useCallback(async (pending: PendingDraw) => {
    const res = await Network.request({
      url: `/api/team-coupon/sessions/${pending.sessionId}/draws/by-request/${encodeURIComponent(pending.requestId)}`,
      method: 'GET',
    })
    return (res.data as { data?: { status?: string; data?: ShakeDrawPayload } })?.data
  }, [])

  /** 结果未知：只能按 requestId 查询，绝不重新抽 */
  const recover = useCallback(
    (pending: PendingDraw, attempt = 0) => {
      if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current)
      if (attempt >= RECOVERY_TIMES) {
        busyRef.current = false
        setSafePhase('unknown')
        setMessage('结果确认中，请稍后重试')
        setDetail('网络不稳定，奖品以服务端结果为准，不会重复扣减次数')
        return
      }
      recoveryTimerRef.current = setTimeout(async () => {
        try {
          const data = await queryDrawByRequest(pending)
          if (!mountedRef.current) return
          if (data?.status === 'COMPLETED' && data.data) {
            writePending(null)
            busyRef.current = false
            detectorRef.current?.lock(Date.now())
            setSafePhase('result')
            setMessage('开奖成功')
            setDetail('')
            onSettledRef.current(data.data)
            return
          }
          if (data?.status === 'NOTFOUND') {
            writePending(null)
            busyRef.current = false
            detectorRef.current?.release(Date.now())
            setSafePhase('ready')
            setMessage('本次请求未完成，请重新摇一摇')
            setDetail('未扣减次数，可继续摇动')
            return
          }
          recover(pending, attempt + 1)
        } catch {
          if (mountedRef.current) recover(pending, attempt + 1)
        }
      }, attempt === 0 ? 0 : RECOVERY_INTERVAL)
    },
    [queryDrawByRequest, setSafePhase],
  )

  const submit = useCallback(async () => {
    manualPlayingRef.current = false
    const sid = sessionRef.current
    if (!sid || busyRef.current || !activeRef.current) return
    if (phaseRef.current === 'exhausted' || phaseRef.current === 'submitting') return

    busyRef.current = true
    const requestId = `${sid}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`
    const pending: PendingDraw = { sessionId: sid, requestId, createdAt: Date.now() }
    writePending(pending)
    detectorRef.current?.lock(Date.now())
    vibrate('medium')
    setSafePhase('submitting')
    setMessage('开奖中...')
    setDetail('正在为你抽取，请稍候')
    setSwings(0)

    try {
      const res = await Network.request({
        url: `/api/team-coupon/sessions/${sid}/draw`,
        method: 'POST',
        data: { request_id: requestId },
      })
      writePending(null)
      busyRef.current = false
      const payload = (res.data as { data?: ShakeDrawPayload })?.data || {}
      setSafePhase('result')
      setMessage(payload.result === 'won' ? '恭喜中奖！' : '本次未中奖')
      setDetail('')
      vibrate('medium')
      onSettledRef.current(payload)
      if (payload.max_wins_reached) {
        settledTimerRef.current = setTimeout(() => {
          onExhaustedRef.current('本场已获得一份奖品，请查看我的奖品')
        }, 1800)
      }
    } catch (error) {
      const classified = classifyError(error)
      if (classified.kind === 'unknown') {
        setSafePhase('unknown')
        setMessage('结果确认中...')
        setDetail('正在核对本次结果，请不要重复摇动')
        recover(pending)
        return
      }
      writePending(null)
      busyRef.current = false
      detectorRef.current?.release(Date.now())
      if (classified.kind === 'exhausted') {
        setSafePhase('exhausted')
        setMessage(classified.message)
        setDetail('可查看我的奖品，或等待下一场组队')
        onExhaustedRef.current(classified.message)
        return
      }
      setSafePhase('ready')
      setMessage(classified.message)
      setDetail('未扣减次数，可继续摇动')
    }
  }, [recover, setSafePhase, vibrate])

  /** 无传感器时也能完整参与：两次摇动动画结束后，只提交一次抽奖请求 */
  const manualPlay = useCallback(() => {
    if (!activeRef.current || !sessionRef.current || busyRef.current || manualPlayingRef.current) return
    if (['submitting', 'unknown', 'result', 'exhausted'].includes(phaseRef.current)) return
    sensorRef.current?.stop()
    manualPlayingRef.current = true
    setSafePhase('swinging')
    setMessage('手动摇起来！')
    setDetail('左右摇动两次，马上为你开奖')
    setSwings(0)
    setIntensity(0.65)
    manualTimersRef.current.forEach((timer) => clearTimeout(timer))
    manualTimersRef.current = [
      setTimeout(() => { if (mountedRef.current) setSwings(1) }, 300),
      setTimeout(() => { if (mountedRef.current) setSwings(2) }, 600),
      setTimeout(() => { void submit() }, 850),
    ]
  }, [setSafePhase, submit])

  /** 传感器回调：只负责识别摇动，不参与概率与库存 */
  const handleSample = useCallback(
    (res: { x: number; y: number; z: number }) => {
      if (!activeRef.current || busyRef.current || manualPlayingRef.current) return
      const detector = detectorRef.current
      if (!detector) return
      const now = Date.now()
      const result = detector.feed({ x: res.x, y: res.y, z: res.z, timestamp: now })

      if (now - lastUiUpdateRef.current > 120) {
        lastUiUpdateRef.current = now
        if (mountedRef.current) {
          setIntensity(result.intensity)
          setSwings(result.swings)
        }
      }

      if (result.status === 'CALIBRATING') {
        if (phaseRef.current !== 'calibrating') {
          setSafePhase('calibrating')
          setMessage('拿稳手机校准中')
          setDetail('请保持手机静止片刻')
        }
        return
      }
      if (phaseRef.current === 'calibrating' && result.status === 'ARMED') {
        setSafePhase('ready')
        setMessage('可以摇动了')
        setDetail('拿稳手机，大幅摇动完成 2 次往返即可开奖')
      }
      if (result.status === 'CANDIDATE' && phaseRef.current === 'ready') {
        setSafePhase('swinging')
        setMessage('继续摇动')
      }
      if (result.status === 'ARMED' && phaseRef.current === 'swinging') {
        setSafePhase('ready')
        setMessage('可以摇动了')
      }
      if (result.triggered) {
        vibrate('heavy')
        void submit()
      }
    },
    [setSafePhase, submit, vibrate],
  )

  const retrySensor = useCallback(async () => {
    const sensor = sensorRef.current
    if (!sensor || !activeRef.current || busyRef.current) return
    setSafePhase('calibrating')
    setMessage('正在重新连接传感器')
    setDetail('请保持手机静止片刻')
    detectorRef.current?.reset(Date.now())
    const result = await sensor.start(handleSample)
    if (!mountedRef.current || !activeRef.current) return
    if (result.ok) {
      setSafePhase('calibrating')
      setMessage('拿稳手机校准中')
      setDetail('传感器已连接，请保持手机静止片刻')
    } else {
      setSafePhase('sensor-error')
      setMessage('摇一摇权限未开启')
      setDetail(result.reason || '可前往微信设置授权，或使用手动开奖')
    }
  }, [handleSample, setSafePhase])

  const openSensorSettings = useCallback(() => {
    if (!isMiniApp) {
      setMessage('请使用微信小程序真机预览')
      setDetail('当前环境不支持传感器设置；仍可点“点我开奖”参与')
      return
    }
    try {
      Taro.openSetting({
        success: () => setTimeout(() => void retrySensor(), 300),
        fail: () => {
          setMessage('暂时无法打开权限设置')
          setDetail('可直接使用下方“点我开奖”，不影响本次参与')
        },
      })
    } catch {
      setMessage('暂时无法打开权限设置')
      setDetail('可直接使用下方“点我开奖”，不影响本次参与')
    }
  }, [isMiniApp, retrySensor])

  const retryRecovery = useCallback(() => {
    const pending = readPending()
    if (!pending) {
      setSafePhase('ready')
      setMessage('可以摇动了')
      setDetail('')
      return
    }
    busyRef.current = true
    setSafePhase('unknown')
    setMessage('结果确认中...')
    recover(pending)
  }, [recover, setSafePhase])

  // 传感器生命周期：仅摇奖视图可见时启用（小程序加速度计 / H5 devicemotion 双通道）
  useEffect(() => {
    if (!active || !sessionId) {
      stopSensor()
      return
    }

    // 沿用后台灵敏度配置：抬高判定门槛，需要明显的大幅摇动才会触发，避免轻微晃动误判
    const peak = Math.min(3.6, Math.max(2.2, (sensitivity || 1.2) * 2.6))
    const detector = new ShakeDetector({ peakThreshold: peak, minPeakDelta: peak * 0.55 })
    detector.reset(Date.now())
    detectorRef.current = detector
    busyRef.current = false
    setSafePhase('calibrating')
    setMessage('拿稳手机校准中')
    setDetail('请保持手机静止片刻')

    // 能力检测：API 可用性与运行环境支持情况
    const sensor = new ShakeSensorManager()
    sensorRef.current = sensor
    const capability = sensor.detect()
    if (!capability.supported) {
      setSafePhase('sensor-error')
      setMessage('当前环境不支持摇一摇')
      setDetail(capability.reason || '可点下方按钮手动开奖')
      return
    }

    // 进入页面先恢复未决请求：锁屏、切后台、断网回来都能拿到真实结果
    const pending = readPending()
    if (pending && pending.sessionId === sessionId) {
      busyRef.current = true
      setSafePhase('unknown')
      setMessage('结果确认中...')
      setDetail('检测到未完成的请求，正在核对结果')
      recover(pending)
    }

    // 传感器模块启动：回调只做采样转发，判定与请求在 hook 内完成
    void sensor.start(handleSample).then((started) => {
      if (!mountedRef.current) return
      if (!started.ok) {
        setSafePhase('sensor-error')
        setMessage('当前环境不支持摇一摇')
        setDetail(started.reason || '可点下方按钮手动开奖')
      }
    })

    return () => {
      sensor.stop()
      detectorRef.current = null
    }
  }, [active, sessionId, sensitivity, handleSample, recover, setSafePhase, stopSensor])

  // 结果展示后回到可摇状态（次数未用完时）
  useEffect(() => {
    if (phase !== 'result') return
    if (settledTimerRef.current) clearTimeout(settledTimerRef.current)
    settledTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return
      if (phaseRef.current !== 'result') return
      detectorRef.current?.release(Date.now())
      setSafePhase('ready')
      setMessage('可以摇动了')
      setDetail('拿稳手机，大幅摇动完成 2 次往返即可开奖')
    }, 1600)
    return () => {
      if (settledTimerRef.current) clearTimeout(settledTimerRef.current)
    }
  }, [phase, setSafePhase])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (recoveryTimerRef.current) clearTimeout(recoveryTimerRef.current)
      if (settledTimerRef.current) clearTimeout(settledTimerRef.current)
      stopSensor()
    }
  }, [stopSensor])

  return {
    phase,
    message,
    detail,
    intensity,
    swings,
    busy: phase === 'submitting' || phase === 'unknown',
    canShake: !busyRef.current && phase !== 'exhausted' && phase !== 'submitting' && phase !== 'unknown',
    retryRecovery,
    retrySensor,
    openSensorSettings,
    manualPlay,
    /** 降级入口：传感器不可用 / 不便摇动时手动触发同一抽奖流程 */
    submit,
  }
}
