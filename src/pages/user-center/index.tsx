import { View, Text, Image, ScrollView } from '@tarojs/components';
import { SmartImage } from '@/components/smart-image';
import { useState, useCallback, useEffect } from 'react';
import Taro, { useDidShow } from '@tarojs/taro';
import { Network } from '@/network';
import { PopAlert } from '@/components/pop-alert'
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { getNavSafeAreaTop } from '@/lib/utils';
import { isRealLogin } from '@/utils/auth-guard';
import AppTabBar from '@/components/app-tab-bar';
import CustomerServiceModal from '@/components/customer-service-modal';
import { goLoginPage, saveLoginRedirect } from '@/utils/login-redirect';
import {
  ClipboardList, ChevronRight, Pencil,
  Settings, Info, LogOut,
  ShoppingBag, CircleCheck, Ticket, Sparkles, User, Phone, Trophy, Store, UtensilsCrossed, Wallet, Bell, HandCoins, Sprout, Gamepad2,
  Check, FileText, MessagesSquare, ShieldCheck
} from 'lucide-react-taro';
import './index.css';

interface UserProfile {
  id: string;
  user_id: string;
  nick_name: string | null;
  avatar_url: string | null;
  phone: string | null;
  gender: string;
  member_level: string;
  points: number;
}

interface UserStats {
  total_orders: number;
  unpaid_orders: number;
  pending_orders: number;
  used_orders: number;
  refunded_orders: number;
  total_spent: string;
  total_saved: string;
}

interface UserPermissions {
  role_code: number;
  role: string;
  merchant_id: number | null;
  can_access_admin: boolean;
  can_view_all_merchants: boolean;
  can_manage_own_store: boolean;
}

/** 手机号仅做展示层脱敏，不改动接口与存储中的原始数据 */
const maskPhone = (phone?: string | null) => {
  const raw = String(phone || '').replace(/\s+/g, '');
  if (!raw) return '';
  if (raw.length >= 11) return `${raw.slice(0, 3)}****${raw.slice(-4)}`;
  if (raw.length > 4) return `${raw.slice(0, 2)}***${raw.slice(-2)}`;
  return raw;
};

const UserCenterPage = () => {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [stats, setStats] = useState<UserStats | null>(null);
  const [lotteryCount, setLotteryCount] = useState(0);
  const [freeMealCount, setFreeMealCount] = useState(0);
  const [recordsLoaded, setRecordsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);
  const [nickName, setNickName] = useState('');
  const [permissions, setPermissions] = useState<UserPermissions | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showCustomerService, setShowCustomerService] = useState(false);
  const [agreed, setAgreed] = useState(false);

  // 头像地址变化时重置加载失败态，避免旧失败状态影响新头像
  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [avatarUrl]);

  const fetchProfile = useCallback(async (uid: string) => {
    try {
      const res = await Network.request({ url: `/api/users/${uid}` });
      console.log('[UserCenter] profile:', res.data);
      if (res.data?.code === 200 && res.data?.data) {
        setProfile(res.data.data);
        // 同步后端最新昵称/头像到本地，避免展示 storage 中的旧缓存
        if (res.data.data.nick_name) {
          setNickName(res.data.data.nick_name);
          Taro.setStorageSync('nick_name', res.data.data.nick_name);
        }
        if (res.data.data.avatar_url) {
          setAvatarUrl(res.data.data.avatar_url);
          Taro.setStorageSync('avatar_url', res.data.data.avatar_url);
        }
      }
    } catch (e) {
      console.error('获取用户信息失败:', e);
    }
  }, []);

  const fetchStats = useCallback(async (uid: string) => {
    try {
      const res = await Network.request({ url: `/api/users/${uid}/stats` });
      console.log('[UserCenter] stats:', res.data);
      if (res.data?.code === 200 && res.data?.data) {
        setStats(res.data.data);
      }
    } catch (e) {
      console.error('获取用户统计失败:', e);
    }
  }, []);

  const fetchPermissions = useCallback(async (uid: string) => {
    try {
      const res = await Network.request({ url: `/api/users/${uid}/permissions` });
      console.log('[UserCenter] permissions:', res.data);
      if (res.data?.code === 200 && res.data?.data) {
        setPermissions(res.data.data);
      }
      // 拉取未读通知数
      const countRes = await Network.request({ url: `/api/notifications/unread-count?user_id=${uid}` });
      setUnreadCount((countRes.data as any)?.data?.count || 0);
    } catch (e) {
      console.error('获取用户权限失败:', e);
    }
  }, []);

  const fetchLotteryCount = useCallback(async (uid: string) => {
    try {
      const res = await Network.request({ url: `/api/lottery/user/${uid}` });
      console.log('[UserCenter] lottery records:', res.data);
      const records = (res.data as any)?.data;
      if (Array.isArray(records)) {
        const winners = records.filter((r: any) => r.is_winner);
        setLotteryCount(winners.length);
        setFreeMealCount(winners.filter((r: any) => r.prize_type === 'free_meal').length);
        setRecordsLoaded(true);
      }
    } catch (e) {
      console.error('获取抽奖记录失败:', e);
    }
  }, []);

  // 已登录后的数据加载流程
  const bootstrap = useCallback((uid: string) => {
    // 已有数据时静默刷新，避免闪全屏加载态
    if (!profile) setLoading(true);
    const savedNickName = Taro.getStorageSync('nick_name');
    const savedAvatar = Taro.getStorageSync('avatar_url');
    setUserId(uid);
    setNickName(savedNickName || '');
    setAvatarUrl(savedAvatar || '');
    // 登录/注册用户到后端
    Network.request({
      url: '/api/users/login',
      method: 'POST',
      // 不传 nick_name/avatar_url，避免本地旧缓存覆盖数据库最新资料
      data: { user_id: uid }
    }).then((res) => {
      console.log('[UserCenter] login:', res.data);
      if (res.data?.code === 200 && res.data?.data) {
        setProfile(res.data.data);
      }
    }).catch((e) => console.error('用户登录失败:', e));

    Promise.all([fetchProfile(uid), fetchStats(uid), fetchPermissions(uid), fetchLotteryCount(uid)]).finally(() => setLoading(false));
  }, [profile, fetchProfile, fetchStats, fetchPermissions, fetchLotteryCount]);

  // 每次进入页面都校验登录态：未真实登录（含静默游客账号）在本页展示登录引导。
  // 不做 switchTab+navigateTo 级联跳转——真机上连续跳转存在时序失败，用户点「我的」后
  // 会被弹回首页且登录页未弹出，表现为「点击无响应」。
  useDidShow(() => {
    const savedUserId = Taro.getStorageSync('user_id');

    if (!isRealLogin() || !savedUserId) {
      console.log('[UserCenter] 未登录（或为静默游客账号），本页展示登录引导');
      setLoading(false);
      setUserId('');
      return;
    }

    bootstrap(savedUserId);
  });

  const handleLogin = () => {
    if (!agreed) {
      Taro.showToast({ title: '请先勾选并同意协议', icon: 'none' });
      return;
    }
    goLoginPage();
  };

  const goToOrderList = (status?: string) => {
    const url = status ? `/pages/order-list/index?status=${status}` : '/pages/order-list/index';
    Taro.navigateTo({ url });
  };

  const goToLotteryRecords = () => {
    Taro.navigateTo({ url: '/pages/lottery-records/index' });
  };

  const goToProfileEdit = () => {
    Taro.navigateTo({ url: '/pages/profile-edit/index' });
  };

  const roleLabelMap: Record<string, string> = {
    consumer: '普通',
    merchant: '商家',
    admin: '系统'
  };

  const roleLabel = roleLabelMap[permissions?.role || 'consumer'] || roleLabelMap.consumer;
  const maskedPhone = maskPhone(profile?.phone);

  const goToAdmin = () => {
    Taro.navigateTo({ url: '/pages/admin/index' });
  };

  const benefitMenuItems = [
    {
      icon: <Ticket size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '我的优惠券',
      desc: '下单抵扣',
      onClick: () => Taro.navigateTo({ url: '/pages/coupons/index' })
    },
    {
      icon: <Gamepad2 size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '游戏大厅',
      desc: '小游戏与果园',
      onClick: () => Taro.switchTab({ url: '/pages/tuantuan/index' })
    }
  ];

  const communityMenuItems = [
    {
      icon: <FileText size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '我的发布',
      desc: '管理话题、需求与活动',
      onClick: () => Taro.navigateTo({ url: '/pages/community/my-posts/index' })
    },
    {
      icon: <MessagesSquare size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '互动消息',
      desc: '点赞、评论与回复',
      onClick: () => Taro.navigateTo({ url: '/pages/community/notifications/index' })
    }
  ];

  const operationsMenuItems = [
    ...(permissions?.can_access_admin ? [{
      icon: <Store size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '管理后台',
      desc: permissions?.can_view_all_merchants ? '全平台数据管理' : '本店数据管理',
      onClick: goToAdmin
    }] : []),
    ...(permissions?.role === 'admin' ? [{
      icon: <ShieldCheck size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '社区内容审核',
      desc: '复核 AI 转人工的内容',
      onClick: () => Taro.navigateTo({ url: '/pages/community/audit/index' })
    }] : []),
    {
      icon: <HandCoins size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '带货合伙人',
      desc: '绑定门店，分享得奖励',
      onClick: () => {
        Taro.redirectTo({ url: '/pages/store-partner/index' }).catch((error) => {
          console.error('[UserCenter] open store partner failed', error)
          Taro.showToast({ title: '页面打开失败，请重试', icon: 'none' })
        })
      }
    }
  ];

  const accountMenuItems = [
    {
      icon: <Pencil size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '编辑资料',
      desc: '头像、昵称与手机号',
      onClick: goToProfileEdit
    },
    {
      icon: <Phone size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '联系客服',
      desc: '',
      onClick: () => setShowCustomerService(true)
    },
    {
      icon: <Settings size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '设置',
      desc: '功能即将上线',
      onClick: () => Taro.showToast({ title: '设置功能即将上线', icon: 'none' })
    },
    {
      icon: <Info size={18} color="#6B7280" strokeWidth={1.8} />,
      label: '关于我们',
      desc: '版本与协议',
      onClick: () => Taro.showToast({ title: '关于我们即将上线', icon: 'none' })
    }
  ];

  const menuGroups = [
    { title: '我的权益', items: benefitMenuItems },
    { title: '邻里互动', items: communityMenuItems },
    { title: '经营工具', items: operationsMenuItems },
    { title: '账户与支持', items: accountMenuItems }
  ].filter((group) => group.items.length > 0);

  const orderEntries = [
    {
      label: '待支付',
      count: stats?.unpaid_orders ?? '—',
      status: 'created',
      icon: <Wallet size={19} color="#6B7280" strokeWidth={1.8} />
    },
    {
      label: '待使用',
      count: stats?.pending_orders ?? '—',
      status: 'paid',
      icon: <Ticket size={19} color="#FF4757" strokeWidth={1.9} />,
      emphasized: true
    },
    {
      label: '已使用',
      count: stats?.used_orders ?? '—',
      status: 'used',
      icon: <CircleCheck size={19} color="#6B7280" strokeWidth={1.8} />
    },
    {
      label: '已退款',
      count: stats?.refunded_orders ?? '—',
      status: 'refunded',
      icon: <ShoppingBag size={19} color="#6B7280" strokeWidth={1.8} />
    },
    {
      label: '全部订单',
      count: stats?.total_orders ?? '—',
      status: '',
      icon: <ClipboardList size={19} color="#6B7280" strokeWidth={1.8} />
    }
  ];

  if (loading) {
    return (
      <>
        <ScrollView scrollY className="min-h-screen bg-background">
          <View className="bg-primary px-5 pb-7" style={{ paddingTop: getNavSafeAreaTop() }}>
            <View className="flex flex-row items-center justify-center pb-1">
              <Text className="block text-lg font-semibold text-white">个人中心</Text>
            </View>
            <View className="mt-4 flex flex-row items-center">
              <Skeleton className="profile-skeleton-white h-16 w-16 shrink-0 rounded-full" />
              <View className="ml-3 flex min-w-0 flex-1 flex-col items-start">
                <Skeleton className="profile-skeleton-white h-5 w-28 rounded-full" />
                <Skeleton className="profile-skeleton-white mt-2 h-3 w-24 rounded-full" />
                <Skeleton className="profile-skeleton-white mt-2 h-5 w-20 rounded-full" />
              </View>
            </View>
          </View>
          <View className="mx-4 -mt-4 rounded-2xl bg-white px-2 py-4">
            <View className="flex flex-row">
              {[0, 1, 2, 3, 4].map((item) => (
                <View key={item} className="flex flex-1 flex-col items-center">
                  <Skeleton className="h-8 w-8 rounded-full" />
                  <Skeleton className="mt-2 h-4 w-8 rounded-full" />
                  <Skeleton className="mt-2 h-3 w-10 rounded-full" />
                </View>
              ))}
            </View>
          </View>
          <View className="mx-4 mt-3 flex flex-row overflow-hidden rounded-2xl bg-white px-4 py-4">
            <View className="flex flex-1 flex-row items-center">
              <Skeleton className="h-7 w-7 shrink-0 rounded-full" />
              <View className="ml-2 flex-1">
                <Skeleton className="h-3 w-16 rounded-full" />
                <Skeleton className="mt-2 h-4 w-10 rounded-full" />
              </View>
            </View>
            <View className="flex flex-1 flex-row items-center">
              <Skeleton className="h-7 w-7 shrink-0 rounded-full" />
              <View className="ml-2 flex-1">
                <Skeleton className="h-3 w-20 rounded-full" />
                <Skeleton className="mt-2 h-4 w-10 rounded-full" />
              </View>
            </View>
          </View>
          <View className="mx-4 mt-3 overflow-hidden rounded-2xl bg-white px-4 pb-3 pt-2">
            <Skeleton className="h-3 w-16 rounded-full" />
            {[0, 1, 2].map((item) => (
              <View key={item} className="mt-3 flex flex-row items-center">
                <Skeleton className="h-8 w-8 shrink-0 rounded-lg" />
                <View className="ml-3 flex-1">
                  <Skeleton className="h-4 w-24 rounded-full" />
                  <Skeleton className="mt-2 h-3 w-32 rounded-full" />
                </View>
                <Skeleton className="h-4 w-4 rounded-full" />
              </View>
            ))}
          </View>
        </ScrollView>
        <AppTabBar current="/pages/user-center/index" />
      </>
    );
  }

  // 未登录状态：完整登录引导页（审核与游客均可直接体验，不再自动跳转）
  if (!userId) {
    return (
      <View className="min-h-screen bg-gray-50">
        <View className="bg-[#FF4757] px-5 pt-16 pb-10 flex flex-col items-center" style={{ paddingTop: getNavSafeAreaTop() }}>
          <Image
            src="https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/brand-logo_d33944f7.png?sign=2103434968-809efe1d85-0-7a85d416121a09ab75578e38d453a3b5fd270381270c6477aa68b95192386655"
            className="w-20 h-20 rounded-full bg-white"
            mode="aspectFit"
          />
          <Text className="block text-white text-xl font-bold mt-4">登录膨胀团</Text>
          <Text className="block text-white text-sm mt-2" style={{ opacity: 0.8 }}>
            团购下单、组队领券、种树领券，一个账号全搞定
          </Text>
        </View>
        <View className="mx-4 -mt-6 bg-white rounded-2xl p-5 shadow-sm card-anim">
          <Button className="profile-cta w-full rounded-full h-12" onClick={handleLogin}>
            立即登录
          </Button>
          <View
            className="flex flex-row items-center justify-center px-2 py-3"
            onClick={() => setAgreed(!agreed)}
          >
            <View
              className={`h-4 w-4 rounded-full border flex items-center justify-center shrink-0 mr-2 ${
                agreed ? 'bg-[#FF4757] border-[#FF4757]' : 'bg-white border-gray-300'
              }`}
            >
              {agreed && <Check size={10} color="#fff" strokeWidth={3} />}
            </View>
            <Text className="flex-1 text-xs text-gray-500 leading-5">
              我已阅读并同意
              <Text
                className="text-[#FF4757]"
                onClick={(e) => {
                  e.stopPropagation();
                  Taro.navigateTo({ url: '/pages/agreement/index' });
                }}
              >
                《用户服务协议》
              </Text>
              、
              <Text
                className="text-[#FF4757]"
                onClick={(e) => {
                  e.stopPropagation();
                  Taro.navigateTo({ url: '/pages/privacy/index' });
                }}
              >
                《隐私政策》
              </Text>
            </Text>
          </View>
        </View>
        <View className="mx-4 mt-4 bg-white rounded-2xl p-4 card-anim" style={{ animationDelay: '60ms' }}>
          <Text className="block text-sm font-semibold text-gray-700 mb-3">登录后可以</Text>
          <View className="flex flex-col">
            {[
              { icon: <ShoppingBag size={18} color="#FF4757" />, text: '查看订单与团购券，到店扫码核销' },
              { icon: <Ticket size={18} color="#F97316" />, text: '参与免单福利活动，下单即领' },
              { icon: <Sprout size={18} color="#22C55E" />, text: '每日浇水种树，收获兑换优惠券' },
            ].map((it) => (
              <View key={it.text} className="flex items-center py-2">
                <View className="w-8 h-8 rounded-full bg-gray-50 flex items-center justify-center mr-3">{it.icon}</View>
                <Text className="block text-sm text-gray-600 flex-1">{it.text}</Text>
              </View>
            ))}
          </View>
        </View>
      </View>
    );
  }

  return (
    <>
    <ScrollView scrollY className="min-h-screen bg-background">
      <View className="bg-primary">
        {/* 自定义导航栏（动态避让状态栏与胶囊按钮） */}
        <View className="flex flex-row items-center px-4 pb-2" style={{ paddingTop: getNavSafeAreaTop() }}>
          <View className="w-9 shrink-0" />
          <Text className="block flex-1 text-center text-lg font-semibold text-white">个人中心</Text>
          <View
            className="profile-icon-press relative flex h-9 w-9 shrink-0 items-center justify-center"
            hoverClass="profile-icon-press-active"
            hoverStartTime={10}
            hoverStayTime={80}
            onClick={() => Taro.navigateTo({ url: '/pages/notification-center/index' })}
          >
            <Bell size={21} color="#FFFFFF" strokeWidth={1.9} />
            {unreadCount > 0 ? (
              <View className="absolute -right-1 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1">
                <Text className="block text-xs font-bold leading-none text-primary">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* 顶部用户区域：昵称优先，联系方式与积分降级为辅助信息 */}
        <View className="flex flex-row items-center px-5 pb-6 pt-1">
          <View
            className="profile-avatar-press shrink-0"
            hoverClass="profile-avatar-press-active"
            hoverStartTime={10}
            hoverStayTime={80}
            onClick={avatarUrl ? goToProfileEdit : handleLogin}
          >
            {avatarUrl && !avatarLoadFailed ? (
              <SmartImage
                src={avatarUrl}
                className="profile-avatar-ring w-16 h-16 rounded-full"
                imgClass="w-full h-full"
                mode="aspectFill"
                onError={() => setAvatarLoadFailed(true)}
              />
            ) : (
              <View className="profile-avatar-ring profile-white-glass flex h-16 w-16 items-center justify-center rounded-full">
                <User size={30} color="#FFFFFF" />
              </View>
            )}
          </View>

          <View className="ml-3 flex min-w-0 flex-1 flex-col items-start">
            <View className="flex w-full min-w-0 flex-row items-center">
              <Text className="block min-w-0 truncate text-lg font-semibold text-white">
                {nickName || '未设置昵称'}
              </Text>
              <Badge className="profile-role-badge ml-2 shrink-0 px-2 text-xs font-normal">
                {roleLabel}
              </Badge>
            </View>
            <Text className="profile-secondary-text mt-1 block text-xs">
              {maskedPhone || '未绑定手机号'}
            </Text>
            <View
              className="profile-icon-press profile-white-glass mt-2 flex flex-row items-center rounded-full px-3 py-1"
              hoverClass="profile-icon-press-active"
              hoverStartTime={10}
              hoverStayTime={80}
              onClick={() => Taro.navigateTo({ url: '/pages/orchard-points/index' })}
            >
              <Sparkles size={12} color="#FFFFFF" />
              <Text className="ml-1 block text-xs leading-none text-white">{profile?.points || 0} 积分</Text>
              <ChevronRight size={12} color="rgba(255,255,255,0.75)" />
            </View>
          </View>
        </View>
      </View>

      {/* 订单入口：五列保持原口径，仅突出待使用 */}
      <View className="mx-4 -mt-4 overflow-hidden rounded-2xl border border-[#F1F2F4] bg-white shadow-sm">
        {!stats ? (
          <View className="border-b border-[#F1F2F4] px-4 py-2">
            <Text className="block text-xs text-muted-foreground">订单数据暂未加载，可稍后返回重试</Text>
          </View>
        ) : null}
        <View className="flex flex-row">
          {orderEntries.map((entry) => (
            <View
              key={entry.label}
              className={`profile-press profile-order-press flex flex-1 flex-col items-center px-1 pb-3 pt-3 ${
                entry.emphasized ? 'profile-tile-emphasis' : ''
              }`}
              hoverClass="profile-press-active"
              hoverStartTime={10}
              hoverStayTime={80}
              onClick={() => goToOrderList(entry.status || undefined)}
            >
              <View className={`flex h-8 w-8 items-center justify-center rounded-full ${entry.emphasized ? 'profile-icon-emphasis' : ''}`}>
                {entry.icon}
              </View>
              <Text className="mt-1 block whitespace-nowrap text-lg font-semibold leading-none text-foreground">
                {entry.count}
              </Text>
              <View className="mt-1 flex flex-row items-center justify-center">
                {entry.emphasized ? (
                  <View className="mr-1 h-1 w-1 rounded-full bg-primary" />
                ) : null}
                <Text
                  className={`block whitespace-nowrap text-xs leading-none ${
                    entry.emphasized ? 'font-semibold text-primary' : 'text-muted-foreground'
                  }`}
                >
                  {entry.label}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </View>

      {/* 权益摘要：紧凑双列，零数据不使用强调色 */}
      <View className="mx-4 mt-3 overflow-hidden rounded-2xl border border-[#F1F2F4] bg-white">
        <View className="flex flex-row">
          <View
            className="profile-press flex flex-1 flex-row items-center px-4 py-2"
            hoverClass="profile-press-active"
            hoverStartTime={10}
            hoverStayTime={80}
            onClick={goToLotteryRecords}
          >
            <View className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted">
              <Trophy size={15} color="#6B7280" strokeWidth={1.8} />
            </View>
            <View className="ml-2 min-w-0">
              <Text className="block text-xs text-muted-foreground">领券记录</Text>
              <Text className="mt-1 block text-lg font-semibold leading-tight text-foreground">
                {recordsLoaded ? lotteryCount : '—'}<Text className="text-xs font-normal text-muted-foreground"> 次</Text>
              </Text>
            </View>
          </View>
          <View className="my-3 w-px bg-[#F1F2F4]" />
          <View
            className="profile-press flex flex-1 flex-row items-center px-4 py-2"
            hoverClass="profile-press-active"
            hoverStartTime={10}
            hoverStayTime={80}
            onClick={goToLotteryRecords}
          >
            <View className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted">
              <UtensilsCrossed size={15} color="#6B7280" strokeWidth={1.8} />
            </View>
            <View className="ml-2 min-w-0">
              <Text className="block text-xs text-muted-foreground">累计免单福利</Text>
              <Text className="mt-1 block text-lg font-semibold leading-tight text-foreground">
                {recordsLoaded ? freeMealCount : '—'}<Text className="text-xs font-normal text-muted-foreground"> 次</Text>
              </Text>
            </View>
          </View>
        </View>
      </View>

      {/* 功能菜单：按场景分组，空分组不渲染 */}
      {menuGroups.map((group) => (
        <View
          key={group.title}
          className="mx-4 mt-3 overflow-hidden rounded-2xl border border-[#F1F2F4] bg-white"
        >
          <View className="px-4 pb-1 pt-2">
            <Text className="block text-xs font-medium text-muted-foreground">{group.title}</Text>
          </View>
          {group.items.map((item, index) => (
            <View key={item.label}>
              <View
                className="profile-press profile-row-press flex items-center px-4 py-2"
                hoverClass="profile-press-active"
                hoverStartTime={10}
                hoverStayTime={80}
                onClick={item.onClick}
              >
                <View className="mr-3 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                  {item.icon}
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="block text-sm font-medium text-foreground">{item.label}</Text>
                  {!!item.desc && (
                    <Text className="mt-1 block text-xs text-muted-foreground">{item.desc}</Text>
                  )}
                </View>
                <ChevronRight size={16} color="#C4C8CE" />
              </View>
              {index < group.items.length - 1 && <View className="mx-4 h-px bg-[#F1F2F4]" />}
            </View>
          ))}
        </View>
      ))}

      {/* 底部退出 */}
      <View className="mx-4 mt-3">
        <View
          className="profile-press profile-row-press flex items-center justify-center overflow-hidden rounded-2xl border border-[#F1F2F4] bg-white py-3"
          hoverClass="profile-danger-press-active"
          hoverStartTime={10}
          hoverStayTime={80}
          onClick={() => {
            PopAlert.confirm({
              title: '要退出登录吗？',
              content: '退出后就得重新登录才能下单领券啦',
              confirmText: '退出',
              cancelText: '再想想',
              onConfirm: () => {
                Taro.removeStorageSync('user_id');
                Taro.removeStorageSync('auth_token');
                Taro.removeStorageSync('nick_name');
                Taro.removeStorageSync('avatar_url');
                Taro.removeStorageSync('is_logged_in');
                Taro.removeStorageSync('user_role');
                Taro.removeStorageSync('role_code');
                Taro.removeStorageSync('merchant_id');
                // 记录登录后回跳目标：重新登录后仍回到「我的」
                saveLoginRedirect('/pages/user-center/index');
                // 直接跳转登录页，关闭所有页面避免停留在中间页
                Taro.reLaunch({ url: '/pages/login/index' });
              }
            });
          }}
        >
          <LogOut size={17} color="#FF4757" strokeWidth={1.8} />
          <Text className="ml-2 block text-sm font-medium text-primary">退出登录</Text>
        </View>
      </View>

      {/* 底部标语与安全区占位，避免被悬浮导航遮挡 */}
      <View className="flex flex-col items-center justify-center pb-28 pt-5">
        <Text className="block text-xs text-muted-foreground" style={{ letterSpacing: '1px' }}>
          给生活来点小惊喜
        </Text>
        <Text className="mt-1 block text-xs text-muted-foreground">膨胀团 v1.0.0</Text>
      </View>
    </ScrollView>

    {/* 客服弹窗 */}
    <CustomerServiceModal visible={showCustomerService} onClose={() => setShowCustomerService(false)} />

    {/* 悬浮胶囊导航栏 */}
    <AppTabBar current="/pages/user-center/index" />
    </>
  );
};

export default UserCenterPage;
