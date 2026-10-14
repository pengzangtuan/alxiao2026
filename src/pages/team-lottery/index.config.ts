export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '组队抽盲盒',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    })
  : {
      navigationBarTitleText: '组队抽盲盒',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    }
