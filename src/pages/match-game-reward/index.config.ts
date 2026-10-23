export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '领取奖品', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '领取奖品', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
