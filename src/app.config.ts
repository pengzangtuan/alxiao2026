export default defineAppConfig({
  pages: [
    // ===== 主包：TabBar 页 + 用户主流程页（分享/扫码入口）=====
    'pages/index/index',
    'pages/tuantuan/index',
    'pages/user-center/index',
    'pages/login/index',
    'pages/merchant/index',
    'pages/package-detail/index',
    'pages/lottery/index',
    'pages/store-partner/index',
    'pages/team-lottery/index',
    'pages/team-invite-share/index',
    'pages/team-coupon/index'
  ],
  subPackages: [
    // ===== 分包：旧版首页（改版前完整保留，后台备用版本，默认不进入）=====
    { root: 'pages/legacy-home', pages: ['index'] },
    // ===== 分包：邻里生活圈（社区动态/发布/消息）=====
    {
      root: 'pages/community',
      pages: [
        'post-topic/index',
        'post-need/index',
        'post-merchant/index',
        'thread/index',
        'editor-topic/index',
        'editor-need/index',
        'editor-merchant/index',
        'activity-picker/index',
        'profile/index',
        'my-posts/index',
        'notifications/index',
        'search/index',
        'audit/index'
      ]
    },
    // ===== 分包：用户服务（低频次级页面，控制主包体积）=====
    { root: 'pages/profile-edit', pages: ['index'] },
    { root: 'pages/notification-center', pages: ['index'] },
    { root: 'pages/lottery-records', pages: ['index'] },
    { root: 'pages/agreement', pages: ['index'] },
    { root: 'pages/privacy', pages: ['index'] },
    { root: 'pages/order-details', pages: ['index'] },
    { root: 'pages/refund-apply', pages: ['index'] },
    { root: 'pages/coupons', pages: ['index'] },
    { root: 'pages/distribution', pages: ['index'] },
    { root: 'pages/store-partner-rewards', pages: ['index'] },
    { root: 'pages/store-partner-withdraw', pages: ['index'] },
    { root: 'pages/store-partner-config', pages: ['index'] },
    // ===== 分包：订单服务（订单列表/详情，非分享入口）=====
    { root: 'pages/order-list', pages: ['index'] },
    { root: 'pages/order-detail', pages: ['index'] },
    // ===== 分包：组队摇券门店配置 =====
    { root: 'pages/team-coupon-config', pages: ['index'] },
    // ===== 分包：消消乐活动（C 端 + 商家端） =====
    {
      root: 'pages/match-game',
      pages: ['lobby/index', 'play/index', 'result/index', 'records/index', 'assist/index'],
    },
    { root: 'pages/merchant-game', pages: ['index'] },
    // ===== 分包：解救团团实时防守游戏 =====
    { root: 'pages/rescue-game', pages: ['index/index', 'play/index', 'result/index'] },
    // ===== 分包：后台管理页 =====
    { root: 'pages/admin', pages: ['index'] },
    { root: 'pages/package-admin', pages: ['index'] },
    { root: 'pages/merchant-admin', pages: ['index'] },
    { root: 'pages/merchant-qualification', pages: ['index'] },
    { root: 'pages/verification', pages: ['index'] },
    { root: 'pages/product-manage', pages: ['index'] },
    { root: 'pages/prize-manage', pages: ['index'] },
    { root: 'pages/lottery-settings', pages: ['index'] },
    { root: 'pages/admin-lottery-records', pages: ['index'] },
    { root: 'pages/admin-orders', pages: ['index'] },
    { root: 'pages/package-settlement-config', pages: ['index'] },
    { root: 'pages/merchant-balance', pages: ['index'] },
    { root: 'pages/settlement-records', pages: ['index'] },
    { root: 'pages/withdrawal-review', pages: ['index'] },
    { root: 'pages/notify-template-config', pages: ['index'] },
    { root: 'pages/wechat-config', pages: ['index'] },
    { root: 'pages/platform-commission', pages: ['index'] },
    { root: 'pages/merchant-activity', pages: ['index'] },
    { root: 'pages/platform-marketing', pages: ['index', 'match-game/index', 'rescue/index'] },
    { root: 'pages/customer-service-admin', pages: ['index'] },
    { root: 'pages/merchant-marketing', pages: ['index'] },
    { root: 'pages/marketing-config', pages: ['index'] },
    // ===== 分包：门店带货合伙人后台（商家/平台管理/平台财务）=====
    { root: 'pages/store-partner-audit', pages: ['index'] },
    { root: 'pages/store-partner-finance', pages: ['index'] },
    // ===== 分包：果园模块 =====
    { root: 'pages/orchard', pages: ['index'] },
    { root: 'pages/orchard-tasks', pages: ['index'] },
    { root: 'pages/orchard-coupons', pages: ['index'] },
    { root: 'pages/orchard-me', pages: ['index'] },
    { root: 'pages/orchard-points', pages: ['index'] },
    { root: 'pages/orchard-exchange', pages: ['index'] },
    { root: 'pages/orchard-assist', pages: ['index'] },
    { root: 'pages/orchard-help', pages: ['index'] },
    { root: 'pages/orchard-admin', pages: ['index'] },
    // ===== 分包：WiFi 模块 =====
    { root: 'pages/wifi', pages: ['index'] },
    { root: 'pages/wifi-nearby', pages: ['index'] },
    // ===== 独立分包：驿站快递查询（物理隔离，不依赖主包状态/账号/请求层）=====
    { root: 'packages/station', pages: ['pages/home/index', 'pages/transition/index', 'pages/about/index', 'pages/nearby-shops/index', 'pages/admin/index'] }
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#FF4757',
    navigationBarTitleText: '膨胀团',
    navigationBarTextStyle: 'white'
  },
  tabBar: {
    custom: true,
    color: '#9CA3AF',
    selectedColor: '#FF4757',
    backgroundColor: '#ffffff',
    borderStyle: 'white',
    list: [
      {
        pagePath: 'pages/index/index',
        text: '首页',
        iconPath: './assets/tabbar/house.png',
        selectedIconPath: './assets/tabbar/house-active.png'
      },
      {
        pagePath: 'pages/tuantuan/index',
        text: '团团',
        iconPath: './assets/tabbar/tuantuan.png',
        selectedIconPath: './assets/tabbar/tuantuan-active.png'
      },
      {
        pagePath: 'pages/user-center/index',
        text: '我的',
        iconPath: './assets/tabbar/user.png',
        selectedIconPath: './assets/tabbar/user-active.png'
      }
    ]
  },
  permission: {
    'scope.userLocation': {
      desc: '用于展示您与门店的距离并提供到店导航服务'
    }
  },
  requiredPrivateInfos: ['getLocation', 'chooseLocation']
})
