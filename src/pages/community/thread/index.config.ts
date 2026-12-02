export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '讨论' })
  : { navigationBarTitleText: '讨论' };
