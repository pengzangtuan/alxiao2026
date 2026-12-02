export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '发需求' })
  : { navigationBarTitleText: '发需求' };
