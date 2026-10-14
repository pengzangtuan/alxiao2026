export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '邀请好友组队',
      enableShareAppMessage: true,
    })
  : {
      navigationBarTitleText: '邀请好友组队',
      enableShareAppMessage: true,
    }
