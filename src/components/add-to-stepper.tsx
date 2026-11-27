import { useEffect, useState } from 'react'
import { View, Text } from '@tarojs/components'
import { Minus, Plus } from 'lucide-react-taro'
import './add-to-stepper.css'

interface AddToStepperProps {
  value: number
  onChange: (next: number) => void
  min?: number
  max?: number
  expanded?: boolean
  initialValue?: number
  accentColor?: string
  className?: string
  ariaLabel?: string
}

/** Compact add button that expands into an animated quantity stepper. */
export function AddToStepper({
  value,
  onChange,
  min = 0,
  max = Number.POSITIVE_INFINITY,
  expanded,
  initialValue = 1,
  accentColor = '#FF4757',
  className = '',
  ariaLabel = '调整数量',
}: AddToStepperProps) {
  const [isExpanded, setIsExpanded] = useState(expanded ?? value > min)
  const active = expanded ?? isExpanded
  const isCollapsed = value <= min && expanded === undefined
  const showStepper = active && !isCollapsed

  useEffect(() => {
    if (expanded === undefined) setIsExpanded(value > min)
  }, [expanded, value, min])

  const add = () => {
    if (!active) setIsExpanded(true)
    if (value < max) onChange(Math.min(max, value + (active ? 1 : initialValue)))
  }
  const remove = () => {
    if (value <= min) return
    const next = Math.max(min, value - 1)
    onChange(next)
    if (expanded === undefined && next <= min) setIsExpanded(false)
  }

  return (
    <View
      className={`ats-root ${showStepper ? 'ats-expanded' : ''} ${className}`}
      style={{ backgroundColor: accentColor }}
      onClick={(event) => event.stopPropagation()}
      aria-label={ariaLabel}
    >
      <View className="ats-control ats-minus" onClick={remove}>
        <Minus size={17} color="#ffffff" strokeWidth={2.5} />
      </View>
      <View className="ats-count-window">
        <View key={value} className="ats-count-value">{value}</View>
      </View>
      <View className="ats-control ats-plus" onClick={add}>
        <Plus size={17} color="#ffffff" strokeWidth={2.5} />
      </View>
      {!showStepper && (
        <View className="ats-add-hit" onClick={add}>
          <Text className="ats-add-mark">+</Text>
        </View>
      )}
    </View>
  )
}
