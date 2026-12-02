import { useEffect, useState } from 'react';
import Taro from '@tarojs/taro';
import { View, Text } from '@tarojs/components';
import { MessageCircle, HandHelping, Gift, ChevronRight } from 'lucide-react-taro';
import { CommunityApi } from '@/lib/community-api';

interface PublishSheetProps {
  open: boolean;
  onClose: () => void;
}

const OPTIONS = [
  { type: 'topic', title: '发话题', desc: '聊聊小区里的新鲜事', icon: MessageCircle, color: '#2563EB', bg: '#EFF6FF' },
  { type: 'need', title: '发需求', desc: '需要邻居帮个忙', icon: HandHelping, color: '#D97706', bg: '#FFFBEB' },
] as const;

export function PublishSheet({ open, onClose }: PublishSheetProps) {
  const [showMerchant, setShowMerchant] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setShowMerchant(false);
    if (!Taro.getStorageSync('auth_token')) {
      setLoading(false);
      return;
    }
    CommunityApi.publishOptions()
      .then((res) => setShowMerchant(
        res.isMerchant && res.activities.some((item) => item.status === 'active'),
      ))
      .catch(() => setShowMerchant(false))
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const go = (type: 'topic' | 'need' | 'merchant_event') => {
    if (!Taro.getStorageSync('auth_token')) {
      onClose();
      Taro.navigateTo({ url: '/pages/login/index' });
      return;
    }
    onClose();
    const route = type === 'merchant_event' ? 'merchant' : type;
    Taro.navigateTo({ url: `/pages/community/editor-${route}/index` });
  };

  return (
    <View
      className="fixed inset-0 flex items-end justify-center"
      style={{ zIndex: 1200, backgroundColor: 'rgba(0,0,0,0.4)' }}
      onClick={onClose}
    >
      <View
        className="w-full max-w-lg rounded-t-2xl bg-white pb-8 pt-3"
        onClick={(e) => e.stopPropagation()}
      >
        <View className="mx-auto h-1 w-10 rounded-full bg-[#D6D3D1]" />
        <View className="flex flex-row items-center justify-between px-5 pb-3 pt-4">
          <Text className="block text-base font-semibold text-[#292524]">分享到邻里</Text>
          <View className="px-1 py-1" onClick={onClose}>
            <Text className="block text-xl leading-none text-[#A29E9A]">×</Text>
          </View>
        </View>

        {OPTIONS.map((item) => {
          const Icon = item.icon;
          return (
            <View key={item.type} className="flex flex-row items-center px-5 py-4" onClick={() => go(item.type)}>
              <View
                className="flex h-10 w-10 items-center justify-center rounded-full"
                style={{ backgroundColor: item.bg }}
              >
                <Icon size={20} color={item.color} strokeWidth={1.5} />
              </View>
              <View className="ml-3 flex flex-1 flex-col">
                <Text className="block text-sm font-medium text-[#292524]">{item.title}</Text>
                <Text className="mt-1 block text-xs text-[#A29E9A]">{item.desc}</Text>
              </View>
              <ChevronRight size={16} color="#C7C2BE" />
            </View>
          );
        })}

        {showMerchant ? (
          <View className="flex flex-row items-center px-5 py-4" onClick={() => go('merchant_event')}>
            <View className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FFF1F2]">
              <Gift size={20} color="#FF4757" strokeWidth={1.5} />
            </View>
            <View className="ml-3 flex flex-1 flex-col">
              <Text className="block text-sm font-medium text-[#292524]">发免单活动</Text>
              <Text className="mt-1 block text-xs text-[#A29E9A]">关联本店正在进行的抽奖活动</Text>
            </View>
            <ChevronRight size={16} color="#C7C2BE" />
          </View>
        ) : loading && Taro.getStorageSync('auth_token') ? (
          <Text className="block px-5 py-3 text-xs text-[#A29E9A]">正在确认发布身份…</Text>
        ) : null}

        <Text className="mt-2 block px-5 text-center text-xs leading-relaxed text-[#C7C2BE]">
          发布即表示同意社区规范，真实友善，互帮互助
        </Text>
      </View>
    </View>
  );
}
