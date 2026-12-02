export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '邻里主页' })
  : { navigationBarTitleText: '邻里主页' };
