import Taro from '@tarojs/taro'
import { View, Text } from '@tarojs/components'
import { useState, useEffect, useCallback, useRef } from 'react'
import { Sparkles, CircleAlert, CircleCheck, Info } from 'lucide-react-taro'
import { Portal } from '@/components/ui/portal'
import './index.css'

export type PopAlertType = 'info' | 'success' | 'error' | 'lottery'

export interface PopAlertOptions {
  title?: string
  content: string
  /** 主按钮文案，默认「知道啦」 */
  confirmText?: string
  /** 是否显示取消按钮 */
  showCancel?: boolean
  /** 取消按钮文案，默认「先不啦」 */
  cancelText?: string
  type?: PopAlertType
  /** 点击遮罩是否关闭，默认 false */
  maskClosable?: boolean
  onConfirm?: () => void
  onCancel?: () => void
  onClose?: () => void
}

interface AlertState extends PopAlertOptions {
  visible: boolean
  id: number
}

/* ---------------- 全局单例控制 ---------------- */
let seq = 0
type Listener = (state: AlertState) => void
const listeners: Listener[] = []

/**
 * 是否使用微信原生弹窗兜底。
 * 默认关闭：使用自绘弹层（视觉统一，通过 RootPortal 挂到小程序根节点，真机可正常显示）。
 * 若线上出现自绘弹层被基础库/审核策略影响，可临时设为 true 切回原生弹窗。
 */
const USE_NATIVE_MODAL_FALLBACK = false

const isMiniProgram = () =>
  Taro.getEnv() === Taro.ENV_TYPE.WEAPP || Taro.getEnv() === Taro.ENV_TYPE.TT

const showMiniProgramModal = (options: PopAlertOptions, showCancel: boolean) => {
  Taro.showModal({
    title: options.title || '提示',
    content: options.content,
    confirmText: options.confirmText || '知道啦',
    cancelText: options.cancelText || '先不啦',
    showCancel,
  }).then((result) => {
    if (result.confirm) {
      options.onConfirm?.()
    } else if (result.cancel) {
      options.onCancel?.()
    }
    options.onClose?.()
  })
}

const show = (options: PopAlertOptions) => {
  seq += 1
  const state: AlertState = {
    type: 'info',
    confirmText: '知道啦',
    cancelText: '先不啦',
    maskClosable: false,
    ...options,
    visible: true,
    id: seq,
  }
  listeners.forEach((fn) => fn(state))
}

const hide = () => {
  listeners.forEach((fn) => fn({ visible: false, content: '', id: seq }))
}

const TYPE_META: Record<PopAlertType, { icon: string; color: string; bg: string; emoji?: string }> = {
  info: { icon: 'info', color: '#FF4757', bg: 'rgba(255,71,87,0.10)' },
  success: { icon: 'check', color: '#16A34A', bg: 'rgba(22,163,74,0.10)' },
  error: { icon: 'alert', color: '#F97316', bg: 'rgba(249,115,22,0.12)' },
  lottery: { icon: 'sparkles', color: '#FBBF24', bg: 'rgba(251,191,36,0.16)' },
}

const AlertIcon = ({ type }: { type: PopAlertType }) => {
  const meta = TYPE_META[type]
  if (type === 'success') return <CircleCheck size={34} color={meta.color} />
  if (type === 'error') return <CircleAlert size={34} color={meta.color} />
  if (type === 'lottery') return <Sparkles size={34} color="#E2A400" />
  return <Info size={34} color={meta.color} />
}

/**
 * 自定义提示弹层（小程序 / H5 通用）
 * 用法：
 *   PopAlert.show({ content: '内容' })
 *   PopAlert.confirm({ title, content, confirmText, showCancel: true, onConfirm })
 */
export const PopAlert = {
  show: (options: PopAlertOptions) => {
    if (USE_NATIVE_MODAL_FALLBACK && isMiniProgram()) {
      showMiniProgramModal(options, false)
      return
    }
    show({ ...options, showCancel: false })
  },
  confirm: (options: PopAlertOptions) => {
    if (USE_NATIVE_MODAL_FALLBACK && isMiniProgram()) {
      showMiniProgramModal(options, true)
      return
    }
    show({ ...options, showCancel: true })
  },
  hide,
  /**
   * Promise 版确认弹窗，返回用户是否点了确认
   * 用法：if (await PopAlert.confirmAsync({ content: 'xxx' })) { ... }
   */
  confirmAsync: (options: PopAlertOptions) => {
    if (USE_NATIVE_MODAL_FALLBACK && isMiniProgram()) {
      return Taro.showModal({
        title: options.title || '提示',
        content: options.content,
        confirmText: options.confirmText || '知道啦',
        cancelText: options.cancelText || '先不啦',
        showCancel: options.showCancel !== false,
      }).then((result) => {
        if (result.confirm) {
          options.onConfirm?.()
        } else if (result.cancel) {
          options.onCancel?.()
        }
        options.onClose?.()
        return result.confirm
      })
    }
    return new Promise<boolean>((resolve) => {
      show({
        ...options,
        showCancel: options.showCancel !== false,
        onConfirm: () => {
          options.onConfirm?.()
          resolve(true)
        },
        onCancel: () => {
          options.onCancel?.()
          resolve(false)
        },
        onClose: options.onClose,
      })
    })
  },
}

/** 挂载在页面/根节点的宿主组件，全站只需一处 */
export const PopAlertHost = () => {
  const [state, setState] = useState<AlertState>({ visible: false, content: '', id: 0 })
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    const listener: Listener = (next) => setState(next)
    listeners.push(listener)
    return () => {
      const idx = listeners.indexOf(listener)
      if (idx > -1) listeners.splice(idx, 1)
    }
  }, [])

  const close = useCallback((action: 'confirm' | 'cancel' | 'mask') => {
    const current = stateRef.current
    setState((prev) => ({ ...prev, visible: false }))
    if (action === 'confirm') current.onConfirm?.()
    if (action === 'cancel') current.onCancel?.()
    current.onClose?.()
  }, [])

  if (!state.visible) return null

  const type = state.type || 'info'
  const meta = TYPE_META[type]
  const isLottery = type === 'lottery'

  const panel = (
    <View className="popalert-mask" onClick={() => state.maskClosable && close('mask')}>
      <View className="popalert-panel" onClick={(e) => e.stopPropagation()}>
        <View
          className="popalert-badge"
          style={{ backgroundColor: meta.bg }}
        >
          <AlertIcon type={type} />
        </View>

        {state.title ? (
          <Text className="popalert-title">{state.title}</Text>
        ) : null}

        <Text className="popalert-content">{state.content}</Text>

        <View className="popalert-actions">
          {state.showCancel ? (
            <View className="popalert-btn popalert-btn-ghost" onClick={() => close('cancel')}>
              <Text className="popalert-btn-text-ghost">{state.cancelText}</Text>
            </View>
          ) : null}
          <View
            className="popalert-btn popalert-btn-primary"
            onClick={() => close('confirm')}
            style={
              isLottery
                ? { background: 'linear-gradient(135deg, #FBBF24 0%, #F97316 100%)' }
                : undefined
            }
          >
            <Text className="popalert-btn-text-primary">{state.confirmText}</Text>
          </View>
        </View>
      </View>
    </View>
  )

  // 小程序端挂到根节点，避免被页面滚动容器 / TabBar / 原生组件层级遮挡
  return <Portal>{panel}</Portal>
}

export default PopAlert
