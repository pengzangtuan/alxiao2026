export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '组队摇券',
      // 导航栏与页面暖米色主体（CREAM #FBF3E3）同色融合，深色标题文字保证可读性，避免全局红顶栏与米色页面硬切
      navigationBarBackgroundColor: '#FBF3E3',
      navigationBarTextStyle: 'black',
      backgroundColor: '#FBF3E3',
      // 微信/抖音必须显式开启，否则转发使用页面默认 URL（不带队伍邀请码）
      enableShareAppMessage: true,
      enableShareTimeline: true,
    })
  : {
      navigationBarTitleText: '组队摇券',
      navigationBarBackgroundColor: '#FBF3E3',
      navigationBarTextStyle: 'black',
      backgroundColor: '#FBF3E3',
      enableShareAppMessage: true,
      enableShareTimeline: true,
    }
