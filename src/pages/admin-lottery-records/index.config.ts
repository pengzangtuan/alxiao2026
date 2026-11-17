export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '领券记录' })
  : { navigationBarTitleText: '领券记录' }
