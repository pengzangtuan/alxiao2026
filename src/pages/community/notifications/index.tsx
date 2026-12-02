import { useState } from 'react';
import Taro, { useDidShow } from '@tarojs/taro';
import { View, Text, ScrollView } from '@tarojs/components';
import { Heart, MessageCircle, CheckCheck, Bell } from 'lucide-react-taro';
import { Skeleton } from '@/components/ui/skeleton';
import { CommunityApi, CommunityNotification } from '@/lib/community-api';

const TABS = [
  { key: 'all', label: '全部' },
  { key: 'like', label: '赞' },
  { key: 'comment', label: '回复' },
  { key: 'system', label: '系统' },
];

export default function CommunityNotificationsPage() {
  const [tab, setTab] = useState('all');
  const [list, setList] = useState<CommunityNotification[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = (nextPage: number, append: boolean) => {
    setLoading(true);
    CommunityApi.notifications(nextPage)
      .then((res) => {
        setList((prev) => (append ? [...prev, ...res.list] : res.list));
        setHasMore(res.hasMore);
        setPage(nextPage);
      })
      .catch((err) => Taro.showToast({ title: err?.message || '加载失败', icon: 'none' }))
      .finally(() => setLoading(false));
  };


  useDidShow(() => {
    if (Taro.getStorageSync('auth_token')) load(1, false);
  });

  const open = async (item: CommunityNotification) => {
    if (!item.isRead) {
      try {
        await CommunityApi.readNotifications(item.id);
        setList((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
      } catch {
        // 阅读状态失败不阻断跳转
      }
    }
    if (item.postId) {
      const type = item.postType || 'topic';
      const url =
        type === 'need'
          ? `/pages/community/post-need/index?id=${item.postId}`
          : type === 'merchant_event'
            ? `/pages/community/post-merchant/index?id=${item.postId}`
            : `/pages/community/post-topic/index?id=${item.postId}`;
      Taro.navigateTo({ url });
    }
  };

  const readAll = async () => {
    try {
      await CommunityApi.readNotifications();
      setList((prev) => prev.map((n) => ({ ...n, isRead: true })));
      Taro.showToast({ title: '已全部读完', icon: 'none' });
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '操作失败', icon: 'none' });
    }
  };

  const filtered = list.filter((item) => {
    if (tab === 'all') return true;
    if (tab === 'like') return item.type.includes('like');
    if (tab === 'comment') return item.type.includes('comment') || item.type.includes('reply');
    return !item.type.includes('like') && !item.type.includes('comment') && !item.type.includes('reply');
  });
  const unread = list.filter((item) => !item.isRead).length;

  return (
    <View className="h-screen bg-[#FAF9F7]">
      <View className="flex flex-row items-center justify-between bg-white px-4 pt-3">
        <View>
          <Text className="block text-base font-semibold text-[#292524]">互动消息</Text>
          <Text className="mt-1 block text-xs text-[#A29E9A]">{unread ? `${unread} 条未读消息` : '邻里互动都已读完'}</Text>
        </View>
        <View className="flex flex-row items-center py-2" onClick={readAll}>
          <CheckCheck size={16} color="#78716C" />
          <Text className="ml-1 block text-xs text-[#78716C]">全部已读</Text>
        </View>
      </View>
      <View className="flex flex-row bg-white px-4 pt-2">
        {TABS.map((item) => (
          <View key={item.key} className="relative mr-7 py-2" onClick={() => setTab(item.key)}>
            <Text className={`block text-sm ${tab === item.key ? 'font-semibold text-[#FF4757]' : 'text-[#78716C]'}`}>
              {item.label}
            </Text>
            {tab === item.key ? <View className="absolute bottom-0 left-0 h-1 w-full rounded-full bg-[#FF4757]" /> : null}
          </View>
        ))}
      </View>
      <ScrollView
        scrollY
        className="h-full"
        style={{ height: 'calc(100vh - 108px)' }}
        lowerThreshold={80}
        onScrollToLower={() => {
          if (hasMore && !loading) load(page + 1, true);
        }}
      >
        <View className="px-4 py-3">
          {loading && !list.length ? (
            [0, 1, 2].map((item) => (
              <View key={item} className="mb-3 flex flex-row rounded-xl bg-white p-4">
                <Skeleton className="h-10 w-10 rounded-full" />
                <View className="ml-3 flex-1">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="mt-3 h-3 w-full" />
                </View>
              </View>
            ))
          ) : filtered.length ? (
            filtered.map((item) => (
              <View key={item.id} className="mb-3 rounded-xl bg-white p-4" onClick={() => open(item)}>
                <View className="flex flex-row items-start">
                  <View className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FFF1F2]">
                    {item.type.includes('like') ? (
                      <Heart size={18} color="#FF4757" strokeWidth={1.5} />
                    ) : item.type.includes('comment') || item.type.includes('reply') ? (
                      <MessageCircle size={18} color="#FF4757" strokeWidth={1.5} />
                    ) : (
                      <Bell size={18} color="#FF4757" strokeWidth={1.5} />
                    )}
                  </View>
                  <View className="ml-3 flex-1">
                    <View className="flex flex-row items-center justify-between">
                      <Text className="block text-sm font-medium text-[#292524]">{item.title || '社区互动'}</Text>
                      {!item.isRead ? <View className="h-2 w-2 rounded-full bg-[#FF4757]" /> : null}
                    </View>
                    <Text className="mt-1 block text-sm leading-relaxed text-[#78716C]">{item.content}</Text>
                    <Text className="mt-2 block text-xs text-[#A8A29E]">{item.timeText}</Text>
                  </View>
                </View>
              </View>
            ))
          ) : (
            <View className="rounded-xl bg-white px-6 py-12">
              <Text className="block text-center text-sm text-[#78716C]">这里还没有消息</Text>
              <Text className="mt-2 block text-center text-xs text-[#A8A29E]">去邻里生活圈和大家互动吧</Text>
            </View>
          )}
          {loading && list.length ? <Text className="block py-3 text-center text-xs text-[#A8A29E]">加载中…</Text> : null}
        </View>
      </ScrollView>
    </View>
  );
}
