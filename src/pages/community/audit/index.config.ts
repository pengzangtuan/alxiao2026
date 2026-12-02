export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationBarTitleText: '社区内容审核' })
  : { navigationBarTitleText: '社区内容审核' }
