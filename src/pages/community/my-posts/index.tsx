import { useState } from 'react';
import Taro, { useDidShow } from '@tarojs/taro';
import { View, Text, ScrollView } from '@tarojs/components';
import { FileText, ChevronRight } from 'lucide-react-taro';
import { PostCard } from '@/components/community/post-card';
import { Skeleton } from '@/components/ui/skeleton';
import { CommunityApi, CommunityPost, CommunityPostType } from '@/lib/community-api';

const TABS = [
  { key: '', label: '全部' },
  { key: 'topic', label: '话题' },
  { key: 'need', label: '需求' },
  { key: 'merchant_event', label: '商家活动' },
];

const DRAFT_TYPES: { type: CommunityPostType; label: string; route: string }[] = [
  { type: 'topic', label: '话题草稿', route: 'topic' },
  { type: 'need', label: '需求草稿', route: 'need' },
  { type: 'merchant_event', label: '活动草稿', route: 'merchant' },
];

type DraftMap = Partial<Record<CommunityPostType, { payload: Record<string, any>; timeText: string }>>;

export default function MyPostsPage() {
  const [tab, setTab] = useState('');
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [drafts, setDrafts] = useState<DraftMap>({});
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = (nextPage: number, nextTab: string, append: boolean) => {
    setLoading(true);
    CommunityApi.myPosts(nextTab || undefined, nextPage)
      .then((res) => {
        setPosts((prev) => (append ? [...prev, ...res.list] : res.list));
        setHasMore(res.hasMore);
        setPage(nextPage);
      })
      .catch((err) => Taro.showToast({ title: err?.message || '加载失败', icon: 'none' }))
      .finally(() => setLoading(false));
  };

  const loadDrafts = () => {
    if (!Taro.getStorageSync('auth_token')) return;
    DRAFT_TYPES.forEach(({ type }) => {
      CommunityApi.getDraft(type)
        .then((res) => {
          setDrafts((prev) => {
            const next = { ...prev };
            if (res.draft) next[type] = { payload: res.draft.payload, timeText: res.draft.timeText };
            else delete next[type];
            return next;
          });
        })
        .catch(() => undefined);
    });
  };


  useDidShow(() => {
    loadDrafts();
    load(1, tab, false);
  });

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

  const more = (post: CommunityPost) => {
    Taro.showActionSheet({
      itemList: ['编辑', '删除'],
      success: async (res) => {
        if (res.tapIndex === 0) {
          const type = post.type === 'need' ? 'need' : post.type === 'merchant_event' ? 'merchant' : 'topic';
          Taro.navigateTo({ url: `/pages/community/editor-${type}/index?id=${post.id}` });
          return;
        }
        try {
          await CommunityApi.remove(post.id);
          setPosts((prev) => prev.filter((item) => item.id !== post.id));
          Taro.showToast({ title: '已删除', icon: 'none' });
        } catch (err: any) {
          Taro.showToast({ title: err?.message || '删除失败', icon: 'none' });
        }
      },
    });
  };

  return (
    <View className="flex h-screen flex-col bg-[#FAF9F7]">
      <View className="bg-white px-4 pb-3 pt-4">
        <Text className="block text-xl font-semibold text-[#292524]">我的发布</Text>
        <Text className="mt-1 block text-xs text-[#A29E9A]">管理你分享到邻里的内容</Text>
      </View>
      <View className="flex flex-row bg-white px-4">
        {TABS.map((item) => (
          <View
            key={item.key || 'all'}
            className="relative mr-6 py-3"
            onClick={() => {
              setTab(item.key);
              load(1, item.key, false);
            }}
          >
            <Text className={`block whitespace-nowrap text-sm ${tab === item.key ? 'font-semibold text-[#FF4757]' : 'text-[#78716C]'}`}>
              {item.label}
            </Text>
            {tab === item.key ? <View className="absolute bottom-0 left-0 h-1 w-full rounded-full bg-[#FF4757]" /> : null}
          </View>
        ))}
      </View>
      <ScrollView
        scrollY
        className="flex-1"
        style={{ height: 'calc(100vh - 108px)' }}
        lowerThreshold={80}
        onScrollToLower={() => {
          if (hasMore && !loading) load(page + 1, tab, true);
        }}
      >
        <View className="px-4 py-3">
          {Object.keys(drafts).length ? (
            <ScrollView scrollX className="mb-3 whitespace-nowrap">
              {DRAFT_TYPES.filter(({ type }) => drafts[type]).map(({ type, label, route }) => (
                <View
                  key={type}
                  className="mr-3 inline-flex w-56 flex-col rounded-xl border border-[#F1EFEC] bg-white p-4 align-top"
                  onClick={() => Taro.navigateTo({ url: `/pages/community/editor-${route}/index` })}
                >
                  <View className="flex flex-row items-center justify-between">
                    <View className="flex flex-row items-center">
                      <FileText size={16} color="#FF4757" />
                      <Text className="ml-2 block text-sm font-medium text-[#292524]">{label}</Text>
                    </View>
                    <ChevronRight size={15} color="#C7C2BE" />
                  </View>
                  <Text className="mt-3 block truncate whitespace-normal text-sm text-[#78716C]">
                    {String(drafts[type]?.payload.title || drafts[type]?.payload.content || '未填写内容')}
                  </Text>
                  <Text className="mt-2 block text-xs text-[#A29E9A]">编辑于 {drafts[type]?.timeText}</Text>
                </View>
              ))}
            </ScrollView>
          ) : null}

          {loading && !posts.length ? (
            [0, 1].map((item) => (
              <View key={item} className="mb-3 rounded-xl bg-white p-4">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="mt-3 h-4 w-full" />
                <Skeleton className="mt-2 h-4 w-2/3" />
              </View>
            ))
          ) : posts.length ? (
            posts.map((post) => (
              <View key={post.id} className="mb-3">
                <View className="mb-1 flex flex-row items-center justify-between px-1">
                  <Text className="block text-xs text-[#A29E9A]">已发布 · {post.timeText}</Text>
                  <View className="flex flex-row items-center" style={{ gap: '6px' }}>
                    {post.type === 'need' ? (
                      <Text className={`block text-xs ${post.status === 'resolved' ? 'text-[#15803D]' : 'text-[#D97706]'}`}>
                        {post.status === 'resolved' ? '已解决' : '待回应'}
                      </Text>
                    ) : null}
                    {post.auditStatus === 'manual' ? (
                      <Text className="block text-xs text-[#D97706]">审核中</Text>
                    ) : post.auditStatus === 'rejected' ? (
                      <Text className="block text-xs text-[#E11D48]">未通过</Text>
                    ) : null}
                  </View>
                </View>
                {post.auditStatus === 'manual' ? (
                  <View className="mb-1 rounded-lg bg-[#FFF7ED] px-3 py-2">
                    <Text className="block text-xs text-[#D97706]">
                      内容审核中，通过后邻居才能看到{post.auditReason && post.auditReason !== '无' ? `（${post.auditReason}）` : ''}
                    </Text>
                  </View>
                ) : null}
                {post.auditStatus === 'rejected' ? (
                  <View className="mb-1 rounded-lg bg-[#FFF1F2] px-3 py-2">
                    <Text className="block text-xs text-[#E11D48]">审核未通过：{post.auditReason || '内容不符合社区规范'}，可编辑后重新提交</Text>
                  </View>
                ) : null}
                <PostCard post={post} onOpen={openPost} onLike={like} onMore={more} onAuthor={() => undefined} />
              </View>
            ))
          ) : (
            <View className="rounded-xl bg-white px-6 py-12">
              <Text className="block text-center text-sm text-[#78716C]">这里还没有你发布的内容</Text>
              <Text className="mt-2 block text-center text-xs text-[#A8A29E]">去首页分享第一条邻里动态吧</Text>
            </View>
          )}
          {loading && posts.length ? <Text className="block py-3 text-center text-xs text-[#A8A29E]">加载中…</Text> : null}
        </View>
      </ScrollView>
    </View>
  );
}
