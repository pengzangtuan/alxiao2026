export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '门店带货配置', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '门店带货配置', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
