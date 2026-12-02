export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '互动消息' })
  : { navigationBarTitleText: '互动消息' };
