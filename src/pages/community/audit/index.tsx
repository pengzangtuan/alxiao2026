import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView } from '@tarojs/components';
import Taro from '@tarojs/taro';
import { ShieldCheck } from 'lucide-react-taro';
import { CommunityApi, CommunityPost } from '@/lib/community-api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';

const TYPE_LABEL: Record<string, string> = {
  topic: '话题',
  need: '需求',
  merchant_event: '活动',
};

function excerpt(post: CommunityPost): string {
  return post.title || post.content || '（无文字内容）';
}

export default function CommunityAuditQueue() {
  const [list, setList] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [rejectingId, setRejectingId] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [actingId, setActingId] = useState('');

  const load = useCallback(async (targetPage = 1, append = false) => {
    if (!append) setLoading(true);
    try {
      const res = await CommunityApi.adminAuditQueue(targetPage);
      setList((prev) => (append ? [...prev, ...(res.list || [])] : res.list || []));
      setPage(res.page || targetPage);
      setHasMore(!!res.hasMore);
      setError('');
    } catch (e) {
      setError((e as Error).message || '加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(1, false);
  }, [load]);

  const act = async (post: CommunityPost, action: 'approve' | 'reject', reason?: string) => {
    setActingId(post.id);
    try {
      await CommunityApi.adminReview(post.id, action, reason);
      Taro.showToast({ title: action === 'approve' ? '已通过' : '已拒绝', icon: 'success' });
      setRejectingId('');
      setRejectReason('');
      load(1, false);
    } catch (e) {
      Taro.showToast({ title: (e as Error).message || '操作失败', icon: 'none' });
    } finally {
      setActingId('');
    }
  };

  if (!loading && error && error.includes('管理员')) {
    return (
      <View className="flex min-h-screen items-center justify-center bg-[#FAF9F7]">
        <View className="flex flex-col items-center px-8">
          <ShieldCheck size={36} color="#A8A29E" />
          <Text className="mt-3 block text-sm text-[#78716C]">仅平台管理员可以审核内容</Text>
        </View>
      </View>
    );
  }

  return (
    <View className="min-h-screen bg-[#FAF9F7]">
      <View className="bg-white px-4 py-3">
        <Text className="block text-base font-semibold text-[#292524]">待人工审核</Text>
        <Text className="mt-1 block text-xs text-[#A29E9A]">系统无法判断的内容会推送到这里，请人工复核</Text>
      </View>
      <ScrollView
        scrollY
        className="flex-1"
        style={{ height: 'calc(100vh - 84px)' }}
        lowerThreshold={80}
        onScrollToLower={() => {
          if (hasMore && !loading) load(page + 1, true);
        }}
      >
        <View className="px-4 py-3">
          {loading && !list.length ? (
            [0, 1].map((item) => (
              <View key={item} className="mb-3 rounded-xl bg-white p-4">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="mt-3 h-4 w-full" />
                <Skeleton className="mt-2 h-4 w-2/3" />
              </View>
            ))
          ) : !loading && error && !list.length ? (
            <View className="rounded-xl bg-white px-6 py-12">
              <Text className="block text-center text-sm text-[#78716C]">{error}</Text>
              <Button className="mx-auto mt-4 bg-[#FF4757] text-white" onClick={() => load(1, false)}>重新加载</Button>
            </View>
          ) : list.length ? (
            list.map((post) => (
              <View key={post.id} className="mb-3 rounded-xl bg-white p-4">
                <View className="flex flex-row items-center justify-between">
                  <View className="flex flex-row items-center">
                    <Text className="block text-xs text-[#FF4757]">{TYPE_LABEL[post.type] || '内容'}</Text>
                    <Text className="ml-2 block text-xs text-[#A29E9A]">
                      {post.author.name}{post.author.building ? ` · ${post.author.building}` : ''} · {post.timeText}
                    </Text>
                  </View>
                </View>
                <Text className="mt-2 block text-sm font-medium leading-relaxed text-[#292524]">{excerpt(post)}</Text>
                <Text className="mt-2 block text-xs leading-relaxed text-[#78716C]">
                  {post.content ? post.content.slice(0, 120) : '（无更多文字）'}
                </Text>
                {post.auditReason ? (
                  <View className="mt-2 rounded-lg bg-[#FFF7ED] px-3 py-2">
                    <Text className="block text-xs text-[#D97706]">AI 意见：{post.auditReason}</Text>
                  </View>
                ) : null}
                {rejectingId === post.id ? (
                  <View className="mt-3 flex flex-row items-center">
                    <View className="flex-1">
                      <Input
                        className="h-9 rounded-lg border-0 bg-[#FAF9F7] px-3"
                        placeholder="填写拒绝原因，将通知发布者"
                        value={rejectReason}
                        onInput={(e) => setRejectReason(e.detail.value)}
                      />
                    </View>
                    <Button className="ml-2 rounded-md bg-[#FF4757] px-4 text-sm text-white" onClick={() => act(post, 'reject', rejectReason.trim() || '内容不符合社区规范')}>
                      确认拒绝
                    </Button>
                    <Button className="ml-2 rounded-md border border-[#EFEDEA] bg-white px-4 text-sm text-[#57534E]" onClick={() => { setRejectingId(''); setRejectReason(''); }}>
                      取消
                    </Button>
                  </View>
                ) : (
                  <View className="mt-3 flex flex-row justify-end" style={{ gap: '8px' }}>
                    <Button className="rounded-md border border-[#EFEDEA] bg-white px-5 text-sm text-[#57534E]" onClick={() => act(post, 'approve')}>通过</Button>
                    <Button className="rounded-md bg-[#FF4757] px-5 text-sm text-white" onClick={() => setRejectingId(post.id)}>拒绝</Button>
                  </View>
                )}
              </View>
            ))
          ) : (
            <View className="rounded-xl bg-white px-6 py-12">
              <Text className="block text-center text-sm text-[#78716C]">暂无待审核内容</Text>
              <Text className="mt-2 block text-center text-xs text-[#A8A29E]">AI 已自动处理的内容不会进入这里</Text>
            </View>
          )}
          {loading && list.length ? <Text className="block py-3 text-center text-xs text-[#A8A29E]">加载中…</Text> : null}
          {actingId ? <Text className="block py-2 text-center text-xs text-[#A8A29E]">正在处理…</Text> : null}
        </View>
      </ScrollView>
    </View>
  );
}
