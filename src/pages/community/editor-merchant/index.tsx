import { useRouter } from '@tarojs/taro';
import { PostEditor } from '@/components/community/post-editor';

export default function EditorMerchantPage() {
  const router = useRouter();
  const id = router.params?.id ? String(router.params.id) : '';
  return <PostEditor type="merchant_event" postId={id || undefined} />;
}
