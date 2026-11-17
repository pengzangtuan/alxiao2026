export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '组队摇券',
      // 微信/抖音必须显式开启，否则转发使用页面默认 URL（不带队伍邀请码）
      enableShareAppMessage: true,
      enableShareTimeline: true,
    })
  : {
      navigationBarTitleText: '组队摇券',
      enableShareAppMessage: true,
      enableShareTimeline: true,
    }
