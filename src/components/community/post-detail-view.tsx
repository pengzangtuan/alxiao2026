import { useEffect, useState } from 'react';
import Taro from '@tarojs/taro';
import { View, Text } from '@tarojs/components';
import {
  Heart,
  MessageCircle,
  Share2,
  Ellipsis,
  Gift,
  MapPin,
  CircleCheck,
  Send,
  ArrowLeft,
} from 'lucide-react-taro';
import { SmartImage } from '@/components/smart-image';
import { Input } from '@/components/ui/input';
import { CommunityApi, CommunityComment, CommunityPost, CommunityPostType } from '@/lib/community-api';

interface PostDetailViewProps {
  postId: string;
  mode: CommunityPostType;
}

function Avatar({ src, name, size = 36 }: { src?: string | null; name: string; size?: number }) {
  const style = { width: `${size}px`, height: `${size}px` };
  if (src) {
    return (
      <SmartImage
        src={src}
        className="overflow-hidden rounded-full"
        style={style}
        mode="aspectFill"
        placeholderClass="bg-[#F1EFEC]"
      />
    );
  }
  return (
    <View className="flex items-center justify-center rounded-full bg-[#F1EFEC]" style={style}>
      <Text className="block text-sm text-[#78716C]">{name.slice(0, 1)}</Text>
    </View>
  );
}

export function PostDetailView({ postId, mode }: PostDetailViewProps) {
  const [post, setPost] = useState<CommunityPost | null>(null);
  const [comments, setComments] = useState<CommunityComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<CommunityComment | null>(null);
  const [sending, setSending] = useState(false);

  const load = async () => {
    try {
      const [detail, commentRes] = await Promise.all([
        CommunityApi.detail(postId),
        CommunityApi.comments(postId),
      ]);
      setPost(detail);
      setComments(commentRes.list || []);
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '内容加载失败', icon: 'none' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (postId) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId]);

  const toggleLike = async () => {
    if (!post) return;
    try {
      const res = await CommunityApi.like(post.id);
      setPost({ ...post, liked: res.liked, likeCount: res.count });
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '操作失败', icon: 'none' });
    }
  };

  const submitComment = async () => {
    if (!post || sending) return;
    const content = draft.trim();
    if (!content) return;
    setSending(true);
    try {
      const created = await CommunityApi.comment({
        postId: post.id,
        content,
        parentId: replyTo?.id,
      });
      setComments((prev) => [...prev, created]);
      setPost({ ...post, commentCount: post.commentCount + 1 });
      setDraft('');
      setReplyTo(null);
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '评论失败', icon: 'none' });
    } finally {
      setSending(false);
    }
  };

  const resolveNeed = async () => {
    if (!post) return;
    try {
      const next = post.status !== 'resolved';
      await CommunityApi.resolve(post.id, next);
      setPost({ ...post, status: next ? 'resolved' : 'open' });
      Taro.showToast({ title: next ? '已标记为解决' : '已恢复待回应', icon: 'none' });
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '操作失败', icon: 'none' });
    }
  };

  const moreActions = () => {
    if (!post) return;
    const items = post.isMine ? ['编辑内容', '删除内容'] : ['举报内容', '不感兴趣'];
    Taro.showActionSheet({ itemList: items })
      .then(async (res) => {
        const index = res.tapIndex;
        if (post.isMine) {
          if (index === 0) {
            const editorPath =
              post.type === 'need'
                ? '/pages/community/editor-need/index'
                : post.type === 'merchant_event'
                  ? '/pages/community/editor-merchant/index'
                  : '/pages/community/editor-topic/index';
            Taro.navigateTo({ url: `${editorPath}?id=${post.id}` });
          } else {
            await CommunityApi.remove(post.id);
            Taro.showToast({ title: '已删除', icon: 'none' });
            setTimeout(() => Taro.navigateBack(), 400);
          }
          return;
        }
        if (index === 0) {
          Taro.showActionSheet({ itemList: ['不友善内容', '广告营销', '虚假信息', '其他'] })
            .then(async (reason) => {
              await CommunityApi.report({
                targetType: 'post',
                targetId: post.id,
                reason: ['不友善内容', '广告', '虚假信息', '其他'][reason.tapIndex] || '其他',
              });
              Taro.showToast({ title: '已提交举报', icon: 'none' });
            })
            .catch(() => undefined);
        } else {
          await CommunityApi.hide(post.id);
          Taro.showToast({ title: '已减少此类内容', icon: 'none' });
          setTimeout(() => Taro.navigateBack(), 400);
        }
      })
      .catch(() => undefined);
  };

  const openActivity = () => {
    if (!post?.merchant) return;
    Taro.navigateTo({ url: `/pages/merchant/index?id=${post.merchant.id}` });
  };

  if (loading) {
    return (
      <View className="min-h-screen bg-[#FAF9F7]">
        <View className="bg-white px-4 py-4">
          <View className="h-4 w-24 rounded bg-[#F1EFEC]" />
          <View className="mt-3 h-4 w-full rounded bg-[#F1EFEC]" />
          <View className="mt-2 h-4 w-3/4 rounded bg-[#F1EFEC]" />
        </View>
      </View>
    );
  }

  if (!post) {
    return (
      <View className="flex min-h-screen items-center justify-center bg-[#FAF9F7]">
        <Text className="block text-sm text-[#78716C]">内容不存在或已被删除</Text>
      </View>
    );
  }

  const rootComments = comments.filter((item) => !item.parentId);
  const repliesOf = (rootId: string) =>
    comments.filter((item) => item.parentId && (item.rootId === rootId || item.parentId === rootId));

  return (
    <View className="min-h-screen bg-[#FAF9F7]" style={{ paddingBottom: '112px' }}>
      {/* 正文主体 */}
      <View className="bg-white px-4 pb-4 pt-4">
        {post.auditStatus && post.auditStatus !== 'approved' ? (
          <View className={`mb-3 rounded-lg px-3 py-2 ${post.auditStatus === 'rejected' ? 'bg-[#FFF1F2]' : 'bg-[#FFF7ED]'}`}>
            <Text className={`block text-xs ${post.auditStatus === 'rejected' ? 'text-[#E11D48]' : 'text-[#D97706]'}`}>
              {post.auditStatus === 'rejected'
                ? `审核未通过：${post.auditReason || '内容不符合社区规范'}，可编辑后重新提交`
                : '内容审核中，通过后邻居才能看到'}
            </Text>
          </View>
        ) : null}
        <View
          className="flex flex-row items-center"
          onClick={() => Taro.navigateTo({ url: `/pages/community/profile/index?userId=${post.author.id}` })}
        >
          <Avatar src={post.author.avatar} name={post.author.name} />
          <View className="ml-2 flex flex-1 flex-col">
            <View className="flex flex-row items-center">
              <Text className="block text-sm font-medium text-[#292524]">{post.author.name}</Text>
              {post.author.building ? (
                <View className="ml-1 rounded bg-[#F1EFEC] px-2 py-1">
                  <Text className="block text-xs leading-none text-[#78716C]">{post.author.building}</Text>
                </View>
              ) : null}
            </View>
            <Text className="mt-1 block text-xs text-[#A29E9A]">{post.timeText}</Text>
          </View>
          <View onClick={moreActions}>
            <Ellipsis size={18} color="#A29E9A" />
          </View>
        </View>

        {post.title ? (
          <Text className="mt-3 block text-xl font-semibold text-[#FF4757]">{post.title}</Text>
        ) : null}
        <Text className="mt-2 block text-sm text-[#292524]" style={{ lineHeight: '26px' }}>
          {post.content}
        </Text>

        {post.images?.length ? (
          <View className="mt-3 flex flex-row flex-wrap" style={{ gap: '8px' }}>
            {post.images.map((src) => (
              <View key={src} className="overflow-hidden rounded-lg" style={{ width: '31%' }}>
                <SmartImage
                  src={src}
                  className="h-24 w-full"
                  mode="aspectFill"
                  onPreview={() => Taro.previewImage({ urls: post.images, current: src })}
                  placeholderClass="bg-[#F1EFEC]"
                />
              </View>
            ))}
          </View>
        ) : null}

        {/* 需求信息 */}
        {mode === 'need' ? (
          <View className="mt-3 rounded-lg bg-[#FAF9F7] p-3">
            <View className="flex flex-row flex-wrap items-center" style={{ gap: '8px' }}>
              {post.need.category ? (
                <View className="rounded bg-[#FFF7ED] px-2 py-1">
                  <Text className="block text-xs text-[#B45309]">{post.need.category}</Text>
                </View>
              ) : null}
              {post.need.budget ? (
                <Text className="block text-xs text-[#78716C]">预算 {post.need.budget}</Text>
              ) : null}
              {post.need.deadline ? (
                <Text className="block text-xs text-[#78716C]">期望 {post.need.deadline}</Text>
              ) : null}
              <View className="rounded bg-white px-2 py-1">
                <Text className="block text-xs text-[#78716C]">
                  {post.status === 'resolved' ? '已解决' : '待回应'}
                </Text>
              </View>
            </View>
            {post.isMine ? (
              <View
                className="mt-3 flex flex-row items-center justify-center rounded-md bg-white py-2"
                style={{ border: '1px solid rgba(41,37,36,0.12)' }}
                onClick={resolveNeed}
              >
                <CircleCheck size={16} color={post.status === 'resolved' ? '#15803D' : '#78716C'} />
                <Text className="ml-1 block text-sm text-[#292524]">
                  {post.status === 'resolved' ? '恢复为待回应' : '标记为已解决'}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* 商家活动 */}
        {mode === 'merchant_event' && post.activity ? (
          <View className="mt-3 overflow-hidden rounded-lg bg-[#FFF7ED]">
            {post.activity.prizeImage ? (
              <SmartImage
                src={post.activity.prizeImage}
                className="h-40 w-full"
                mode="aspectFill"
                placeholderClass="bg-[#FFE4E6]"
              />
            ) : (
              <View
                className="flex h-40 w-full items-center justify-center"
                style={{ background: 'linear-gradient(135deg, #FFE4E6 0%, #FECDD3 100%)' }}
              >
                <Gift size={44} color="#E11D48" />
              </View>
            )}
            <View className="p-3">
              <Text className="block text-sm font-medium text-[#292524]">
                {post.activity.prizeName || post.activity.title || '免单活动'}
              </Text>
              <View className="mt-1 flex flex-row items-center">
                <View className="mr-1 rounded bg-[#FF4757] px-1 py-1">
                  <Text className="block text-xs leading-none text-white">抽免单</Text>
                </View>
                <Text className="block text-xs text-[#78716C]">
                  {post.activity.endTime ? '活动进行中' : '下单即可参与'}
                </Text>
              </View>
              {post.merchant ? (
                <View className="mt-2 flex flex-row items-center">
                  <MapPin size={12} color="#A29E9A" />
                  <Text className="ml-1 block text-xs text-[#A29E9A]">
                    {post.merchant.name}
                    {post.merchant.address ? ` · ${post.merchant.address}` : ''}
                  </Text>
                </View>
              ) : null}
              <View
                className="mt-3 flex flex-row items-center justify-center rounded-md bg-[#FF4757] py-2"
                onClick={openActivity}
              >
                <Text className="block text-sm font-medium text-white">去店里参与免单</Text>
              </View>
            </View>
          </View>
        ) : null}

        {/* 互动统计 */}
        <View className="mt-3 flex flex-row items-center">
          <View className="mr-5 flex flex-row items-center" onClick={toggleLike}>
            <Heart size={18} color={post.liked ? '#FF4757' : '#78716C'} strokeWidth={1.5} />
            <Text className="ml-1 block text-xs text-[#78716C]">{post.likeCount || '赞'}</Text>
          </View>
          <View className="mr-5 flex flex-row items-center">
            <MessageCircle size={18} color="#78716C" strokeWidth={1.5} />
            <Text className="ml-1 block text-xs text-[#78716C]">{post.commentCount || '评论'}</Text>
          </View>
          <View className="flex flex-row items-center">
            <Share2 size={18} color="#A29E9A" strokeWidth={1.5} />
          </View>
          <View className="flex flex-1 flex-row justify-end">
            <Text
              className="block text-xs text-[#A29E9A]"
              onClick={() =>
                Taro.navigateTo({ url: `/pages/community/thread/index?postId=${post.id}` })
              }
            >
              查看全部讨论
            </Text>
          </View>
        </View>
      </View>

      {/* 讨论区 */}
      <View className="mt-2 bg-white px-4 py-4">
        <Text className="block text-sm font-medium text-[#292524]">讨论 {comments.length ? `(${comments.length})` : ''}</Text>
        {rootComments.length === 0 ? (
          <View className="py-6">
            <Text className="block text-center text-sm text-[#A29E9A]">还没有人说话，来当第一个邻居</Text>
          </View>
        ) : (
          <View className="mt-2">
            {rootComments.map((item) => {
              const replies = repliesOf(item.id);
              return (
                <View key={item.id} className="mt-3 flex flex-row">
                  <Avatar src={item.author.avatar} name={item.author.name} size={32} />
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
                    <View className="mt-1 flex flex-row items-center">
                      <Text
                        className="block text-xs text-[#78716C]"
                        onClick={() => {
                          setReplyTo(item);
                          Taro.showToast({ title: `回复 ${item.author.name}`, icon: 'none' });
                        }}
                      >
                        回复
                      </Text>
                    </View>
                    {replies.map((reply) => (
                      <View key={reply.id} className="mt-2 rounded-lg bg-[#FAF9F7] p-2">
                        <Text className="block text-xs font-medium text-[#292524]">{reply.author.name}</Text>
                        <Text className="mt-1 block text-sm text-[#292524]">{reply.content}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* 底部输入 */}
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
        {replyTo ? (
          <View className="mr-2 flex flex-row items-center rounded bg-[#F1EFEC] px-2 py-1" onClick={() => setReplyTo(null)}>
            <ArrowLeft size={12} color="#78716C" />
            <Text className="ml-1 block text-xs text-[#78716C]">{replyTo.author.name}</Text>
          </View>
        ) : null}
        <View className="flex-1">
          <Input
            className="rounded-full border-0 bg-[#FAF9F7]"
            placeholder={replyTo ? `回复 ${replyTo.author.name}` : '说点什么…'}
            value={draft}
            onInput={(e) => setDraft(e.detail.value)}
            onConfirm={submitComment}
          />
        </View>
        <View id="community-comment-send" className="ml-2 flex h-10 w-10 flex-row items-center justify-center" onClick={submitComment}>
          <Send size={20} color={draft.trim() ? '#FF4757' : '#A29E9A'} strokeWidth={1.5} />
        </View>
      </View>
    </View>
  );
}
