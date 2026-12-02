import { useRouter } from '@tarojs/taro';
import { PostEditor } from '@/components/community/post-editor';

export default function EditorTopicPage() {
  const router = useRouter();
  const id = router.params?.id ? String(router.params.id) : '';
  return <PostEditor type="topic" postId={id || undefined} />;
}
