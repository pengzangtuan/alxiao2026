export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '挑战结果', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '挑战结果', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
