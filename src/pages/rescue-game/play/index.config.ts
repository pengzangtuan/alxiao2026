export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '解救团团', navigationStyle: 'custom' })
  : { navigationBarTitleText: '解救团团', navigationStyle: 'custom' }
