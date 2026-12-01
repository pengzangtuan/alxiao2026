import { View, Text, ScrollView, Swiper, SwiperItem } from '@tarojs/components';
import { useState, useEffect, useMemo, useRef } from 'react';
import Taro, { useShareAppMessage, useShareTimeline, useDidShow, useLoad } from '@tarojs/taro';
import { Network } from '@/network';
import { formatPrice, getNavSafeAreaTop } from '@/lib/utils';
import { buildBrandShare, trackShare } from '@/lib/share';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { SmartImage } from '@/components/smart-image';
import AppTabBar from '@/components/app-tab-bar';
import { TuantuanLoader, TuantuanEmpty } from '@/components/tuantuan-loader';
import {
  ChevronRight, Clock, Trophy, Store, Ticket
} from 'lucide-react-taro';
import LotteryAnimation from './components/lottery-animation';
import './index.css';

interface Prize {
  id: string;
  name: string;
  description: string | null;
  probability: string;
  image_url: string | null;
  stock: number;
  is_active: boolean;
}

interface RankShop {
  id: number;
  name: string;
  logo: string | null;
  address: string | null;
  freeMealWins: number;
}

interface Package {
  id: string;
  name: string;
  description: string | null;
  price: string;
  original_price: string | null;
  badge: string | null;
  features: string | null;
  is_active: boolean;
  sale_start_date: string | null;
  sale_end_date: string | null;
  auto_renew: boolean;
  cover_image: string | null;
  sales_count: number;
  prize_pool_percent?: number;
  category: string | null;
}

interface LotteryResult {
  is_winner: boolean;
  prize: Prize | null;
  record: {
    id: string;
    prize_name: string | null;
    is_winner: boolean;
    prize_type?: string;
    coupon_amount?: string;
    coupon_min_spend?: string;
    discount_rate?: number;
    discount_cap?: number;
    discount_capped?: boolean;
    product_name?: string;
    product_value?: string;
    redemption_code?: string;
    refund_amount?: string;
  };
}

interface WinnerRecord {
  id: string;
  prize_name: string;
  user_id: string;
  nick_name: string;
  avatar_url: string | null;
  created_at: string;
}


const DEFAULT_COVER = 'https://coze-coding-project.tos.coze.site/coze_storage_7666397081875218472/lottery/popup_mascot_box_v3_7348436c_cd186a3a.png?sign=2102468949-167c99c778-0-ee299d9fb5b1b984bc8995b3ca408bb0555e8af4bc2e341103b3fcf05a721952';

// 登录态读取（兼容历史存储的字符串 '1' / 'true'）
const readLoggedIn = (): boolean => {
  const v = Taro.getStorageSync('is_logged_in');
  return v === true || v === '1' || v === 'true';
};

// SWR 本地缓存：二次打开秒出首屏（缓存先渲染，网络数据回来后静默替换）
const HOME_CACHE_KEY = 'home_swr_v1';

interface HomeCache {
  rankShops?: RankShop[];
  packages?: Package[];
  winners?: WinnerRecord[];
}

const readHomeCache = (): HomeCache => {
  try {
    const v = Taro.getStorageSync(HOME_CACHE_KEY);
    if (!v || typeof v !== 'object') return {};
    return {
      rankShops: Array.isArray(v.rankShops) ? v.rankShops : [],
      packages: Array.isArray(v.packages) ? v.packages : [],
      winners: Array.isArray(v.winners) ? v.winners : [],
    };
  } catch (err) {
    console.log('[首页] 读取本地缓存失败:', err);
    return {};
  }
};

const persistHomeCache = (patch: HomeCache) => {
  try {
    const prev = readHomeCache();
    Taro.setStorageSync(HOME_CACHE_KEY, { ...prev, ...patch });
  } catch (err) {
    console.log('[首页] 写入本地缓存失败:', err);
  }
};

const IndexPage = () => {
  // SWR 本地缓存：二次打开秒出首屏（缓存先渲染，网络回来后静默替换）
  const initialCache = useMemo(readHomeCache, []);
  const [rankShops, setRankShops] = useState<RankShop[]>(Array.isArray(initialCache.rankShops) ? initialCache.rankShops : []);
  const [packages, setPackages] = useState<Package[]>(Array.isArray(initialCache.packages) ? initialCache.packages : []);
  const [winners, setWinners] = useState<WinnerRecord[]>(Array.isArray(initialCache.winners) ? initialCache.winners : []);
  // 套餐加载态：无缓存时为 true（显示团团加载动画），网络返回后置 false
  const [pkgLoading, setPkgLoading] = useState(!initialCache.packages);
  const [lotteryResult, setLotteryResult] = useState<LotteryResult | null>(null);
  const [showLottery, setShowLottery] = useState(false);
  const [activeIndustry, setActiveIndustry] = useState('全部');

  // 中奖名单按 5 条一屏分组，滚动时整屏翻页
  const winnerGroups: WinnerRecord[][] = [];
  for (let i = 0; i < winners.length; i += 5) {
    winnerGroups.push(winners.slice(i, i + 5));
  }

  // 从后端拉取最新用户信息，保证昵称/头像/登录态实时同步
  const refreshUserInfo = async (uid: string) => {
    try {
      const res = await Network.request({ url: `/api/users/${uid}` });
      console.log('[Index] refreshUserInfo response:', JSON.stringify(res.data));
      const user = (res.data as { code?: number; data?: { nick_name?: string; avatar_url?: string } })?.data;
      if (user) {
        if (user.nick_name) {
          Taro.setStorageSync('nick_name', user.nick_name);
        }
        if (user.avatar_url) {
          Taro.setStorageSync('avatar_url', user.avatar_url);
        }
      }
    } catch (err) {
      console.error('[Index] 刷新用户信息失败:', err);
    }
  };

  // 读取缓存用户ID（首屏数据请求不依赖用户身份，此处仅为刷新昵称/头像）
  useEffect(() => {
    const savedUserId = Taro.getStorageSync('user_id');
    const loggedIn = readLoggedIn();
    if (savedUserId) {
      if (loggedIn) refreshUserInfo(savedUserId);
    } else {
      const newId = `user_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      Taro.setStorageSync('user_id', newId);
    }
  }, []);

  // 分销裂变：识别分享链接/太阳码中的 inviter 参数，绑定上下级关系；解析海报太阳码短码并中转跳转
  useLoad((options) => {
    // 太阳码进入时参数在 scene（如 inviter=xxx 或 10 位短码），分享卡片进入时在 query.inviter
    let inviterId = typeof options?.inviter === 'string' ? options.inviter : '';
    const sceneRaw = typeof options?.scene === 'string' ? decodeURIComponent(options.scene) : '';
    if (!inviterId && sceneRaw) {
      const m = sceneRaw.match(/inviter=([^&]+)/);
      if (m) inviterId = m[1];
    }

    const doBind = (inviter: string) => {
      if (!inviter) return;
      // 等 user_id 初始化完成后再绑定（首次进入时 user_id 是异步生成的）
      setTimeout(() => {
        const myId = Taro.getStorageSync('user_id');
        if (!myId || myId === inviter) return;
        Network.request({
          url: '/api/distribution/bind',
          method: 'POST',
          data: { user_id: myId, inviter_id: inviter }
        }).then((res) => {
          console.log('[分销绑定]', JSON.stringify(res.data));
        }).catch((err) => {
          console.log('[分销绑定] 失败（可忽略）:', err);
        });
      }, 800);
    };

    // 短码太阳码：scene 为 10 位短码（不含 = 且不是 inviter= 开头），需解析成真实目标页
    const isShortCode = /^[a-zA-Z0-9]{8,16}$/.test(sceneRaw) && !sceneRaw.includes('=');
    if (isShortCode) {
      Network.request({ url: `/api/share/resolve/${sceneRaw}` })
        .then((res) => {
          const payload = (res.data as any)?.data;
          console.log('[太阳码短码解析]', sceneRaw, JSON.stringify(payload));
          if (!payload?.page) return;
          const params = payload.params || {};
          if (params.inviter) doBind(String(params.inviter));
          const qs = Object.keys(params)
            .filter((k) => k !== 'inviter')
            .map((k) => `${k}=${encodeURIComponent(String(params[k]))}`)
            .join('&');
          const target = `/${payload.page}${qs ? `?${qs}` : ''}`;
          // 目标页为 Tab 页用 switchTab，否则 reLaunch（海报太阳码冷启动需 reLaunch）
          setTimeout(() => {
            Taro.reLaunch({ url: target }).catch(() => {
              Taro.navigateTo({ url: target }).catch((e) => console.log('[太阳码跳转] 失败:', e));
            });
          }, 300);
        })
        .catch((err) => console.log('[太阳码短码解析] 失败:', err));
      return;
    }

    if (inviterId) doBind(inviterId);
  });

  // 首屏数据：三个接口与用户身份无关，挂载即并行发起
  // （原实现等 userId state 就绪才发请求，数据晚一轮渲染，且 rankShops 被重复请求）
  const lastFetchAtRef = useRef(0);
  useEffect(() => {
    lastFetchAtRef.current = Date.now();
    fetchRankShops();
    fetchPackages();
    fetchWinners();
  }, []);

  // 页面每次显示时刷新数据（下单后返回自动更新销量）
  useDidShow(() => {
    // 冷启动时 mount 已并行拉取（didShow 首次触发紧跟其后），5s 内去重避免整套接口重复请求
    if (Date.now() - lastFetchAtRef.current < 5000) return;
    lastFetchAtRef.current = Date.now();
    // 已登录时主动从后端刷新头像/昵称缓存，供个人中心等页面使用
    const loggedIn = readLoggedIn();
    const savedUserId = Taro.getStorageSync('user_id');
    if (loggedIn && savedUserId) refreshUserInfo(savedUserId);
    fetchRankShops();
    fetchPackages();
    fetchWinners();
  });

  const fetchRankShops = async () => {
    try {
      const res = await Network.request({ url: '/api/merchants/free-meal-rank' });
      console.log('[首页] 免单福利榜:', res.data);
      const raw = (res.data as any)?.data;
      const data = Array.isArray(raw) ? raw : [];
      setRankShops(data);
      persistHomeCache({ rankShops: data });
    } catch (err) {
      console.error('获取免单福利榜失败:', err);
    }
  };

  const fetchPackages = async () => {
    try {
      const res = await Network.request({ url: '/api/packages/active' });
      const raw = (res.data as any)?.data ?? (res.data as Package[]);
      const data = Array.isArray(raw) ? raw : [];
      setPackages(data);
      persistHomeCache({ packages: data });
    } catch (err) {
      console.error('获取套餐失败:', err);
    } finally {
      setPkgLoading(false);
    }
  };

  const fetchWinners = async () => {
    try {
      const res = await Network.request({ url: '/api/lottery/winners' });
      const raw = (res.data as any)?.data ?? (res.data as WinnerRecord[]);
      const data = Array.isArray(raw) ? raw : [];
      setWinners(data);
      persistHomeCache({ winners: data });
    } catch (err) {
      console.error('获取中奖名单失败:', err);
    }
  };

  // 设置分享（转发给朋友）：品牌文案 + 主推团购钩子，封面用主推头图/品牌底图
  useShareAppMessage(() => {
    const inviterId = Taro.getStorageSync('user_id') || '';
    const featured = packages[0] || null;
    const share = buildBrandShare(featured, 'share');
    trackShare('brand', inviterId || undefined, { page: 'pages/index/index', template: share.title });
    return {
      title: share.title,
      path: inviterId ? `/pages/index/index?inviter=${inviterId}` : '/pages/index/index',
      imageUrl: share.imageUrl,
    };
  });

  // 分享到朋友圈：封面 1:1 底图
  useShareTimeline(() => {
    const inviterId = Taro.getStorageSync('user_id') || '';
    const featured = packages[0] || null;
    const share = buildBrandShare(featured, 'square');
    return {
      title: share.title,
      query: inviterId ? `inviter=${inviterId}` : '',
      imageUrl: share.imageUrl,
    };
  });

  const parseFeatures = (features: string | null): string[] => {
    if (!features) return [];
    try {
      return JSON.parse(features);
    } catch {
      return features.split('\n').filter(Boolean);
    }
  };

  // ===== 行业分类导航：按套餐大类聚合（category 形如"餐饮美食 · 火锅烧烤"） =====
  const industries: string[] = [];
  packages.forEach(p => {
    const major = p.category?.split('·')[0]?.trim();
    if (major && !industries.includes(major)) industries.push(major);
  });

  const industryTabs = ['全部', ...industries];

  const filteredPackages = activeIndustry === '全部'
    ? packages
    : packages.filter(p => p.category?.startsWith(activeIndustry));


  return (
  <>
    <View className="home-page min-h-screen">
      {/* ===== 状态栏固定背景（与页面底色融合；不随页面滚动） ===== */}
      <View
        style={{ position: 'fixed', top: 0, left: 0, right: 0, height: getNavSafeAreaTop(), zIndex: 100, backgroundColor: '#F8F5F1' }}
      />
      <ScrollView className="flex-1" scrollY>
        {/* ===== 顶部品牌区 ===== */}
        <View className="px-4" style={{ paddingTop: getNavSafeAreaTop() }}>
          <View className="pb-6 pt-2">
            <View className="flex flex-row items-center gap-2">
              <View className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary">
                <Text className="block text-sm font-semibold text-white">团</Text>
              </View>
              <Text className="block text-2xl font-semibold text-primary">膨胀团</Text>
            </View>
            <Text className="mt-1 block text-xs text-[#5F574D]">低价套餐，每单可抽免单</Text>
          </View>
        </View>

        {/* ===== 免单福利榜 ===== */}
        {rankShops.length > 0 && (
          <View className="px-4">
            <View className="home-card rounded-xl shadow-sm overflow-hidden">
              <View className="flex flex-row items-center justify-between border-b border-[#F0E9E1] px-4 py-3">
                <View className="flex flex-row items-center gap-2">
                  <Trophy size={17} color="#C62F43" strokeWidth={1.7} />
                  <Text className="block text-base font-medium text-[#201C18]">免单福利榜</Text>
                </View>
                <Text className="block text-xs text-[#83796D] tabular-nums">TOP {Math.min(rankShops.length, 5)}</Text>
              </View>
              {rankShops.slice(0, 5).map((shop, index) => {
                const rowCount = Math.min(rankShops.length, 5);
                return (
                  <View
                    key={shop.id}
                    className={`home-press flex h-14 flex-row items-center px-4 ${index === 0 ? 'bg-[#FFF7F3]' : ''} ${index < rowCount - 1 ? 'border-b border-[#F3EDE7]' : ''}`}
                    hoverClass="home-press-active"
                    hoverStayTime={80}
                    onClick={() => Taro.navigateTo({ url: `/pages/merchant/index?id=${shop.id}` })}
                  >
                    <Text className={`block w-6 shrink-0 text-center text-sm tabular-nums ${index === 0 ? 'font-semibold text-[#C62F43]' : 'text-[#83796D]'}`}>{index + 1}</Text>
                    <View className="ml-2 h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-[#F5F0EA]">
                      {shop.logo ? (
                        <SmartImage
                          src={shop.logo}
                          className="h-full w-full"
                          mode="aspectFill"
                        />
                      ) : (
                        <View className="flex h-full w-full items-center justify-center">
                          <Store size={17} color="#83796D" strokeWidth={1.6} />
                        </View>
                      )}
                    </View>
                    <View className="ml-3 min-w-0 flex-1">
                      <View className="flex flex-row items-center gap-2">
                        <Text className="block truncate text-sm font-medium text-[#201C18]">{shop.name}</Text>
                        {index === 0 && <Text className="shrink-0 text-xs text-[#C62F43]">人气</Text>}
                      </View>
                      <Text className="mt-1 block text-xs text-[#83796D] tabular-nums">{shop.freeMealWins} 份免单</Text>
                    </View>
                    <ChevronRight size={16} color="#B3A89D" strokeWidth={1.5} />
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* ===== 行业分类 ===== */}
        <View className="mt-6 px-4">
          <View className="flex flex-row items-end justify-between px-1">
            <Text className="block text-lg font-medium text-[#201C18]">按行业找店</Text>
            {industries.length > 0 && (
              <Text className="block text-xs text-[#83796D] tabular-nums">{industries.length} 个分类</Text>
            )}
          </View>
          <ScrollView scrollX className="mt-3 whitespace-nowrap" showScrollbar={false}>
            <View className="flex flex-row gap-2">
              {industryTabs.map((name) => {
                const active = activeIndustry === name;
                return (
                  <View
                    key={name}
                    className={`home-press flex h-8 shrink-0 flex-row items-center justify-center rounded-lg border px-3 ${active ? 'border-[#201C18] bg-[#201C18]' : 'border-[#E7DED5] bg-white'}`}
                    hoverClass="home-press-active"
                    hoverStayTime={80}
                    onClick={() => setActiveIndustry(name)}
                  >
                    <Text className={`block text-xs font-medium ${active ? 'text-white' : 'text-[#5F574D]'}`}>{name}</Text>
                  </View>
                );
              })}
            </View>
          </ScrollView>
        </View>

        {/* ===== 套餐列表 ===== */}
        <View className="mt-6 px-4">
          {filteredPackages.length === 0 ? (
            <View className="home-card rounded-xl shadow-sm">
              {pkgLoading ? (
                <TuantuanLoader size={104} />
              ) : (
                <TuantuanEmpty
                  title="团团翻遍了口袋"
                  desc={activeIndustry === '全部' ? '暂时没有活动套餐，晚点再来看看吧~' : '这个分类暂时没有活动，换个分类逛逛吧~'}
                  size={104}
                />
              )}
            </View>
          ) : (
            filteredPackages.map((pkg) => {
              const features = parseFeatures(pkg.features);
              const today = new Date();
              today.setHours(0, 0, 0, 0);
              const startDate = pkg.sale_start_date ? new Date(pkg.sale_start_date) : null;
              const isPresale = startDate && startDate > today;
              // 奖池已抢比例（后端按门店奖品「已发放 ÷（剩余库存 + 已发放）」计算）
              const poolPercent = Math.min(100, Math.max(0, Math.round(pkg.prize_pool_percent || 0)));
              const orig = Number(pkg.original_price);
              const cur = Number(pkg.price);
              const discountRate = orig > cur && orig > 0 ? (orig - cur) / orig : 0;
              const isSsr = discountRate >= 0.9;
              const displayBadge = isPresale ? '预售' : (pkg.badge || (isSsr ? '超值好价' : '限时套餐'));
              const featureText = features.slice(0, 2).join(' · ');

              return (
                <View
                  key={pkg.id}
                  className="home-card home-card-press rounded-xl shadow-sm mb-4 overflow-hidden"
                  hoverClass="home-card-press-active"
                  hoverStayTime={80}
                  onClick={() => Taro.navigateTo({ url: `/pages/package-detail/index?id=${pkg.id}` })}
                >
                  <View className="relative">
                    <View className="aspect-[4/3] w-full overflow-hidden">
                      <SmartImage
                        src={pkg.cover_image || DEFAULT_COVER}
                        className="h-full w-full"
                        mode="aspectFill"
                      />
                    </View>
                    <View className="absolute left-3 top-3 rounded-md bg-[#201C18] px-2 py-1">
                      <Text className="block text-xs font-medium text-white">{displayBadge}</Text>
                    </View>
                  </View>

                  <View className="p-4">
                    <Text className="block text-base font-medium leading-snug text-[#201C18]" numberOfLines={2}>{pkg.name}</Text>
                    {pkg.description && (
                      <Text className="mt-1 block text-xs leading-relaxed text-[#6F665C]" numberOfLines={2}>{pkg.description}</Text>
                    )}
                    {featureText && (
                      <Text className="mt-2 block text-xs text-[#83796D]" numberOfLines={1}>{featureText}</Text>
                    )}

                    <View className="home-ticket rounded-lg mt-3 px-3 py-2">
                      <View className="flex flex-row items-center justify-between">
                        <View className="flex flex-row items-center gap-2">
                          <Ticket size={15} color="#C62F43" strokeWidth={1.7} />
                          <Text className="block text-xs font-medium text-[#8F3A3F]">下单可抽免单</Text>
                        </View>
                        <Text className="block text-xs font-medium tabular-nums text-[#8F3A3F]">已抽走 {poolPercent}%</Text>
                      </View>
                      <View className="mt-2 h-1 overflow-hidden rounded-full bg-[#F0D9D5]">
                        <View
                          className="h-full rounded-full bg-[#C62F43]"
                          style={{ width: `${Math.max(poolPercent, 4)}%` }}
                        />
                      </View>
                    </View>

                    <View className="mt-3 flex flex-row items-end justify-between gap-2">
                      <View className="flex min-w-0 flex-1 flex-row items-end gap-2">
                        <Text className="block shrink-0 text-3xl font-semibold leading-none tabular-nums text-[#C62F43]">¥{formatPrice(pkg.price)}</Text>
                        {orig > cur && (
                          <Text className="block shrink-0 pb-1 text-xs text-[#A3988C] line-through tabular-nums">¥{formatPrice(pkg.original_price || 0)}</Text>
                        )}
                      </View>
                      <Text className="block shrink-0 pb-1 text-xs text-[#83796D] tabular-nums">已售 {pkg.sales_count || 0}</Text>
                    </View>

                    <View className="mt-3 flex flex-row items-center justify-between">
                      <View className="flex flex-row items-center gap-1">
                        <Clock size={13} color="#8E8377" strokeWidth={1.5} />
                        <Text className="block text-xs text-[#83796D]">
                          {isPresale ? `${startDate?.getMonth()! + 1}月${startDate?.getDate()}日开售` : '长期有效'}
                        </Text>
                      </View>
                      <View className="flex h-9 items-center justify-center rounded-lg bg-[#C62F43] px-4">
                        <Text className="block text-xs font-medium text-white">查看套餐</Text>
                      </View>
                    </View>
                  </View>
                </View>
              );
            })
          )}
        </View>

        {/* ===== 近期获奖名单 ===== */}
        {winners.length > 0 && (
          <View className="mt-6 px-4">
            <View className="flex flex-row items-end justify-between px-1">
              <Text className="block text-lg font-medium text-[#201C18]">近期获奖</Text>
              <Text className="block text-xs text-[#83796D] tabular-nums">{winners.length} 条记录</Text>
            </View>
            <View className="home-card rounded-xl shadow-sm mt-3 overflow-hidden">
              <Swiper
                className="h-52"
                vertical
                autoplay
                circular
                interval={2200}
                duration={450}
              >
                {winnerGroups.map((group, gi) => (
                  <SwiperItem key={gi}>
                    <View className="flex flex-col">
                      {group.map((w, idx) => (
                        <View
                          key={w.id}
                          className={`flex h-10 flex-row items-center px-4 ${idx < group.length - 1 ? 'border-b border-[#F3EDE7]' : ''}`}
                        >
                          <Avatar className="h-6 w-6">
                            {w.avatar_url ? <AvatarImage src={w.avatar_url} /> : null}
                            <AvatarFallback className="bg-[#F5F0EA] flex items-center justify-center">
                              <Text className="block text-xs font-medium text-[#83796D]">{(w.nick_name || '客').charAt(0)}</Text>
                            </AvatarFallback>
                          </Avatar>
                          <Text className="ml-2 block flex-1 truncate text-xs text-[#5F574D]">
                            <Text className="font-medium text-[#201C18]">{w.nick_name}</Text>
                            <Text className="text-[#83796D]"> 获得 </Text>
                            <Text className="font-medium text-[#C62F43]">{w.prize_name}</Text>
                          </Text>
                        </View>
                      ))}
                    </View>
                  </SwiperItem>
                ))}
              </Swiper>
            </View>
          </View>
        )}

        {/* 底部文案 */}
        <View className="py-6 text-center">
          <Text className="block text-xs text-[#83796D]">给生活来点小惊喜</Text>
        </View>

        {/* 底部占位（避让悬浮 TabBar） */}
        <View className="h-24" />
      </ScrollView>

      {/* 抽奖动画 */}
      <LotteryAnimation
        visible={showLottery}
        isWinner={lotteryResult?.is_winner ?? false}
        prizeName={lotteryResult?.record?.prize_name ?? null}
        prizeType={(lotteryResult?.record?.prize_type as 'coupon' | 'product' | 'free_meal') || 'coupon'}
        discountCap={lotteryResult?.record?.discount_cap || 0}
        discountCapped={lotteryResult?.record?.discount_capped || false}
        productName={lotteryResult?.record?.product_name || ''}
        productValue={lotteryResult?.record?.product_value || '0'}
        redemptionCode={lotteryResult?.record?.redemption_code || ''}
        refundAmount={lotteryResult?.record?.refund_amount || '0'}
        onClose={() => {
          setShowLottery(false);
          setLotteryResult(null);
        }}
      />
    </View>
    <AppTabBar current="/pages/index/index" />
  </>
  );
};

export default IndexPage;
