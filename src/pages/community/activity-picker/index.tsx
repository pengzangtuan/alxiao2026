import { useEffect, useState } from 'react';
import Taro from '@tarojs/taro';
import { View, Text, ScrollView } from '@tarojs/components';
import { Gift, CircleCheck } from 'lucide-react-taro';
import { Button } from '@/components/ui/button';
import { SmartImage } from '@/components/smart-image';
import { CommunityApi, CommunityActivityRef } from '@/lib/community-api';

export default function ActivityPickerPage() {
  const [activities, setActivities] = useState<CommunityActivityRef[]>([]);
  const [selected, setSelected] = useState<CommunityActivityRef | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    CommunityApi.publishOptions()
      .then((res) => setActivities((res.activities || []).filter((item) => item.status === 'active')))
      .catch((err) => Taro.showToast({ title: err?.message || '加载失败', icon: 'none' }))
      .finally(() => setLoading(false));
  }, []);

  const confirm = () => {
    if (!selected) {
      Taro.showToast({ title: '请选择一个活动', icon: 'none' });
      return;
    }
    Taro.setStorageSync('community_picked_activity', {
      id: selected.id,
      title: selected.title,
      prizeName: selected.prizeName,
    });
    Taro.navigateBack();
  };

  return (
    <View className="min-h-screen bg-[#FAF9F7] pb-24">
      <View className="bg-white px-4 pb-4 pt-4">
        <Text className="block text-xl font-semibold text-[#292524]">关联免单活动</Text>
        <Text className="mt-1 block text-xs text-[#A29E9A]">只展示本店正在进行的活动，发布后用户可直接参与</Text>
      </View>
      <ScrollView scrollY style={{ height: 'calc(100vh - 140px)' }}>
        <View className="p-4">
          {loading ? (
            <Text className="block text-sm text-[#78716C]">加载中…</Text>
          ) : activities.length === 0 ? (
            <View className="rounded-xl bg-white px-6 py-12">
              <Text className="block text-center text-sm text-[#78716C]">本店还没有正在进行的活动</Text>
              <Text className="mt-2 block text-center text-xs leading-relaxed text-[#A29E9A]">
                先在营销配置里创建并开启活动，再回来发布
              </Text>
            </View>
          ) : (
            activities.map((item) => {
              const active = selected?.id === item.id;
              return (
                <View
                  key={item.id}
                  className="mb-3 flex flex-row items-center rounded-xl bg-white p-4"
                  style={{ border: active ? '1px solid #FF4757' : '1px solid transparent' }}
                  onClick={() => setSelected(item)}
                >
                  {item.prizeImage ? (
                    <SmartImage src={item.prizeImage} className="mr-3 h-14 w-14 rounded-lg" mode="aspectFill" />
                  ) : (
                    <View className="mr-3 flex h-14 w-14 items-center justify-center rounded-lg bg-[#FFF1F2]">
                      <Gift size={22} color="#FF4757" />
                    </View>
                  )}
                  <View className="flex flex-1 flex-col">
                    <Text className="block text-sm font-medium text-[#292524]">{item.title}</Text>
                    <Text className="mt-1 block text-xs text-[#78716C]">
                      {item.prizeName ? `奖品：${item.prizeName}` : '免单活动'} · 进行中
                    </Text>
                  </View>
                  <View
                    className="ml-2 flex h-5 w-5 items-center justify-center rounded-full"
                    style={{ border: active ? '1px solid #FF4757' : '1px solid #D6D3D1' }}
                  >
                    {active ? <CircleCheck size={18} color="#FF4757" /> : null}
                  </View>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>
      <View
        style={{
          position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 100,
          padding: '12px 16px', backgroundColor: '#FFFFFF', borderTop: '1px solid #F1EFEC',
        }}
      >
        <Button className="w-full rounded-md bg-[#FF4757] text-white" disabled={!selected} onClick={confirm}>
          确认关联
        </Button>
      </View>
    </View>
  );
}
