export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '提现审核', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '提现审核', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
