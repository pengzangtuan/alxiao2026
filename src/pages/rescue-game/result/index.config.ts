export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '对局结算', navigationStyle: 'custom' })
  : { navigationBarTitleText: '对局结算', navigationStyle: 'custom' }
