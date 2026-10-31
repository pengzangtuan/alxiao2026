import { PropsWithChildren } from 'react';
import Taro, { useDidShow, useLaunch } from '@tarojs/taro';
import { LucideTaroProvider } from 'lucide-react-taro';
import '@/app.css';
import { Preset } from './presets';

/** 小程序冷启动/分享进入时暂存助力参数，供消消乐大厅读取 */
const PENDING_SHARE_KEY = 'match_game_pending_share';

interface LaunchQuery {
  token?: string;
  sharer_id?: string;
}

/**
 * 微信分享卡片冷启动时，页面 useLoad 拿到的 query 在分包首次加载场景下可能丢失，
 * 这里在小程序 onLaunch / onShow 阶段就把参数落到 storage，页面侧再做兜底读取。
 */
function cacheLaunchShareParams(query?: Record<string, unknown>): void {
  if (!query) return;
  const token = String(query.token || '');
  const sharerId = String(query.sharer_id || '');
  if (!token && !sharerId) return;
  try {
    Taro.setStorageSync(PENDING_SHARE_KEY, JSON.stringify({ token, sharerId }));
    console.log('[App] 已缓存启动分享参数:', { token, sharerId });
  } catch (error) {
    console.error('[App] 缓存启动分享参数失败:', error);
  }
}

const App = ({ children }: PropsWithChildren) => {
  useLaunch((options) => {
    console.log('[App] onLaunch query:', options?.query);
    cacheLaunchShareParams(options?.query as Record<string, unknown> | undefined);
  });

  useDidShow(() => {
    try {
      const enter = (Taro as unknown as { getEnterOptionsSync?: () => { query?: Record<string, unknown> } })
        .getEnterOptionsSync?.();
      console.log('[App] onShow enter options query:', enter?.query);
      cacheLaunchShareParams(enter?.query as Record<string, unknown> | undefined);
    } catch (error) {
      console.warn('[App] 读取进入参数失败:', error);
    }
  });

  return (
    <LucideTaroProvider defaultColor="#000" defaultSize={24}>
      <Preset>{children}</Preset>
    </LucideTaroProvider>
  );
};

export default App;

export type { LaunchQuery };
