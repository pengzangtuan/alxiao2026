export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '抽奖记录',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    })
  : {
      navigationBarTitleText: '抽奖记录',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
    }
