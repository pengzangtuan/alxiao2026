export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '发话题' })
  : { navigationBarTitleText: '发话题' };
