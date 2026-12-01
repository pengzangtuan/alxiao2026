import { useEffect, useState } from 'react'
import { Image, View } from '@tarojs/components'
import type { CSSProperties } from 'react'
import { buildQiniuProxyUrl } from '@/lib/qiniu'

interface SmartImageProps {
  /** 图片地址（七牛 CDN URL 或其他 http(s) URL） */
  src: string
  /** 容器样式类（同时作用于外层 View 与内部 Image） */
  className?: string
  /** 内部 Image 单独样式类（不传则跟随 className，用于 widthFix 等高度自适应场景） */
  imgClass?: string
  /** 容器内联样式（用于百分比宽度等布局诉求） */
  style?: CSSProperties
  /** 裁剪显示模式 */
  mode?: 'aspectFill' | 'aspectFit' | 'widthFix' | 'scaleToFill'
  /** 点击预览大图（可选） */
  onPreview?: (src: string) => void
  /** 直连与代理均失败后的回调（可选） */
  onError?: (src: string) => void
  /** 加载/错误态占位背景类名 */
  placeholderClass?: string
}

/**
 * 智能图片组件：直连 CDN 失败（域名解析不稳定/网络不可达）时自动切换后端代理 URL
 * 适用场景：七牛自定义 CDN 域名在部分客户端网络下无法直连，但服务端可正常拉取
 */
export function SmartImage({
  src,
  className = '',
  imgClass,
  style,
  mode = 'aspectFill',
  onPreview,
  onError,
  placeholderClass = 'bg-gray-100',
}: SmartImageProps) {
  const [currentSrc, setCurrentSrc] = useState(src)
  // 已尝试过的地址集合，避免循环重试
  const [tried, setTried] = useState<string[]>([])

  useEffect(() => {
    setCurrentSrc(src)
    setTried([])
  }, [src])

  const proxyUrl = buildQiniuProxyUrl(src)
  // 小程序端 <Image> 需要绝对地址；H5 端相对路径走 vite proxy 即可
  const proxySrc = proxyUrl
    ? (typeof PROJECT_DOMAIN !== 'undefined' && PROJECT_DOMAIN ? `${PROJECT_DOMAIN}${proxyUrl}` : proxyUrl)
    : null

  const handleError = () => {
    console.log('[SmartImage] 图片直连失败，尝试兜底:', currentSrc)
    if (proxySrc && !tried.includes(proxySrc)) {
      setTried((prev) => [...prev, proxySrc])
      setCurrentSrc(proxySrc)
      return
    }
    // 代理也失败或非七牛图：保持原地址，并通知调用方展示兜底内容
    console.warn('[SmartImage] 代理通道也不可用或非七牛图片:', src)
    onError?.(src)
  }

  return (
    <View
      className={`relative overflow-hidden ${placeholderClass} ${className}`}
      style={style}
      onClick={onPreview ? () => onPreview(src) : undefined}
    >
      <Image
        src={currentSrc}
        className={imgClass ?? `w-full h-full ${className}`}
        mode={mode}
        onError={handleError}
      />
    </View>
  )
}
