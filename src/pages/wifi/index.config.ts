export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '一键连WiFi',
      navigationBarBackgroundColor: '#FFF3F4',
      navigationBarTextStyle: 'black',
      backgroundColor: '#FFF3F4',
    })
  : {
      navigationBarTitleText: '一键连WiFi',
      navigationBarBackgroundColor: '#FFF3F4',
      navigationBarTextStyle: 'black',
      backgroundColor: '#FFF3F4',
    }
