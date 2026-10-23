export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '消消乐活动管理', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' })
  : { navigationBarTitleText: '消消乐活动管理', navigationBarBackgroundColor: '#FF4757', navigationBarTextStyle: 'white' }
