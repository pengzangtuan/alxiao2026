import { useEffect, useRef, useState } from 'react';
import Taro, { useDidShow } from '@tarojs/taro';
import { View, Text, Image } from '@tarojs/components';
import { Plus, X, Gift } from 'lucide-react-taro';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { CommunityApi, CommunityPost, CommunityPostType, CommunityTag } from '@/lib/community-api';
import {
  chooseImageH5,
  ensurePrivacyAuthorized,
  isMiniAppEnv,
  uploadLocalImage,
} from '@/lib/upload-image';

interface PostEditorProps {
  type: CommunityPostType;
  post?: CommunityPost | null;
  postId?: string;
}

interface PickedActivity {
  id: string;
  title: string;
  prizeName: string;
}

const TYPE_TITLE: Record<CommunityPostType, string> = {
  topic: '发话题',
  need: '发需求',
  merchant_event: '发免单活动',
};

const PLACEHOLDER: Record<CommunityPostType, string> = {
  topic: '小区里发生了什么，说说看',
  need: '需要邻居帮什么忙，说清楚一点',
  merchant_event: '简单介绍这次活动和奖品',
};

const NEED_CATEGORIES = ['求推荐', '求帮带', '二手转让', '拼车同行', '其他'];

export function PostEditor({ type, post: initialPost, postId }: PostEditorProps) {
  const [post, setPost] = useState<CommunityPost | null>(initialPost || null);
  const [title, setTitle] = useState(initialPost?.title || '');
  const [content, setContent] = useState(initialPost?.content || '');
  const [images, setImages] = useState<string[]>(initialPost?.images || []);
  const [needCategory, setNeedCategory] = useState(initialPost?.need?.category || '');
  const [needBudget, setNeedBudget] = useState(initialPost?.need?.budget || '');
  const [needDeadline, setNeedDeadline] = useState(initialPost?.need?.deadline || '');
  const [activity, setActivity] = useState<PickedActivity | null>(
    initialPost?.activity
      ? { id: initialPost.activity.id, title: initialPost.activity.title, prizeName: initialPost.activity.prizeName }
      : null,
  );
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [draftTip, setDraftTip] = useState('');
  const draftRequestRef = useRef<Promise<void> | null>(null);
  const [tags, setTags] = useState<CommunityTag[]>([]);
  const [selectedTag, setSelectedTag] = useState(initialPost?.tagName || '');
  const [customTag, setCustomTag] = useState('');
  const [customMode, setCustomMode] = useState(false);

  const editing = !!post;
  const isMerchantEvent = type === 'merchant_event';

  // 编辑模式：按 ID 加载原始内容
  useEffect(() => {
    if (!postId || initialPost) return;
    CommunityApi.detail(postId)
      .then((detail) => {
        setPost(detail);
        setTitle(detail.title || '');
        setContent(detail.content || '');
        setImages(detail.images || []);
        setNeedCategory(detail.need?.category || '');
        setNeedBudget(detail.need?.budget || '');
        setNeedDeadline(detail.need?.deadline || '');
        if (detail.activity) {
          setActivity({
            id: detail.activity.id,
            title: detail.activity.title,
            prizeName: detail.activity.prizeName,
          });
        }
      })
      .catch((err) => Taro.showToast({ title: err?.message || '内容加载失败', icon: 'none' }));
  }, [postId, initialPost]);

  // 草稿恢复（仅新建时）
  useEffect(() => {
    if (editing || postId) return;
    CommunityApi.getDraft(type)
      .then((res) => {
        const payload = res.draft?.payload || {};
        if (payload.content || payload.title) {
          setTitle(String(payload.title || ''));
          setContent(String(payload.content || ''));
          setImages(Array.isArray(payload.images) ? payload.images : []);
          setNeedCategory(String(payload.needCategory || ''));
          setNeedBudget(String(payload.needBudget || ''));
          setNeedDeadline(String(payload.needDeadline || ''));
          setSelectedTag(String(payload.tagName || ''));
          setDraftTip(`已恢复 ${res.draft?.timeText || ''} 的草稿`);
        }
      })
      .catch(() => undefined);
  }, [editing, postId, type]);

  // 加载现有标签池（话题/需求），发布时可直接选择或交给系统智能归类
  useEffect(() => {
    if (isMerchantEvent) return;
    CommunityApi.tags(type === 'need' ? 'need' : 'topic')
      .then((res) => setTags(res.tags || []))
      .catch(() => undefined);
  }, [isMerchantEvent, type]);

  // 从活动选择页返回后接收选中的活动
  useDidShow(() => {
    if (!isMerchantEvent) return;
    const picked = Taro.getStorageSync('community_picked_activity');
    if (picked && picked.id) {
      setActivity({ id: picked.id, title: picked.title || '', prizeName: picked.prizeName || '' });
      Taro.removeStorageSync('community_picked_activity');
    }
  });

  const saveDraft = () => {
    if (editing || submitting) return Promise.resolve();
    if (!content.trim() && !title.trim()) return Promise.resolve();
    const request = CommunityApi.saveDraft(type, {
        title,
        content,
        images,
        needCategory,
        needBudget,
        needDeadline,
        tagName: customMode ? customTag.trim() : selectedTag,
        activityId: activity?.id,
      }).then(() => undefined).catch(() => undefined);
    draftRequestRef.current = request;
    return request;
  };

  const pickImages = async () => {
    if (images.length >= 9) {
      Taro.showToast({ title: '最多 9 张图片', icon: 'none' });
      return;
    }
    setUploading(true);
    try {
      if (isMiniAppEnv()) {
        await ensurePrivacyAuthorized();
        const res = await Taro.chooseImage({ count: 9 - images.length, sizeType: ['compressed'] });
        const paths = res.tempFilePaths || [];
        for (const path of paths) {
          const url = await uploadLocalImage(path);
          if (url) setImages((prev) => [...prev, url].slice(0, 9));
        }
      } else {
        const picked = await chooseImageH5();
        if (picked) {
          const url = await uploadLocalImage(picked.localUrl, picked.file);
          if (url) setImages((prev) => [...prev, url].slice(0, 9));
        }
      }
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '图片上传失败', icon: 'none' });
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    if (submitting) return;
    if (title.trim().length < 2) {
      Taro.showToast({ title: '标题至少写 2 个字', icon: 'none' });
      return;
    }
    if (!content.trim()) {
      Taro.showToast({ title: '说点什么再发布吧', icon: 'none' });
      return;
    }
    if (isMerchantEvent && !activity?.id) {
      Taro.showToast({ title: '请选择要关联的活动', icon: 'none' });
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        type,
        title: title.trim(),
        content: content.trim(),
        images,
        needCategory,
        needBudget,
        needDeadline,
        tagName: customMode ? customTag.trim() : selectedTag,
        activityId: activity?.id,
      };
      const saved = editing && post
        ? await CommunityApi.update(post.id, payload)
        : await CommunityApi.create(payload);
      if (!editing) {
        await draftRequestRef.current;
        await CommunityApi.clearDraft(type).catch(() => undefined);
      }
      Taro.showToast({ title: editing ? '已保存' : '发布成功', icon: 'success' });
      setTimeout(() => {
        if (editing) {
          Taro.navigateBack();
        } else {
          const path =
            saved.type === 'need'
              ? '/pages/community/post-need/index'
              : saved.type === 'merchant_event'
                ? '/pages/community/post-merchant/index'
                : '/pages/community/post-topic/index';
          Taro.redirectTo({ url: `${path}?id=${saved.id}` });
        }
      }, 400);
    } catch (err: any) {
      Taro.showToast({ title: err?.message || '发布失败', icon: 'none' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View className="min-h-screen bg-[#FAF9F7] pb-24">
      {/* 标题与正文 */}
      <View className="bg-white px-4 pb-4 pt-3">
        <Input
          className="mb-2 h-12 border-0 border-b border-[#F1EFEC] bg-white px-0 text-base font-medium"
          placeholder={type === 'merchant_event' ? '活动标题（2-30 字）' : '一句话说清主题（2-30 字）'}
          value={title}
          maxlength={30}
          onInput={(e) => setTitle(e.detail.value)}
          onBlur={saveDraft}
        />
        <Textarea
          className="min-h-32 w-full border-0 bg-white px-0 text-sm text-[#292524]"
          style={{ minHeight: '120px' }}
          placeholder={PLACEHOLDER[type]}
          value={content}
          maxlength={1200}
          onInput={(e) => setContent(e.detail.value)}
          onBlur={saveDraft}
        />
        <View className="flex flex-row justify-end">
          <Text className="block text-xs text-[#A29E9A]">{content.length}/1200</Text>
        </View>

        {/* 图片 */}
        <View className="mt-2 flex flex-row flex-wrap" style={{ gap: '8px' }}>
          {images.map((src) => (
            <View key={src} className="relative" style={{ width: '30%' }}>
              <Image src={src} className="h-24 w-full rounded-lg" mode="aspectFill" />
              <View
                className="absolute flex h-6 w-6 items-center justify-center rounded-full bg-[#292524]"
                style={{ top: '-6px', right: '-6px' }}
                onClick={() => setImages((prev) => prev.filter((item) => item !== src))}
              >
                <X size={12} color="#FFFFFF" />
              </View>
            </View>
          ))}
          {images.length < 9 ? (
            <View
              className="flex h-24 items-center justify-center rounded-lg bg-[#FAF9F7]"
              style={{ width: '30%', border: '1px dashed rgba(41,37,36,0.16)' }}
              onClick={pickImages}
            >
              <Plus size={20} color="#A29E9A" />
            </View>
          ) : null}
        </View>
        {uploading ? <Text className="mt-2 block text-xs text-[#78716C]">图片上传中…</Text> : null}
        {draftTip ? <Text className="mt-2 block text-xs text-[#A29E9A]">{draftTip}</Text> : null}
      </View>

      {/* 类型标签：可选现有标签，也可自定义，未选择时由系统智能归类 */}
      {!isMerchantEvent ? (
        <View className="mt-2 bg-white px-4 py-4">
          <View className="flex flex-row items-center justify-between">
            <Text className="block text-sm font-medium text-[#292524]">类型标签</Text>
            <Text className="block text-xs text-[#A29E9A]">不选将根据内容智能归类</Text>
          </View>
          <View className="mt-2 flex flex-row flex-wrap" style={{ gap: '8px' }}>
            {[
              { name: '自动归类', value: '' },
              ...tags.map((item) => ({ name: item.name, value: item.name })),
              { name: '自定义', value: '__custom__' },
            ].map((item) => {
              const isCustom = item.value === '__custom__';
              const active = isCustom ? customMode : !customMode && selectedTag === item.value;
              const pick = () => {
                if (isCustom) {
                  setCustomMode(true);
                  setSelectedTag('');
                  return;
                }
                setCustomMode(false);
                setCustomTag('');
                setSelectedTag(item.value);
              };
              return (
                <View
                  key={item.value || 'auto'}
                  className="rounded-full px-3 py-1"
                  style={
                    active
                      ? { backgroundColor: '#FFF1F2', borderWidth: '1px', borderStyle: 'solid', borderColor: '#FF4757' }
                      : { backgroundColor: '#FAF9F7', borderWidth: '1px', borderStyle: 'solid', borderColor: '#EFEDEA' }
                  }
                  onClick={pick}
                >
                  <Text className={"block text-xs " + (active ? "text-[#FF4757]" : "text-[#57534E]")}>{item.name}</Text>
                </View>
              );
            })}
          </View>
          {customMode ? (
            <View className="mt-3 flex flex-row items-center">
              <View className="flex-1 rounded-lg bg-[#FAF9F7] px-3 py-2">
                <Input
                  className="w-full bg-transparent text-sm"
                  placeholder="2-12 字标签，系统自动归类相近标签"
                  value={customTag}
                  maxlength={12}
                  onInput={(e) => setCustomTag(e.detail.value)}
                />
              </View>
              <Button
                className="ml-2 rounded-md bg-[#FF4757] px-4 text-sm text-white"
                onClick={() => {
                  const name = customTag.trim();
                  if (!name) {
                    Taro.showToast({ title: '请输入标签名称', icon: 'none' });
                    return;
                  }
                  setSelectedTag(name);
                  setCustomMode(false);
                }}
              >
                确定
              </Button>
            </View>
          ) : null}
        </View>
      ) : null}
      {/* 需求附加信息 */}
      {type === 'need' ? (
        <View className="mt-2 bg-white px-4 py-4">
          <Text className="block text-sm font-medium text-[#292524]">需要什么帮助</Text>
          <View className="mt-2 flex flex-row flex-wrap" style={{ gap: '8px' }}>
            {NEED_CATEGORIES.map((item) => (
              <View
                key={item}
                className="rounded-md px-3 py-2"
                style={{
                  backgroundColor: needCategory === item ? '#FFF1F2' : '#FAF9F7',
                  border: needCategory === item ? '1px solid #FF4757' : '1px solid transparent',
                }}
                onClick={() => setNeedCategory(item)}
              >
                <Text
                  className="block text-sm"
                  style={{ color: needCategory === item ? '#E11D48' : '#78716C' }}
                >
                  {item}
                </Text>
              </View>
            ))}
          </View>
          <View className="mt-3 flex flex-row items-center">
            <Text className="mr-2 block text-sm text-[#78716C]">预算</Text>
            <Input
              className="flex-1 border-0 bg-[#FAF9F7]"
              placeholder="例如 50-100 元"
              value={needBudget}
              onInput={(e) => setNeedBudget(e.detail.value)}
              onBlur={saveDraft}
            />
          </View>
          <View className="mt-3 flex flex-row items-center">
            <Text className="mr-2 block text-sm text-[#78716C]">期望时间</Text>
            <Input
              className="flex-1 border-0 bg-[#FAF9F7]"
              placeholder="例如 今晚、周末"
              value={needDeadline}
              onInput={(e) => setNeedDeadline(e.detail.value)}
              onBlur={saveDraft}
            />
          </View>
        </View>
      ) : null}

      {/* 商家活动关联 */}
      {isMerchantEvent ? (
        <View className="mt-2 bg-white px-4 py-4">
          <Text className="block text-sm font-medium text-[#292524]">关联本店活动</Text>
          <View
            className="mt-2 flex flex-row items-center rounded-lg bg-[#FFF7ED] px-3 py-3"
            onClick={() => Taro.navigateTo({ url: '/pages/community/activity-picker/index' })}
          >
            <Gift size={18} color="#E11D48" />
            <View className="ml-2 flex flex-1 flex-col">
              <Text className="block text-sm text-[#292524]">
                {activity ? activity.title || '已选择活动' : '选择要关联的活动'}
              </Text>
              {activity?.prizeName ? (
                <Text className="mt-1 block text-xs text-[#78716C]">奖品：{activity.prizeName}</Text>
              ) : null}
            </View>
            <Text className="block text-xs text-[#E11D48]">选择</Text>
          </View>
        </View>
      ) : null}

      {/* 底部操作 */}
      <View
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          padding: '12px 16px',
          backgroundColor: '#FFFFFF',
          borderTop: '1px solid rgba(41,37,36,0.08)',
          zIndex: 100,
        }}
      >
        <View className="mr-3 flex flex-col" onClick={saveDraft}>
          <Text className="block text-sm text-[#78716C]">保存草稿</Text>
        </View>
        <View className="flex flex-1 flex-row justify-end">
          <Button
            className="rounded-md bg-[#FF4757] px-6 text-white"
            disabled={submitting}
            onClick={submit}
          >
            {submitting ? '提交中…' : editing ? '保存' : '发布'}
          </Button>
        </View>
      </View>
    </View>
  );
}

export const COMMUNITY_EDITOR_TITLE = TYPE_TITLE;
