export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '我的优惠券',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
      backgroundColor: '#F7F8FA',
    })
  : {
      navigationBarTitleText: '我的优惠券',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
      backgroundColor: '#F7F8FA',
    }
