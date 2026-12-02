import { useEffect, useState } from 'react';
import Taro, { useRouter } from '@tarojs/taro';
import { View, Text, ScrollView } from '@tarojs/components';
import { Send, CornerDownRight } from 'lucide-react-taro';
import { SmartImage } from '@/components/smart-image';
import { Input } from '@/components/ui/input';
import { CommunityApi, CommunityComment } from '@/lib/community-api';

function Avatar({ src, name }: { src?: string | null; name: string }) {
  if (src) {
    return (
      <SmartImage
        src={src}
        className="h-8 w-8 overflow-hidden rounded-full"
        style={{ width: '32px', height: '32px' }}
        mode="aspectFill"
        placeholderClass="bg-[#F1EFEC]"
      />
    );
  }
  return (
    <View className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F1EFEC]">
      <Text className="block text-xs text-[#78716C]">{name.slice(0, 1)}</Text>
    </View>
  );
}

export default function ThreadPage() {
  const router = useRouter();
  const postId = String(router.params?.postId || '');
  const [comments, setComments] = useState<CommunityComment[]>([]);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<CommunityComment | null>(null);
  const [sending, setSending] = useState(false);

  const load = async () => {
    try {
      const res = await CommunityApi.comments(postId);
      setComments(res.list || []);
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '加载失败', icon: 'none' });
    }
  };

  useEffect(() => {
    if (postId) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId]);

  const submit = async () => {
    const content = draft.trim();
    if (!content || sending) return;
    if (!Taro.getStorageSync('auth_token')) {
      Taro.navigateTo({ url: '/pages/login/index' });
      return;
    }
    setSending(true);
    try {
      const created = await CommunityApi.comment({ postId, content, parentId: replyTo?.id });
      setComments((prev) => [...prev, created]);
      setDraft('');
      setReplyTo(null);
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '发送失败', icon: 'none' });
    } finally {
      setSending(false);
    }
  };

  const roots = comments.filter((item) => !item.parentId);
  const repliesOf = (rootId: string) => comments.filter((item) => item.parentId && item.rootId === rootId);

  return (
    <View className="min-h-screen bg-[#FAF9F7]" style={{ paddingBottom: '96px' }}>
      <ScrollView scrollY style={{ height: 'calc(100vh - 76px)' }}>
        <View className="bg-white px-4 py-4">
          <Text className="block text-sm font-medium text-[#292524]">全部讨论 ({comments.length})</Text>
          {roots.length === 0 ? (
            <View className="py-10">
              <Text className="block text-center text-sm text-[#A29E9A]">还没有人说话</Text>
            </View>
          ) : (
            roots.map((item) => (
              <View key={item.id} className="mt-4 flex flex-row">
                <Avatar src={item.author.avatar} name={item.author.name} />
                <View className="ml-2 flex flex-1 flex-col">
                  <View className="flex flex-row items-center">
                    <Text className="block text-xs font-medium text-[#292524]">{item.author.name}</Text>
                    {item.author.building ? (
                      <Text className="ml-1 block text-xs text-[#A29E9A]">{item.author.building}</Text>
                    ) : null}
                    <Text className="ml-2 block text-xs text-[#A29E9A]">{item.timeText}</Text>
                  </View>
                  <Text className="mt-1 block text-sm text-[#292524]" style={{ lineHeight: '22px' }}>
                    {item.content}
                  </Text>
                  <View className="mt-1 flex flex-row items-center" onClick={() => setReplyTo(item)}>
                    <CornerDownRight size={12} color="#78716C" />
                    <Text className="ml-1 block text-xs text-[#78716C]">回复</Text>
                  </View>
                  {repliesOf(item.id).map((reply) => (
                    <View key={reply.id} className="mt-2 rounded-lg bg-[#FAF9F7] p-2">
                      <View className="flex flex-row items-center">
                        <Text className="block text-xs font-medium text-[#292524]">{reply.author.name}</Text>
                        <Text className="ml-2 block text-xs text-[#A29E9A]">{reply.timeText}</Text>
                      </View>
                      <Text className="mt-1 block text-sm text-[#292524]">{reply.content}</Text>
                    </View>
                  ))}
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      <View
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          padding: '10px 16px',
          backgroundColor: '#FFFFFF',
          borderTop: '1px solid rgba(41,37,36,0.08)',
          zIndex: 100,
        }}
      >
        <View className="flex-1">
          <Input
            className="rounded-full border-0 bg-[#FAF9F7]"
            placeholder={replyTo ? `回复 ${replyTo.author.name}` : '说点什么…'}
            value={draft}
            onInput={(e) => setDraft(e.detail.value)}
          />
        </View>
        <View className="ml-2 flex flex-row items-center" onClick={submit}>
          <Send size={20} color={draft.trim() ? '#FF4757' : '#A29E9A'} strokeWidth={1.5} />
        </View>
      </View>
    </View>
  );
}
