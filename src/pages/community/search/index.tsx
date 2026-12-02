import { useEffect, useState } from 'react';
import Taro, { useRouter } from '@tarojs/taro';
import { View, Text, ScrollView } from '@tarojs/components';
import { ChevronRight } from 'lucide-react-taro';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { SmartImage } from '@/components/smart-image';
import { PostCard } from '@/components/community/post-card';
import { CommunityApi, CommunityAuthor, CommunityPost } from '@/lib/community-api';

const FILTERS = [
  { key: 'all', label: '综合' },
  { key: 'topic', label: '话题' },
  { key: 'need', label: '需求' },
  { key: 'merchant_event', label: '活动' },
  { key: 'user', label: '用户' },
];

export default function CommunitySearchPage() {
  const router = useRouter();
  const initialKeyword = String(router.params?.keyword || '');
  const [keyword, setKeyword] = useState(initialKeyword);
  const [submitted, setSubmitted] = useState('');
  const [filter, setFilter] = useState('all');
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [users, setUsers] = useState<CommunityAuthor[]>([]);
  const [loading, setLoading] = useState(false);

  const search = async () => {
    const value = keyword.trim();
    if (!value) {
      Taro.showToast({ title: '输入想找的内容', icon: 'none' });
      return;
    }
    setLoading(true);
    setSubmitted(value);
    try {
      const res = await CommunityApi.search(value);
      setPosts(res.posts);
      setUsers(res.users || []);
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '搜索失败', icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialKeyword) void search();
    // 仅在从首页带关键词进入时自动搜索
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKeyword]);

  const openPost = (post: CommunityPost) => {
    const url =
      post.type === 'need'
        ? `/pages/community/post-need/index?id=${post.id}`
        : post.type === 'merchant_event'
          ? `/pages/community/post-merchant/index?id=${post.id}`
          : `/pages/community/post-topic/index?id=${post.id}`;
    Taro.navigateTo({ url });
  };

  const like = async (post: CommunityPost) => {
    if (!Taro.getStorageSync('auth_token')) {
      Taro.navigateTo({ url: '/pages/login/index' });
      return;
    }
    try {
      const res = await CommunityApi.like(post.id);
      setPosts((prev) =>
        prev.map((item) => (item.id === post.id ? { ...item, liked: res.liked, likeCount: res.count } : item)),
      );
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '操作失败', icon: 'none' });
    }
  };

  const visiblePosts = filter === 'user'
    ? []
    : filter === 'all'
      ? posts
      : posts.filter((item) => item.type === filter);
  const showUsers = filter === 'all' || filter === 'user';
  const empty = submitted && !loading && visiblePosts.length === 0 && (!showUsers || users.length === 0);

  return (
    <View className="h-screen bg-[#FAF9F7]">
      <View className="flex flex-row items-center bg-white px-4 py-3">
        <View className="flex-1">
          <Input
            className="h-9 rounded-full border-0 bg-[#F5F4F2]"
            placeholder="搜索话题、需求、活动或邻居"
            value={keyword}
            confirmType="search"
            onInput={(e) => setKeyword(e.detail.value)}
            onConfirm={search}
          />
        </View>
        <View className="ml-3 py-2" onClick={search}>
          <Text className="block text-sm font-medium text-[#FF4757]">搜索</Text>
        </View>
      </View>
      <View className="flex flex-row bg-white px-4">
        {FILTERS.map((item) => (
          <View key={item.key} className="relative mr-6 py-2" onClick={() => setFilter(item.key)}>
            <Text className={`block text-sm ${filter === item.key ? 'font-semibold text-[#FF4757]' : 'text-[#78716C]'}`}>
              {item.label}
            </Text>
            {filter === item.key ? <View className="absolute bottom-0 left-0 h-1 w-full rounded-full bg-[#FF4757]" /> : null}
          </View>
        ))}
      </View>
      <ScrollView scrollY className="h-full" style={{ height: 'calc(100vh - 104px)' }}>
        <View className="px-4 py-3">
          {submitted ? (
            <Text className="mb-3 block text-xs text-[#A8A29E]">“{submitted}” 的搜索结果</Text>
          ) : (
            <Text className="mb-3 block text-xs text-[#A8A29E]">可以搜邻居的话题、求助、商家活动和用户名</Text>
          )}

          {loading ? (
            [0, 1].map((item) => (
              <View key={item} className="mb-3 rounded-xl bg-white p-4">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="mt-3 h-4 w-full" />
                <Skeleton className="mt-2 h-4 w-3/4" />
              </View>
            ))
          ) : (
            <>
              {showUsers && users.length ? (
                <View className="mb-3 rounded-xl bg-white px-4 py-2">
                  <Text className="block py-2 text-xs font-medium text-[#A29E9A]">相关邻居</Text>
                  {users.map((user) => (
                    <View
                      key={user.id}
                      className="flex flex-row items-center border-t border-[#F5F4F2] py-3"
                      onClick={() => Taro.navigateTo({ url: `/pages/community/profile/index?userId=${user.id}` })}
                    >
                      {user.avatar ? (
                        <SmartImage src={user.avatar} className="h-10 w-10 rounded-full" mode="aspectFill" />
                      ) : (
                        <View className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F1EFEC]">
                          <Text className="block text-sm text-[#78716C]">{user.name.slice(0, 1)}</Text>
                        </View>
                      )}
                      <View className="ml-3 flex-1">
                        <Text className="block text-sm font-medium text-[#292524]">{user.name}</Text>
                        <Text className="mt-1 block text-xs text-[#A29E9A]">
                          {user.role === 'merchant' ? '邻里商家' : user.building || '同城邻居'}
                        </Text>
                      </View>
                      <ChevronRight size={16} color="#C7C2BE" />
                    </View>
                  ))}
                </View>
              ) : null}

              {visiblePosts.map((post) => (
                <View key={post.id} className="mb-3">
                  <PostCard
                    post={post}
                    onOpen={openPost}
                    onLike={like}
                    onMore={() => undefined}
                    onAuthor={(p) => Taro.navigateTo({ url: `/pages/community/profile/index?userId=${p.author.id}` })}
                  />
                </View>
              ))}
            </>
          )}

          {empty ? (
            <View className="rounded-xl bg-white px-6 py-12">
              <Text className="block text-center text-sm text-[#78716C]">没有找到相关内容</Text>
              <Text className="mt-2 block text-center text-xs text-[#A8A29E]">换个关键词试试，或去发布第一条分享</Text>
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
