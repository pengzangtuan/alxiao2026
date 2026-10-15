export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '奖励明细', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '奖励明细', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
