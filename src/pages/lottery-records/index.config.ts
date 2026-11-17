export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '领券记录',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    })
  : {
      navigationBarTitleText: '领券记录',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    }
