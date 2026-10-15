export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '带货合伙人',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
      backgroundColor: '#FAF7F2',
      enableShareAppMessage: true,
      enableShareTimeline: true
    })
  : {
      navigationBarTitleText: '带货合伙人',
      navigationBarBackgroundColor: '#FF4757',
      navigationBarTextStyle: 'white',
      backgroundColor: '#FAF7F2',
      enableShareAppMessage: true,
      enableShareTimeline: true
    }
