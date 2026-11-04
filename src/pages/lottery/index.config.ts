export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '膨胀盲盒',
      navigationBarBackgroundColor: '#FDCD96',
      navigationBarTextStyle: 'black',
      backgroundColor: '#FFE9DC',
      enableShareAppMessage: true,
      enableShareTimeline: true,
    })
  : {
      navigationBarTitleText: '膨胀盲盒',
      navigationBarBackgroundColor: '#FDCD96',
      navigationBarTextStyle: 'black',
      backgroundColor: '#FFF4EA',
      enableShareAppMessage: true,
      enableShareTimeline: true,
    }
