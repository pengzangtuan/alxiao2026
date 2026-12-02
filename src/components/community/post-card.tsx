import { useState } from 'react';
import Taro from '@tarojs/taro';
import { View, Text } from '@tarojs/components';
import { Heart, MessageCircle, Share2, Ellipsis, Gift, MapPin, CircleCheck } from 'lucide-react-taro';
import { SmartImage } from '@/components/smart-image';
import type { CommunityPost } from '@/lib/community-api';

interface PostCardProps {
  post: CommunityPost;
  onOpen: (post: CommunityPost) => void;
  onLike: (post: CommunityPost) => void;
  onMore: (post: CommunityPost) => void;
  onAuthor: (post: CommunityPost) => void;
  onActivity?: (post: CommunityPost) => void;
}

const TYPE_LABEL: Record<string, string> = {
  topic: '话题',
  need: '需求',
  merchant_event: '活动',
};

function BuildingTag({ building, merchant }: { building?: string | null; merchant?: boolean }) {
  if (merchant) {
    return (
      <View className="ml-1 rounded bg-[#FFF1F2] px-1 py-1">
        <Text className="block text-xs leading-none text-[#E11D48]">商家</Text>
      </View>
    );
  }
  if (!building) return null;
  return (
    <View className="ml-1 rounded bg-[#F1EFEC] px-1 py-1">
      <Text className="block text-xs leading-none text-[#78716C]">{building}</Text>
    </View>
  );
}

function NineGrid({ images, onPreview }: { images: string[]; onPreview: (src: string) => void }) {
  if (!images.length) return null;
  if (images.length === 1) {
    return (
      <View className="mt-2 overflow-hidden rounded-lg">
        <SmartImage
          src={images[0]}
          className="h-44 w-full"
          mode="aspectFill"
          onPreview={onPreview}
          placeholderClass="bg-[#F1EFEC]"
        />
      </View>
    );
  }
  return (
    <View className="mt-2 flex flex-row flex-wrap" style={{ gap: '4px' }}>
      {images.slice(0, 9).map((src) => (
        <View key={src} className="overflow-hidden rounded-lg" style={{ width: '32%' }}>
          <SmartImage
            src={src}
            className="h-24 w-full"
            mode="aspectFill"
            onPreview={onPreview}
            placeholderClass="bg-[#F1EFEC]"
          />
        </View>
      ))}
    </View>
  );
}

function Avatar({ src, name }: { src?: string | null; name: string }) {
  if (src) {
    return (
      <SmartImage
        src={src}
        className="h-9 w-9 overflow-hidden rounded-full"
        mode="aspectFill"
        placeholderClass="bg-[#F1EFEC]"
      />
    );
  }
  return (
    <View className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F1EFEC]">
      <Text className="block text-sm text-[#78716C]">{name.slice(0, 1)}</Text>
    </View>
  );
}

export function PostCard({ post, onOpen, onLike, onMore, onAuthor, onActivity }: PostCardProps) {
  const isMerchantEvent = post.type === 'merchant_event';
  const isNeed = post.type === 'need';
  const [expanded, setExpanded] = useState(false);
  const canExpand = post.content.length > 72;

  return (
    <View
      className="mb-3 rounded-xl bg-white p-4"
      style={{ boxShadow: '0 1px 2px rgba(41, 37, 36, 0.04)' }}
    >
      {/* 头部：身份 + 楼栋小签 + 时间 */}
      <View className="flex flex-row items-center" onClick={() => onAuthor(post)}>
        <Avatar src={post.author.avatar} name={post.author.name} />
        <View className="ml-2 flex flex-1 flex-col">
          <View className="flex flex-row items-center">
            <Text className="block text-sm font-medium text-[#292524]">{post.author.name}</Text>
            <BuildingTag building={post.author.building} merchant={isMerchantEvent} />
            {!isMerchantEvent && post.tagName ? (
              <View className="ml-1 rounded bg-[#FFF1F2] px-1 py-1">
                <Text className="block text-xs leading-none text-[#E11D48]">{post.tagName}</Text>
              </View>
            ) : null}
            {isMerchantEvent && post.merchant ? (
              <Text className="ml-2 block text-xs text-[#A29E9A]">{post.merchant.name}</Text>
            ) : null}
          </View>
          <Text className="mt-1 block text-xs text-[#A29E9A]">{post.timeText}</Text>
        </View>
        {!isMerchantEvent ? (
          <View className="rounded bg-[#FAF9F7] px-2 py-1">
            <Text className="block text-xs leading-none text-[#78716C]">{TYPE_LABEL[post.type]}</Text>
          </View>
        ) : null}
      </View>

      {/* 正文 */}
      <View className="mt-3" onClick={() => onOpen(post)}>
        {post.title ? (
          <Text className="mb-1 block text-base font-medium text-[#292524]">{post.title}</Text>
        ) : null}
        <Text
          className={`block text-sm text-[#292524] ${canExpand && !expanded ? 'line-clamp-2' : ''}`}
          style={{ lineHeight: '24px' }}
        >
          {post.content}
        </Text>
        {canExpand ? (
          <View
            className="mt-1 self-start"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((value) => !value);
            }}
          >
            <Text className="block text-xs text-[#78716C]">{expanded ? '收起' : '展开'}</Text>
          </View>
        ) : null}
      </View>

      {/* 需求附加信息 */}
      {isNeed ? (
        <View className="mt-2 flex flex-row flex-wrap items-center" style={{ gap: '8px' }}>
          {post.need.category ? (
            <View className="rounded bg-[#FFF7ED] px-2 py-1">
              <Text className="block text-xs text-[#B45309]">{post.need.category}</Text>
            </View>
          ) : null}
          {post.need.budget ? (
            <Text className="block text-xs text-[#78716C]">预算 {post.need.budget}</Text>
          ) : null}
          {post.need.deadline ? (
            <Text className="block text-xs text-[#78716C]">{post.need.deadline}</Text>
          ) : null}
          <View className="rounded bg-[#F1EFEC] px-2 py-1">
            <Text className="block text-xs text-[#78716C]">
              {post.status === 'resolved' ? '已解决' : '待回应'}
            </Text>
          </View>
        </View>
      ) : null}

      {/* 图片 */}
      {post.images?.length ? (
        <NineGrid
          images={post.images}
          onPreview={(src) => Taro.previewImage({ urls: post.images, current: src })}
        />
      ) : null}

      {/* 商家活动卡：唯一的高饱和焦点 */}
      {isMerchantEvent && post.activity ? (
        <View className="mt-3 overflow-hidden rounded-lg bg-[#FFF7ED]">
          {post.activity.prizeImage ? (
            <SmartImage
              src={post.activity.prizeImage}
              className="h-36 w-full"
              mode="aspectFill"
              placeholderClass="bg-[#FFE4E6]"
            />
          ) : (
            <View
              className="flex h-36 w-full items-center justify-center"
              style={{ background: 'linear-gradient(135deg, #FFE4E6 0%, #FECDD3 100%)' }}
            >
              <Gift size={40} color="#E11D48" />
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
              {post.merchant?.address ? (
                <View className="ml-2 flex flex-row items-center">
                  <MapPin size={12} color="#A29E9A" />
                  <Text className="ml-1 block text-xs text-[#A29E9A]">{post.merchant.address}</Text>
                </View>
              ) : null}
            </View>
            <View className="mt-2 flex flex-row items-center">
              <View
                className="flex flex-1 items-center justify-center rounded-md bg-[#FF4757] py-2"
                onClick={() => (onActivity ? onActivity(post) : onOpen(post))}
              >
                <Text className="block text-sm font-medium text-white">参与免单</Text>
              </View>
              <View
                className="ml-2 flex items-center justify-center rounded-md bg-white py-2"
                style={{ width: '96px', border: '1px solid rgba(41,37,36,0.12)' }}
                onClick={() => onOpen(post)}
              >
                <Text className="block text-sm text-[#292524]">看看详情</Text>
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {/* 互动行 */}
      <View className="mt-3 flex flex-row items-center" style={{ height: '24px' }}>
        <View className="mr-5 flex flex-row items-center" onClick={() => onLike(post)}>
          <Heart size={18} color={post.liked ? '#FF4757' : '#78716C'} strokeWidth={1.5} />
          <Text className="ml-1 block text-xs text-[#78716C]">{post.likeCount || '赞'}</Text>
        </View>
        <View className="mr-5 flex flex-row items-center" onClick={() => onOpen(post)}>
          <MessageCircle size={18} color="#78716C" strokeWidth={1.5} />
          <Text className="ml-1 block text-xs text-[#78716C]">{post.commentCount || '评论'}</Text>
        </View>
        {post.status === 'resolved' && isNeed ? (
          <View className="mr-5 flex flex-row items-center">
            <CircleCheck size={16} color="#15803D" strokeWidth={1.5} />
            <Text className="ml-1 block text-xs text-[#15803D]">已解决</Text>
          </View>
        ) : null}
        <View className="flex flex-1 flex-row items-center justify-end">
          <View
            onClick={() =>
              Taro.showShareMenu({ withShareTicket: true }).catch(() => undefined)
            }
          >
            <Share2 size={18} color="#A29E9A" strokeWidth={1.5} />
          </View>
          <View className="ml-4" onClick={() => onMore(post)}>
            <Ellipsis size={18} color="#A29E9A" strokeWidth={1.5} />
          </View>
        </View>
      </View>
    </View>
  );
}
