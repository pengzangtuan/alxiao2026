export default typeof definePageConfig === 'function'
  ? definePageConfig({
      navigationBarTitleText: '我的优惠券',
      navigationBarBackgroundColor: '#FFE5EC',
      navigationBarTextStyle: 'black',
      backgroundColor: '#F7F8FA',
    })
  : {
      navigationBarTitleText: '我的优惠券',
      navigationBarBackgroundColor: '#FFE5EC',
      navigationBarTextStyle: 'black',
      backgroundColor: '#F7F8FA',
    }
