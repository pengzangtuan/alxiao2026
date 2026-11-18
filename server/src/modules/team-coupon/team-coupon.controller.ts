import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import { Authenticated, CurrentUser, Public, RequestUser } from '@/auth/decorators';
import { TeamCouponService, SaveActivityDto } from './team-coupon.service';

/** 组队摇券（门店营销模块）——独立模块，与既有组队抽奖 team-lottery 隔离 */
@Controller('team-coupon')
export class TeamCouponController {
  constructor(private readonly service: TeamCouponService) {}

  // ============ C 端 ============

  /** 门店活动状态 + 各人数档奖池预览 */
  @Public()
  @Get('status/:merchantId')
  @HttpCode(HttpStatus.OK)
  async getStatus(
    @Param('merchantId') merchantId: string,
    @CurrentUser() user: RequestUser | null,
  ) {
    const data = await this.service.getMerchantStatus(Number(merchantId), user?.userId);
    return { code: 200, msg: 'success', data };
  }

  /** 发起组队 */
  @Authenticated()
  @Post('teams')
  @HttpCode(HttpStatus.OK)
  async createTeam(
    @CurrentUser() user: RequestUser | null,
    @Body() body: { merchant_id: number; member_count: number },
  ) {
    const data = await this.service.createTeam(
      user!.userId,
      Number(body.merchant_id),
      Number(body.member_count),
    );
    return { code: 200, msg: 'success', data };
  }

  /** 队伍详情（含会话状态） */
  @Public()
  @Get('teams/:id')
  @HttpCode(HttpStatus.OK)
  async getTeam(@Param('id') id: string, @CurrentUser() user: RequestUser | null) {
    const data = await this.service.getTeam(id, user?.userId);
    return { code: 200, msg: 'success', data };
  }

  /** 分享链接进入 */
  @Public()
  @Get('share/:code')
  @HttpCode(HttpStatus.OK)
  async getByShareCode(@Param('code') code: string, @CurrentUser() user: RequestUser | null) {
    const data = await this.service.getTeamByShareCode(code, user?.userId);
    return { code: 200, msg: 'success', data };
  }

  /** 加入队伍 */
  @Authenticated()
  @Post('teams/:id/join')
  @HttpCode(HttpStatus.OK)
  async joinTeam(@CurrentUser() user: RequestUser | null, @Param('id') id: string) {
    const data = await this.service.joinTeam(user!.userId, id);
    return { code: 200, msg: 'success', data };
  }

  /** 开启本人 30 秒摇券 */
  @Authenticated()
  @Post('teams/:id/start')
  @HttpCode(HttpStatus.OK)
  async start(@CurrentUser() user: RequestUser | null, @Param('id') id: string) {
    const data = await this.service.startSession(user!.userId, id);
    return { code: 200, msg: 'success', data };
  }

  /** 会话状态（服务端剩余毫秒） */
  @Authenticated()
  @Get('sessions/:id')
  @HttpCode(HttpStatus.OK)
  async getSession(@CurrentUser() user: RequestUser | null, @Param('id') id: string) {
    const data = await this.service.getSession(user!.userId, id);
    return { code: 200, msg: 'success', data };
  }

  /** 抽券（800ms 节流由服务端校验） */
  @Authenticated()
  @Post('sessions/:id/draw')
  @HttpCode(HttpStatus.OK)
  async draw(
    @CurrentUser() user: RequestUser | null,
    @Param('id') id: string,
    @Body() body: { request_id: string },
  ) {
    if (!body?.request_id) throw new BadRequestException('缺少 request_id');
    const data = await this.service.draw(user!.userId, id, String(body.request_id));
    return { code: 200, msg: 'success', data };
  }

  /** 按 requestId 查询抽奖结果：断网/锁屏恢复时只查询，不重新抽 */
  @Authenticated()
  @Get('sessions/:id/draws/by-request/:requestId')
  @HttpCode(HttpStatus.OK)
  async drawByRequest(
    @CurrentUser() user: RequestUser | null,
    @Param('id') id: string,
    @Param('requestId') requestId: string,
  ) {
    const data = await this.service.getDrawByRequestId(user!.userId, id, requestId);
    return { code: 200, msg: 'success', data };
  }

  /** 我的券包 */
  @Authenticated()
  @Get('vouchers')
  @HttpCode(HttpStatus.OK)
  async vouchers(
    @CurrentUser() user: RequestUser | null,
    @Query('status') status?: string,
    @Query('merchant_id') merchantId?: string,
  ) {
    const data = await this.service.listVouchers(
      user!.userId,
      status,
      merchantId ? Number(merchantId) : undefined,
    );
    return { code: 200, msg: 'success', data };
  }

  /** 下单试算 */
  @Authenticated()
  @Post('vouchers/quote')
  @HttpCode(HttpStatus.OK)
  async quote(
    @CurrentUser() user: RequestUser | null,
    @Body() body: { package_id: string; quantity?: number; voucher_id: string },
  ) {
    const data = await this.service.quote(user!.userId, body);
    return { code: 200, msg: 'success', data };
  }

  // ============ 门店核销 ============

  /** 商品券核销 */
  @Authenticated()
  @Post('vouchers/redeem')
  @HttpCode(HttpStatus.OK)
  async redeem(
    @CurrentUser() user: RequestUser | null,
    @Body() body: { merchant_id: number; code: string },
  ) {
    const data = await this.service.redeem(
      user!.userId,
      Number(body.merchant_id),
      String(body.code || ''),
    );
    return { code: 200, msg: 'success', data };
  }

  // ============ 管理端 ============

  @Authenticated()
  @Get('admin/config/:merchantId')
  @HttpCode(HttpStatus.OK)
  async getAdminConfig(@Param('merchantId') merchantId: string) {
    const data = await this.service.getAdminConfig(Number(merchantId));
    return { code: 200, msg: 'success', data };
  }

  @Authenticated()
  @Put('admin/config/:merchantId')
  @HttpCode(HttpStatus.OK)
  async saveAdminConfig(
    @Param('merchantId') merchantId: string,
    @Body() dto: SaveActivityDto,
  ) {
    const data = await this.service.saveAdminConfig(Number(merchantId), dto);
    return { code: 200, msg: 'success', data };
  }

  @Authenticated()
  @Post('admin/config/:merchantId/publish')
  @HttpCode(HttpStatus.OK)
  async publish(@Param('merchantId') merchantId: string) {
    const data = await this.service.publish(Number(merchantId));
    return { code: 200, msg: 'success', data };
  }

  @Authenticated()
  @Post('admin/config/:merchantId/toggle')
  @HttpCode(HttpStatus.OK)
  async toggle(
    @Param('merchantId') merchantId: string,
    @Body() body: { enabled: boolean },
  ) {
    const data = await this.service.toggle(Number(merchantId), !!body.enabled);
    return { code: 200, msg: 'success', data };
  }

  @Authenticated()
  @Post('admin/config/:merchantId/terminate')
  @HttpCode(HttpStatus.OK)
  async terminate(
    @Param('merchantId') merchantId: string,
    @Body() body: { reason?: string },
  ) {
    const data = await this.service.terminate(Number(merchantId), body?.reason || '');
    return { code: 200, msg: 'success', data };
  }
}
