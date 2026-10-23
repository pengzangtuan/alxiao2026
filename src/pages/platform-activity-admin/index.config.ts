export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '平台活动运营', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '平台活动运营', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
