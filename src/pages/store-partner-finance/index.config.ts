export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '财务打款', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '财务打款', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
