import { useRouter } from '@tarojs/taro';
import { PostEditor } from '@/components/community/post-editor';

export default function EditorNeedPage() {
  const router = useRouter();
  const id = router.params?.id ? String(router.params.id) : '';
  return <PostEditor type="need" postId={id || undefined} />;
}
