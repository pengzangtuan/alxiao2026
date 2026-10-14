export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '喊人来开盒',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
      enableShareAppMessage: true,
    })
  : {
      navigationBarTitleText: '喊人来开盒',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
      enableShareAppMessage: true,
    }
