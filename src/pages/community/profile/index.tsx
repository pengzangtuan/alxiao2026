import { useEffect, useState } from 'react';
import Taro, { useRouter } from '@tarojs/taro';
import { View, Text, ScrollView } from '@tarojs/components';
import { MapPin } from 'lucide-react-taro';
import { SmartImage } from '@/components/smart-image';
import { PostCard } from '@/components/community/post-card';
import { CommunityApi, CommunityAuthor, CommunityPost } from '@/lib/community-api';

const PROFILE_EMPTY = '这个邻居还没发过内容';

export default function CommunityProfilePage() {
  const router = useRouter();
  const userId = String(router.params.userId || '');
  const [user, setUser] = useState<(CommunityAuthor & { bio: string | null; isMe: boolean }) | null>(null);
  const [postCount, setPostCount] = useState(0);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    if (!userId) return;
    setLoading(true);
    CommunityApi.userProfile(userId)
      .then((res) => {
        setUser(res.user);
        setPostCount(res.stats?.postCount || 0);
        setPosts(res.posts || []);
      })
      .catch((err) => Taro.showToast({ title: err?.message || '加载失败', icon: 'none' }))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [userId]);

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
    try {
      const res = await CommunityApi.like(post.id);
      setPosts((prev) =>
        prev.map((item) => (item.id === post.id ? { ...item, liked: res.liked, likeCount: res.count } : item)),
      );
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '操作失败', icon: 'none' });
    }
  };

  const more = async (post: CommunityPost) => {
    try {
      await CommunityApi.hide(post.id);
      setPosts((prev) => prev.filter((item) => item.id !== post.id));
      Taro.showToast({ title: '已减少此类内容', icon: 'none' });
    } catch {
      Taro.showToast({ title: '操作失败', icon: 'none' });
    }
  };

  return (
    <ScrollView scrollY className="h-screen bg-[#FAF9F7]">
      <View className="px-4 pb-8 pt-4">
        <View className="rounded-xl bg-white p-4">
          <View className="flex flex-row items-center">
            {user?.avatar ? (
              <SmartImage
                src={user.avatar}
                className="overflow-hidden rounded-full"
                style={{ width: '56px', height: '56px' }}
                mode="aspectFill"
                placeholderClass="bg-[#F1EFEC]"
              />
            ) : (
              <View
                className="flex items-center justify-center rounded-full bg-[#F1EFEC]"
                style={{ width: '56px', height: '56px' }}
              >
                <Text className="block text-lg text-[#78716C]">{(user?.name || '邻').slice(0, 1)}</Text>
              </View>
            )}
            <View className="ml-3 flex-1">
              <View className="flex flex-row items-center">
                <Text className="block text-base font-semibold text-[#292524]">{user?.name || '邻里用户'}</Text>
                {user?.role === 'merchant' ? (
                  <View className="ml-2 rounded bg-[#FFF1F2] px-1 py-1">
                    <Text className="block text-xs leading-none text-[#E11D48]">商家</Text>
                  </View>
                ) : null}
              </View>
              <View className="mt-1 flex flex-row items-center">
                <MapPin size={14} color="#A8A29E" />
                <Text className="block ml-1 text-xs text-[#A8A29E]">
                  {user?.building || user?.communityName || '同城邻居'}
                </Text>
              </View>
            </View>
          </View>
          {user?.bio ? <Text className="block mt-3 text-sm leading-relaxed text-[#78716C]">{user.bio}</Text> : null}
          <View className="mt-3 flex flex-row items-center">
            <Text className="block text-sm text-[#292524]">{postCount}</Text>
            <Text className="block ml-1 text-xs text-[#A8A29E]">条公开内容</Text>
          </View>
        </View>

        <View className="mt-4">
          <Text className="block mb-2 text-sm font-medium text-[#78716C]">TA 的邻里动态</Text>
          {loading ? (
            <View className="rounded-xl bg-white p-4">
              <Text className="block text-sm text-[#A8A29E]">加载中…</Text>
            </View>
          ) : posts.length ? (
            posts.map((post) => (
              <View key={post.id} className="mb-3">
                <PostCard post={post} onOpen={openPost} onLike={like} onMore={more} onAuthor={() => undefined} />
              </View>
            ))
          ) : (
            <View className="rounded-xl bg-white p-6">
              <Text className="block text-center text-sm text-[#A8A29E]">{PROFILE_EMPTY}</Text>
            </View>
          )}
        </View>
      </View>
    </ScrollView>
  );
}
