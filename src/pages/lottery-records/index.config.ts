export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '我的盲盒记录',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    })
  : {
      navigationBarTitleText: '我的盲盒记录',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    }
