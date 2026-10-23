export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '我的奖品', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '我的奖品', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
