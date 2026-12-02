import { useState } from 'react';
import Taro, { useDidShow, usePullDownRefresh, useReachBottom } from '@tarojs/taro';
import { View, Text } from '@tarojs/components';
import { Search, Bell, Plus } from 'lucide-react-taro';
import AppTabBar from '@/components/app-tab-bar';
import { PostCard } from '@/components/community/post-card';
import { PublishSheet } from '@/components/community/publish-sheet';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { CommunityApi, CommunityPost } from '@/lib/community-api';

const TABS = [
  { key: 'recommend', label: '推荐' },
  { key: 'topic', label: '话题' },
  { key: 'need', label: '需求' },
  { key: 'activity', label: '商家活动' },
];

const EMPTY_TEXT: Record<string, string> = {
  recommend: '还没有邻里动态，来发第一条吧',
  topic: '还没有人发起话题',
  need: '暂时没有邻里需求',
  activity: '商家活动正在准备中',
};

export default function NeighborhoodHome() {
  const [tab, setTab] = useState('recommend');
  const [sort, setSort] = useState<'latest' | 'hot'>('latest');
  const [keyword, setKeyword] = useState('');
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [publishOpen, setPublishOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [summary, setSummary] = useState({ todayPosts: 0, todayComments: 0, activeActivities: 0 });

  const loadFeed = async (nextPage = 1, append = false, nextTab = tab, nextSort = sort) => {
    setLoading(true);
    setError('');
    try {
      const res = await CommunityApi.feed({ tab: nextTab, sort: nextSort, page: nextPage, pageSize: 10 });
      setPosts((prev) => (append ? [...prev, ...res.list] : res.list));
      setPage(nextPage);
      setHasMore(res.hasMore);
      setLoaded(true);
    } catch (err: any) {
      setError(err?.message || '邻里动态加载失败');
      setLoaded(true);
    } finally {
      setLoading(false);
      Taro.stopPullDownRefresh();
    }
  };

  const loadAuxiliary = () => {
    CommunityApi.summary()
      .then((res) => setSummary({
        todayPosts: res.todayPosts,
        todayComments: res.todayComments,
        activeActivities: res.activeActivities,
      }))
      .catch(() => undefined);
    if (Taro.getStorageSync('auth_token')) {
      CommunityApi.unreadCount()
        .then((res) => setUnread(res.count))
        .catch(() => undefined);
    } else {
      setUnread(0);
    }
  };

  useDidShow(() => {
    void loadFeed(1, false);
    loadAuxiliary();
  });

  usePullDownRefresh(() => {
    void loadFeed(1, false);
    loadAuxiliary();
  });

  useReachBottom(() => {
    if (hasMore && !loading) void loadFeed(page + 1, true);
  });

  const changeTab = (next: string) => {
    if (next === tab) return;
    setTab(next);
    setLoaded(false);
    void loadFeed(1, false, next, sort);
  };

  const toggleSort = () => {
    const next = sort === 'latest' ? 'hot' : 'latest';
    setSort(next);
    setLoaded(false);
    void loadFeed(1, false, tab, next);
  };

  const openPost = (post: CommunityPost) => {
    const url =
      post.type === 'need'
        ? `/pages/community/post-need/index?id=${post.id}`
        : post.type === 'merchant_event'
          ? `/pages/community/post-merchant/index?id=${post.id}`
          : `/pages/community/post-topic/index?id=${post.id}`;
    Taro.navigateTo({ url });
  };

  const openSearch = () => {
    const query = keyword.trim();
    Taro.navigateTo({ url: `/pages/community/search/index${query ? `?keyword=${encodeURIComponent(query)}` : ''}` });
  };

  const like = async (post: CommunityPost) => {
    if (!Taro.getStorageSync('auth_token')) {
      Taro.navigateTo({ url: '/pages/login/index' });
      return;
    }
    setPosts((prev) =>
      prev.map((item) =>
        item.id === post.id
          ? { ...item, liked: !item.liked, likeCount: Math.max(0, item.likeCount + (item.liked ? -1 : 1)) }
          : item,
      ),
    );
    try {
      const res = await CommunityApi.like(post.id);
      setPosts((prev) =>
        prev.map((item) => (item.id === post.id ? { ...item, liked: res.liked, likeCount: res.count } : item)),
      );
    } catch (err: any) {
      setPosts((prev) => prev.map((item) => (item.id === post.id ? post : item)));
      Taro.showToast({ title: err?.message || '操作失败', icon: 'none' });
    }
  };

  const more = (post: CommunityPost) => {
    if (!Taro.getStorageSync('auth_token')) {
      Taro.navigateTo({ url: '/pages/login/index' });
      return;
    }
    Taro.showActionSheet({
      itemList: ['不感兴趣', '举报内容'],
      success: async (res) => {
        try {
          if (res.tapIndex === 0) {
            await CommunityApi.hide(post.id);
            setPosts((prev) => prev.filter((item) => item.id !== post.id));
            Taro.showToast({ title: '已减少此类内容', icon: 'none' });
          } else {
            await CommunityApi.report({ targetType: 'post', targetId: post.id, reason: '其他' });
            Taro.showToast({ title: '已收到你的反馈', icon: 'none' });
          }
        } catch (err: any) {
          Taro.showToast({ title: err?.message || '操作失败', icon: 'none' });
        }
      },
    });
  };

  return (
    <View className="min-h-screen bg-[#FAF9F7] pb-28">
      <View className="bg-white px-4 pb-3 pt-4">
        <View className="flex flex-row items-start justify-between">
          <View>
            <Text className="block text-xs font-semibold tracking-widest text-[#FF4757]">膨胀团</Text>
            <Text className="mt-1 block text-2xl font-semibold text-[#292524]">邻里生活圈</Text>
            <Text className="mt-1 block text-xs text-[#A29E9A]">邻里之间，就近互助</Text>
          </View>
          <View
            className="relative flex h-10 w-10 items-center justify-center rounded-full bg-[#FAF9F7]"
            onClick={() => Taro.navigateTo({ url: '/pages/community/notifications/index' })}
          >
            <Bell size={20} color="#57534E" strokeWidth={1.5} />
            {unread > 0 ? (
              <View
                className="absolute flex items-center justify-center rounded-full bg-[#FF4757]"
                style={{ top: '-2px', right: '-2px', minWidth: '17px', height: '17px', padding: '0 4px' }}
              >
                <Text className="block text-xs leading-none text-white">{unread > 99 ? '99+' : unread}</Text>
              </View>
            ) : null}
          </View>
        </View>

        <View className="mt-4 flex flex-row items-center">
          <View className="relative flex-1">
            <View className="pointer-events-none absolute z-10" style={{ left: '12px', top: '10px' }}>
              <Search size={16} color="#A29E9A" strokeWidth={1.5} />
            </View>
            <Input
              className="h-9 rounded-full border-0 bg-[#F5F4F2] py-1 pl-9 text-sm"
              placeholder="搜话题、需求或商家活动"
              value={keyword}
              confirmType="search"
              onInput={(e) => setKeyword(e.detail.value)}
              onConfirm={openSearch}
            />
          </View>
          <View className="ml-3 py-2" onClick={openSearch}>
            <Text className="block text-sm font-medium text-[#FF4757]">搜索</Text>
          </View>
        </View>

        <View className="mt-3 flex flex-row items-center justify-between">
          <View className="flex flex-1 flex-row items-center">
            {TABS.map((item) => (
              <View key={item.key} className="relative mr-5 py-2" onClick={() => changeTab(item.key)}>
                <Text
                  className={`block whitespace-nowrap text-sm ${tab === item.key ? 'font-semibold text-[#292524]' : 'text-[#A29E9A]'}`}
                >
                  {item.label}
                </Text>
                {tab === item.key ? (
                  <View className="absolute bottom-0 left-0 h-1 w-full rounded-full bg-[#FF4757]" />
                ) : null}
              </View>
            ))}
          </View>
          <View className="py-2 pl-1" onClick={toggleSort}>
            <Text className="block whitespace-nowrap text-xs text-[#78716C]">{sort === 'latest' ? '最新' : '最热'}</Text>
          </View>
        </View>
      </View>

      <View className="px-4 pt-3">
        <View className="mb-3 flex flex-row items-center rounded-lg bg-white px-3 py-2">
          <View className="mr-2 rounded bg-[#FFF1F2] px-2 py-1">
            <Text className="block text-xs leading-none text-[#FF4757]">邻里今日</Text>
          </View>
          <Text className="block flex-1 text-xs text-[#78716C]">
            {summary.todayPosts} 条新动态 · {summary.todayComments} 条新讨论
          </Text>
          <Text className="block text-xs text-[#A29E9A]">{summary.activeActivities} 个活动进行中</Text>
        </View>

        {!loaded && loading ? (
          <View>
            {[0, 1, 2].map((item) => (
              <View key={item} className="mb-3 rounded-xl bg-white p-4">
                <View className="flex flex-row items-center">
                  <Skeleton className="h-9 w-9 rounded-full" />
                  <View className="ml-3 flex-1">
                    <Skeleton className="h-3 w-24" />
                    <Skeleton className="mt-2 h-3 w-16" />
                  </View>
                </View>
                <Skeleton className="mt-4 h-4 w-full" />
                <Skeleton className="mt-2 h-4 w-4/5" />
              </View>
            ))}
          </View>
        ) : error ? (
          <View className="rounded-xl bg-white px-4 py-12">
            <Text className="block text-center text-sm text-[#78716C]">{error}</Text>
            <Button className="mx-auto mt-4 bg-[#FF4757] text-white" onClick={() => loadFeed(1, false)}>重新加载</Button>
          </View>
        ) : posts.length === 0 ? (
          <View className="rounded-xl bg-white px-4 py-12">
            <Text className="block text-center text-base text-[#78716C]">{EMPTY_TEXT[tab]}</Text>
            <Text className="mt-2 block text-center text-xs text-[#A29E9A]">每一条真实分享，都会让邻里更近一点</Text>
            <Button className="mx-auto mt-5 bg-[#FF4757] text-white" onClick={() => setPublishOpen(true)}>发布第一条</Button>
          </View>
        ) : (
          posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              onOpen={openPost}
              onLike={like}
              onMore={more}
              onAuthor={(item) => Taro.navigateTo({ url: `/pages/community/profile/index?userId=${item.author.id}` })}
            />
          ))
        )}
        {loading && loaded ? <Text className="block py-3 text-center text-xs text-[#A29E9A]">正在加载…</Text> : null}
        {!hasMore && loaded && posts.length > 0 ? (
          <Text className="block py-3 text-center text-xs text-[#C7C2BE]">— 到底啦，去和邻居打个招呼吧 —</Text>
        ) : null}
      </View>

      <View
        style={{ position: 'fixed', right: 16, bottom: 92, width: 56, height: 56, zIndex: 120 }}
        className="flex items-center justify-center rounded-full bg-[#FF4757] shadow-lg"
        onClick={() => setPublishOpen(true)}
      >
        <Plus size={26} color="#FFFFFF" strokeWidth={1.8} />
      </View>
      <PublishSheet open={publishOpen} onClose={() => setPublishOpen(false)} />
      <AppTabBar current="/pages/index/index" />
    </View>
  );
}
