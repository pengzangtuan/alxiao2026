export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '搜索邻里内容' })
  : { navigationBarTitleText: '搜索邻里内容' };
