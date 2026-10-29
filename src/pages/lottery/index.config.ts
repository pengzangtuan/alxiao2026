export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '膨胀盲盒',
      navigationBarBackgroundColor: '#FF8A5C',
      navigationBarTextStyle: 'white',
      backgroundColor: '#FFE9DC',
      enableShareAppMessage: true,
      enableShareTimeline: true,
    })
  : {
      navigationBarTitleText: '膨胀盲盒',
      navigationBarBackgroundColor: '#FF7A5C',
      navigationBarTextStyle: 'white',
      backgroundColor: '#FFF4EA',
      enableShareAppMessage: true,
      enableShareTimeline: true,
    }
