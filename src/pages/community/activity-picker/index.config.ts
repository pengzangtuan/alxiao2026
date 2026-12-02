export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '选择活动' })
  : { navigationBarTitleText: '选择活动' };
