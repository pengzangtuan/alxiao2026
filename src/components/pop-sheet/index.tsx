import { Button } from '@/components/ui/button'
import { Text, View } from '@tarojs/components'
import { useEffect, useState } from 'react'
import './index.css'

export interface PopSheetItem {
  /** 主标题 */
  title: string
  /** 副标题 / 说明 */
  desc?: string
  /** 是否禁用 */
  disabled?: boolean
  /** 右侧标记文字（如「已选」「不可用」） */
  tag?: string
}

export interface PopSheetOptions {
  /** 抽屉标题 */
  title?: string
  /** 选项列表 */
  items: PopSheetItem[]
  /** 当前选中项下标 */
  selectedIndex?: number
  /** 取消按钮文案 */
  cancelText?: string
  /** 选择回调 */
  onSelect: (index: number) => void
  /** 点击禁用项回调（可选，用于告知禁用原因） */
  onDisabledPress?: (index: number) => void
  /** 取消回调 */
  onCancel?: () => void
}

interface SheetState extends PopSheetOptions {
  visible: boolean
  /** 关闭动画中 */
  closing: boolean
}

let updateState: ((s: Partial<SheetState>) => void) | null = null

const defaultState: SheetState = {
  visible: false,
  closing: false,
  items: [],
  onSelect: () => {},
}

/**
 * 全局底部选择抽屉：替代 Taro.showActionSheet
 *
 * PopSheet.show({ title, items, selectedIndex, onSelect })
 */
export const PopSheet = {
  /**
   * 打开抽屉
   * @returns false 表示宿主未挂载（此刻弹层不会显示），调用方可据此降级
   */
  show(options: PopSheetOptions): boolean {
    if (!updateState) {
      console.warn('[PopSheet] 宿主未挂载，抽屉无法显示')
      return false
    }
    updateState({ ...options, visible: true, closing: false })
    return true
  },
  hide() {
    updateState?.({ closing: true })
  },
}

/** 全局宿主：在 app.tsx 挂载一次 */
export function PopSheetHost() {
  const [state, setState] = useState<SheetState>(defaultState)

  useEffect(() => {
    updateState = (next: Partial<SheetState>) => {
      setState((prev) => ({ ...prev, ...next }))
    }
    return () => {
      updateState = null
    }
  }, [])

  useEffect(() => {
    if (!state.closing) return
    const timer = setTimeout(() => {
      setState((prev) => ({ ...prev, visible: false, closing: false }))
    }, 220)
    return () => clearTimeout(timer)
  }, [state.closing])

  if (!state.visible) return null

  const { title, items, selectedIndex, cancelText = '取消', onSelect, onDisabledPress, onCancel } = state

  const handleClose = (cb?: () => void) => {
    PopSheet.hide()
    // 等退场动画结束再执行回调，避免状态闪动
    setTimeout(() => cb?.(), 220)
  }

  return (
    <View className={`popsheet-mask ${state.closing ? 'popsheet-mask--out' : ''}`}>
      <View className="popsheet-panel" onClick={(e) => e.stopPropagation()}>
        <View className="popsheet-grip" />

        {title ? (
          <View className="popsheet-head">
            <Text className="popsheet-head-title">{title}</Text>
            <Text className="popsheet-head-sub">挑一个最划算的</Text>
          </View>
        ) : null}

        <View className="popsheet-list">
          {items.map((item, index) => {
            const active = selectedIndex === index
            return (
              <View
                key={`${item.title}-${index}`}
                className={`popsheet-item ${active ? 'popsheet-item--active' : ''} ${
                  item.disabled ? 'popsheet-item--disabled' : ''
                }`}
                onClick={() => {
                  if (item.disabled) {
                    onDisabledPress?.(index)
                    return
                  }
                  handleClose(() => onSelect(index))
                }}
              >
                <View className="popsheet-item-main">
                  <Text className="popsheet-item-title">{item.title}</Text>
                  {item.desc ? <Text className="popsheet-item-desc">{item.desc}</Text> : null}
                </View>

                {item.tag ? <Text className="popsheet-item-tag">{item.tag}</Text> : null}

                {active ? <View className="popsheet-item-dot" /> : null}
              </View>
            )
          })}
        </View>

        <Button
          className="popsheet-cancel"
          onClick={() => handleClose(() => onCancel?.())}
        >
          <Text className="popsheet-cancel-text">{cancelText}</Text>
        </Button>
      </View>
    </View>
  )
}

export default PopSheet
