export default typeof definePageConfig === 'function'
  ? definePageConfig({ navigationStyle: 'custom', navigationBarTitleText: '消消乐盲盒' })
  : { navigationStyle: 'custom', navigationBarTitleText: '消消乐盲盒' }
