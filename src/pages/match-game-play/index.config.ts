export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '消消乐挑战', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '消消乐挑战', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
