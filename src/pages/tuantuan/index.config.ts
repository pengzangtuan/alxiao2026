export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '游戏大厅',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
      enableShareAppMessage: true,
      enableShareTimeline: true
    })
  : {
      navigationBarTitleText: '游戏大厅',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
      enableShareAppMessage: true,
      enableShareTimeline: true
    }
