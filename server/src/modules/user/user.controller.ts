import { Controller, Get, Post, Put, Param, Body, HttpCode, Query, BadRequestException } from '@nestjs/common';
import { UserService, UpdateUserBody, roleToCode, sanitizeUser } from './user.service';
import { AuthService } from '@/auth/auth.service';
import { Authenticated, Roles } from '@/auth/decorators';

@Controller('users')
export class UserController {
  constructor(
    private readonly userService: UserService,
    private readonly authService: AuthService,
  ) {}

  /** 登录成功后签发 JWT，载荷只含身份标识 */
  private signToken(user: { user_id: string; role?: string | null; merchant_id?: number | null; phone?: string | null }): string {
    return this.authService.sign({
      user_id: user.user_id,
      role: user.role,
      merchant_id: user.merchant_id ?? null,
      phone: user.phone ?? null,
    });
  }

  /** 获取或创建用户（登录时用） */
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: { user_id: string; nick_name?: string; avatar_url?: string }) {
    console.log('[UserController] login:', body.user_id);
    const user = await this.userService.getOrCreate(body.user_id, body.nick_name, body.avatar_url);
    return { code: 200, msg: 'success', data: { ...sanitizeUser(user), token: this.signToken(user) } };
  }

  /** 手机号+密码登录 */
  @Post('login/password')
  @HttpCode(200)
  async loginByPassword(@Body() body: { phone: string; password: string; nick_name?: string }) {
    console.log('[UserController] loginByPassword:', body.phone);
    const user = await this.userService.loginByPassword(body.phone, body.password, body.nick_name);
    return { code: 200, msg: 'success', data: { ...sanitizeUser(user), role_code: roleToCode(user.role), token: this.signToken(user) } };
  }

  /** 手机验证码登录 */
  @Post('login/sms')
  @HttpCode(200)
  async loginBySms(@Body() body: { phone: string; code: string; nick_name?: string }) {
    console.log('[UserController] loginBySms:', body.phone);
    const user = await this.userService.loginBySms(body.phone, body.code, body.nick_name);
    return { code: 200, msg: 'success', data: { ...sanitizeUser(user), role_code: roleToCode(user.role), token: this.signToken(user) } };
  }

  /** 管理后台：查看微信配置（AppSecret 打码回显） */
  @Roles('admin')
  @Get('admin/wechat-config')
  async getWechatConfig(@Query('admin_user_id') adminUserId: string) {
    const data = await this.userService.getWechatConfig(adminUserId || '');
    return { code: 200, msg: 'success', data };
  }

  /** 管理后台：保存微信配置 */
  @Roles('admin')
  @Post('admin/wechat-config')
  @HttpCode(200)
  async saveWechatConfig(@Body() body: { admin_user_id?: string; appid?: string; secret?: string }) {
    const data = await this.userService.updateWechatConfig(
      body?.admin_user_id || '',
      body?.appid || '',
      body?.secret || '',
    );
    return { code: 200, msg: '保存成功', data };
  }

  /** 管理后台：保存微信支付商户配置 */
  @Roles('admin')
  @Post('admin/wechat-pay-config')
  @HttpCode(200)
  async saveWechatPayConfig(@Body() body: { admin_user_id?: string } & Record<string, string>) {
    const data = await this.userService.updateWechatPayConfig(body?.admin_user_id || '', {
      mch_id: body?.mch_id || '',
      mch_serial_no: body?.mch_serial_no || '',
      private_key: body?.private_key || '',
      api_v3_key: body?.api_v3_key || '',
      pay_public_key: body?.pay_public_key || '',
      pay_public_key_id: body?.pay_public_key_id || '',
      pay_notify_url: body?.pay_notify_url || '',
    });
    return { code: 200, msg: '保存成功', data };
  }

  /** 微信授权登录：小程序端传 code（Taro.login 获取，后端换 openid）；开发态兼容直传 open_id */
  @Post('login/wechat')
  @HttpCode(200)
  async loginByWechat(@Body() body: { code?: string; open_id?: string; nick_name?: string; avatar_url?: string; phone_code?: string }) {
    let openId = body.open_id;
    if (body.code) {
      console.log('[UserController] loginByWechat: code2session');
      const session = await this.userService.code2Session(body.code);
      openId = session.openid;
    }
    if (!openId) {
      throw new BadRequestException('缺少 code 或 open_id');
    }
    // 手机号快速验证（可选）：用 phone_code 换手机号；失败不阻塞登录
    let phone: string | null = null;
    if (body.phone_code) {
      phone = await this.userService.getPhoneNumberByCode(body.phone_code);
      console.log('[UserController] loginByWechat 手机号:', phone ? '绑定成功' : '获取失败(降级为仅登录)');
    }
    console.log('[UserController] loginByWechat:', openId);
    const user = await this.userService.loginByWechat(openId, body.nick_name, body.avatar_url, phone || undefined);
    return { code: 200, msg: 'success', data: { ...sanitizeUser(user), role_code: roleToCode(user.role), token: this.signToken(user) } };
  }

  /** 已登录账号绑定微信：小程序端传 code（Taro.login 获取），绑定后可发起微信支付 */
  @Authenticated()
  @Post('bind-wechat')
  @HttpCode(200)
  async bindWechat(@Body() body: { user_id?: string; code?: string }) {
    if (!body?.user_id || !body?.code) {
      throw new BadRequestException('参数不完整：需要 user_id 和 code');
    }
    const user = await this.userService.bindWechatToUser(body.user_id, body.code);
    return { code: 200, msg: '绑定成功', data: { ...sanitizeUser(user), role_code: roleToCode(user.role) } };
  }

  /** 用户列表（管理后台，分页 + 关键词搜索） */
  @Roles('admin')
  @Get()
  async listUsers(
    @Query('page') page?: string,
    @Query('page_size') pageSize?: string,
    @Query('keyword') keyword?: string,
  ) {
    const p = Math.max(1, parseInt(page || '1', 10) || 1);
    const ps = Math.min(100, Math.max(1, parseInt(pageSize || '20', 10) || 20));
    return this.userService.listUsers(p, ps, keyword?.trim());
  }

  /**
   * 登录态校验（营销模块统一登录守卫使用）
   * 注意：必须声明在 @Get(':userId') 之前，否则会被动态路由吞掉
   */
  @Get('session/check')
  async checkSession(@Query('user_id') userId?: string) {
    console.log('[UserController] checkSession:', userId);
    const result = await this.userService.checkSession(userId);
    return { code: 200, msg: 'success', data: result };
  }

  /** 获取用户信息 */
  @Get(':userId')
  async getProfile(@Param('userId') userId: string) {
    console.log('[UserController] getProfile:', userId);
    const user = await this.userService.findByUserId(userId);
    return { code: 200, msg: 'success', data: sanitizeUser(user) };
  }

  /** 获取用户统计 */
  @Get(':userId/stats')
  async getStats(@Param('userId') userId: string) {
    console.log('[UserController] getStats:', userId);
    const stats = await this.userService.getStats(userId);
    return { code: 200, msg: 'success', data: stats };
  }

  /** 更新用户资料 */
  @Authenticated()
  @Put(':userId')
  @HttpCode(200)
  async updateProfile(@Param('userId') userId: string, @Body() body: UpdateUserBody) {
    console.log('[UserController] updateProfile:', userId, body);
    const user = await this.userService.update(userId, body);
    return { code: 200, msg: 'success', data: sanitizeUser(user) };
  }

  /** 绑定门店（商家用户） */
  @Roles('admin')
  @Post(':userId/bind-merchant')
  @HttpCode(200)
  async bindMerchant(@Param('userId') userId: string, @Body() body: { merchant_id: number; admin_user_id?: string }) {
    console.log('[UserController] bindMerchant:', userId, body.merchant_id);
    // 改角色属于提权操作，仅平台管理员可执行（原接口无任何校验，任何人可把自己改成商家）
    await this.userService.assertAdminUser(body?.admin_user_id || '');
    const user = await this.userService.bindMerchant(userId, body.merchant_id);
    return { code: 200, msg: 'success', data: sanitizeUser(user) };
  }

  /** 解绑门店（变回消费者） */
  @Roles('admin')
  @Post(':userId/unbind-merchant')
  @HttpCode(200)
  async unbindMerchant(@Param('userId') userId: string, @Body() body: { admin_user_id?: string }) {
    console.log('[UserController] unbindMerchant:', userId);
    await this.userService.assertAdminUser(body?.admin_user_id || '');
    const user = await this.userService.unbindMerchant(userId);
    return { code: 200, msg: 'success', data: sanitizeUser(user) };
  }

  /** 获取用户关联的门店信息 */
  @Get(':userId/merchant')
  async getMerchantInfo(@Param('userId') userId: string) {
    console.log('[UserController] getMerchantInfo:', userId);
    const merchant = await this.userService.getMerchantInfo(userId);
    return { code: 200, msg: 'success', data: merchant };
  }

  /** 获取所有门店列表 */
  @Get('merchants/list')
  async getMerchantList() {
    console.log('[UserController] getMerchantList');
    const merchants = await this.userService.getMerchantList();
    return { code: 200, msg: 'success', data: merchants };
  }

  /** 获取用户权限信息（前端仅做显示/隐藏控制，不做权限判断） */
  @Get(':userId/permissions')
  async getUserPermissions(@Param('userId') userId: string) {
    console.log('[UserController] getUserPermissions:', userId);
    const permissions = await this.userService.getUserPermissions(userId);
    return { code: 200, msg: 'success', data: permissions };
  }

  /** 获取商家统计数据（支持 start_date/end_date 时间范围，供经营概况按筛选维度展示） */
  @Get(':userId/merchant-stats')
  async getMerchantStats(@Param('userId') userId: string, @Query() query: { start_date?: string; end_date?: string }) {
    console.log('[UserController] getMerchantStats:', userId, query);
    const stats = await this.userService.getMerchantStats(userId, query);
    return { code: 200, msg: 'success', data: stats };
  }

  /** 获取综合统计数据（支持时间筛选，仅系统管理员可见） */
  @Roles('admin')
  @Get('stats/overview')
  async getOverviewStats(@Query() query: { start_date?: string; end_date?: string; user_id?: string }) {
    const data = await this.userService.getOverviewStats(query);
    return { code: 200, msg: 'success', data };
  }
}
