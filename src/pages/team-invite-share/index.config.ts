export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '喊人来开盒',
      enableShareAppMessage: true,
    })
  : {
      navigationBarTitleText: '喊人来开盒',
      enableShareAppMessage: true,
    }
