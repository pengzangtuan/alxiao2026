export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '组队开盲盒',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    })
  : {
      navigationBarTitleText: '组队开盲盒',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    }
