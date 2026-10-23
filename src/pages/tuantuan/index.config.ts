export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '游戏大厅',
      navigationStyle: 'custom',
      enableShareAppMessage: true,
      enableShareTimeline: true
    })
  : {
      navigationBarTitleText: '游戏大厅',
      navigationStyle: 'custom',
      enableShareAppMessage: true,
      enableShareTimeline: true
    }
