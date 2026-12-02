export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '发免单活动' })
  : { navigationBarTitleText: '发免单活动' };
