export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationStyle: 'custom',
      navigationBarTitleText: '好友助力',
      backgroundColor: '#FF4757',
    })
  : {
      navigationStyle: 'custom',
      navigationBarTitleText: '好友助力',
      backgroundColor: '#FF4757',
    }
