export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '登录',
      backgroundColor: '#FFE6EA',
      backgroundTextStyle: 'dark'
    })
  : { navigationBarTitleText: '登录', backgroundColor: '#FFE6EA', backgroundTextStyle: 'dark' }
