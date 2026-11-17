export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '附近热点',
      navigationBarBackgroundColor: '#FFF3F4',
      navigationBarTextStyle: 'black',
      backgroundColor: '#FFF3F4',
    })
  : {
      navigationBarTitleText: '附近热点',
      navigationBarBackgroundColor: '#FFF3F4',
      navigationBarTextStyle: 'black',
      backgroundColor: '#FFF3F4',
    }
