export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '带货合伙人',
      navigationBarBackgroundColor: '#12101F',
      navigationBarTextStyle: 'white',
      backgroundColor: '#12101F',
      enableShareAppMessage: true,
      enableShareTimeline: true
    })
  : {
      navigationBarTitleText: '带货合伙人',
      navigationBarBackgroundColor: '#12101F',
      navigationBarTextStyle: 'white',
      backgroundColor: '#12101F',
      enableShareAppMessage: true,
      enableShareTimeline: true
    }
