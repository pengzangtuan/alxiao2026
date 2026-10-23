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
} from '@nestjs/common';
import { MatchGameService } from './match-game.service';

/**
 * 消消乐（翻牌配对）营销玩法接口
 * 全局前缀 /api 已在 main.ts 注册，此处不要再写 api
 */
@Controller('match-game')
export class MatchGameController {
  constructor(private readonly service: MatchGameService) {}

  // ==================== 用户端 ====================

  /** 可参与门店列表 + 今日剩余次数 */
  @Get('merchants')
  @HttpCode(HttpStatus.OK)
  async listMerchants(
    @Query('user_id') userId?: string,
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
  ) {
    const data = await this.service.listPlayableMerchants({ user_id: userId, lat, lng });
    return { code: 200, msg: 'success', data };
  }

  /** 门店详情 + 奖品池（含概率公示） */
  @Get('merchants/:merchantId')
  @HttpCode(HttpStatus.OK)
  async merchantDetail(
    @Param('merchantId') merchantId: string,
    @Query('user_id') userId?: string,
  ) {
    const data = await this.service.getMerchantDetail(Number(merchantId), userId);
    return { code: 200, msg: 'success', data };
  }

  /** 开局：服务端发牌 */
  @Post('sessions')
  @HttpCode(HttpStatus.OK)
  async createSession(@Body() dto: { user_id: string; merchant_id: number }) {
    const data = await this.service.createSession(dto);
    return { code: 200, msg: 'success', data };
  }

  /** 结算：服务端按 layout 二次校验 */
  @Post('sessions/:id/settle')
  @HttpCode(HttpStatus.OK)
  async settle(
    @Param('id') id: string,
    @Body() dto: { user_id: string; matched?: number[]; moves?: number; durationMs?: number },
  ) {
    const data = await this.service.settle(id, dto);
    return { code: 200, msg: 'success', data };
  }

  /** 领奖：guaranteed 必得 / blindbox 盲盒（保底回落必得） */
  @Post('sessions/:id/draw')
  @HttpCode(HttpStatus.OK)
  async draw(
    @Param('id') id: string,
    @Body() dto: { user_id: string; mode: 'guaranteed' | 'blindbox' },
  ) {
    const data = await this.service.draw(id, dto);
    return { code: 200, msg: 'success', data };
  }

  /** 我的获奖记录 */
  @Get('records')
  @HttpCode(HttpStatus.OK)
  async records(
    @Query('user_id') userId: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    const data = await this.service.getRecords({
      user_id: userId,
      page: Number(page) || 1,
      size: Number(size) || 20,
    });
    return { code: 200, msg: 'success', data };
  }

  /** 玩法规则 + 概率公示 */
  @Get('rules')
  @HttpCode(HttpStatus.OK)
  async rules(@Query('merchant_id') merchantId?: string) {
    const data = await this.service.getRules(merchantId ? Number(merchantId) : undefined);
    return { code: 200, msg: 'success', data };
  }

  // ==================== 商家端 ====================

  /** 商家报名状态 + 奖品配置 + 可选奖品 */
  @Get('merchant/config/:merchantId')
  @HttpCode(HttpStatus.OK)
  async merchantConfig(
    @Param('merchantId') merchantId: string,
    @Query('user_id') userId?: string,
  ) {
    const data = await this.service.getMerchantConfig(Number(merchantId), userId);
    return { code: 200, msg: 'success', data };
  }

  /** 提交报名 */
  @Post('merchant/enroll')
  @HttpCode(HttpStatus.OK)
  async enroll(
    @Body()
    dto: {
      merchant_id: number;
      user_id: string;
      contact?: string;
      phone?: string;
      note?: string;
    },
  ) {
    const data = await this.service.enroll(dto);
    return { code: 200, msg: 'success', data };
  }

  /** 撤回待审核报名 */
  @Post('merchant/enroll/withdraw')
  @HttpCode(HttpStatus.OK)
  async withdraw(@Body() dto: { merchant_id: number; user_id: string }) {
    const data = await this.service.withdrawEnroll(Number(dto.merchant_id), dto.user_id);
    return { code: 200, msg: 'success', data };
  }

  /** 保存奖品配置 */
  @Put('merchant/config/:merchantId')
  @HttpCode(HttpStatus.OK)
  async saveMerchantConfig(
    @Param('merchantId') merchantId: string,
    @Body() dto: Record<string, any>,
  ) {
    const data = await this.service.saveMerchantConfig(
      Number(merchantId),
      dto,
      String(dto.user_id || ''),
    );
    return { code: 200, msg: 'success', data };
  }

  /** 申请下线 */
  @Post('merchant/offline')
  @HttpCode(HttpStatus.OK)
  async offline(@Body() dto: { merchant_id: number; user_id: string }) {
    const data = await this.service.offline(Number(dto.merchant_id), dto.user_id);
    return { code: 200, msg: 'success', data };
  }

  // ==================== 平台端 ====================

  /** 读取全局配置（管理员） */
  @Get('admin/config')
  @HttpCode(HttpStatus.OK)
  async adminGetConfig(@Query('admin_user_id') adminUserId: string) {
    const data = await this.service.getConfig();
    const stat = await this.service.adminStats(adminUserId);
    return { code: 200, msg: 'success', data: { config: data, stats: stat } };
  }

  /** 保存全局配置（管理员） */
  @Put('admin/config')
  @HttpCode(HttpStatus.OK)
  async adminSaveConfig(
    @Body() dto: Record<string, any> & { admin_user_id?: string },
  ) {
    const data = await this.service.saveConfig(dto, String(dto.admin_user_id || ''));
    return { code: 200, msg: 'success', data };
  }

  /** 报名列表（管理员） */
  @Get('admin/enrollments')
  @HttpCode(HttpStatus.OK)
  async adminEnrollments(
    @Query('admin_user_id') adminUserId: string,
    @Query('status') status?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    const data = await this.service.adminListEnrollments({
      admin_user_id: adminUserId,
      status,
      keyword,
      page: Number(page) || 1,
      size: Number(size) || 20,
    });
    return { code: 200, msg: 'success', data };
  }

  /** 报名审核（管理员） */
  @Post('admin/enrollments/:id/audit')
  @HttpCode(HttpStatus.OK)
  async adminAudit(
    @Param('id') id: string,
    @Body()
    dto: { action: 'approve' | 'reject' | 'offline'; reason?: string; admin_user_id: string },
  ) {
    const data = await this.service.adminAudit(id, dto);
    return { code: 200, msg: 'success', data };
  }

  /** 平台活动数据（管理员） */
  @Get('admin/stats')
  @HttpCode(HttpStatus.OK)
  async adminStats(@Query('admin_user_id') adminUserId: string) {
    const data = await this.service.adminStats(adminUserId);
    return { code: 200, msg: 'success', data };
  }
}
