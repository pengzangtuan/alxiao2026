export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '我的发布' })
  : { navigationBarTitleText: '我的发布' };
