import { useRouter } from '@tarojs/taro';
import { View, Text } from '@tarojs/components';
import { PostDetailView } from '@/components/community/post-detail-view';

export default function MerchantPostPage() {
  const router = useRouter();
  const id = String(router.params?.id || '');

  if (!id) {
    return (
      <View className="flex min-h-screen items-center justify-center bg-[#FAF9F7]">
        <Text className="block text-sm text-[#78716C]">缺少内容参数</Text>
      </View>
    );
  }
  return <PostDetailView postId={id} mode="merchant_event" />;
}
