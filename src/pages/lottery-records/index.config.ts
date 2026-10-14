export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '我的盲盒记录',
    })
  : { navigationBarTitleText: '我的盲盒记录' }
