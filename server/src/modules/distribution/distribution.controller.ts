import { Controller, Get, Post, Put, Body, Param, Query, HttpCode, BadRequestException } from '@nestjs/common';
import { DistributionService } from './distribution.service';
import { Authenticated, Roles } from '@/auth/decorators';

/**
 * 二级种草官分销接口（独立业务，与门店带货 store-partner 并存）
 * - 佣金：distribution_commissions，提现：distribution_withdraws
 * - 与门店带货（distribution_store_*）是两套独立关系链与账本，结算互不重复
 */

@Controller('distribution')
export class DistributionController {
  constructor(private readonly distributionService: DistributionService) {}

  /** 门店读取分销配置（未配置的门店默认关闭） */
  @Get('config')
  async getConfig(@Query('merchant_id') merchantId?: string) {
    const data = await this.distributionService.getConfig(merchantId);
    return { code: 200, msg: 'success', data };
  }

  /** 商家更新自己门店的分销配置 */
  @Roles('admin', 'merchant')
  @Put('config')
  async updateConfig(@Body() body: any, @Query('merchant_id') merchantId?: string) {
    const id = merchantId || body?.merchant_id;
    const data = await this.distributionService.updateConfig(id, body || {});
    return { code: 200, msg: 'success', data };
  }

  /** 绑定邀请人（需带门店 ID，按门店判断分销是否开启） */
  @Authenticated()
  @Post('bind')
  @HttpCode(200)
  async bind(@Body() body: { user_id?: string; inviter_id?: string; merchant_id?: number | string }) {
    if (!body?.user_id || !body?.inviter_id) throw new BadRequestException('user_id 与 inviter_id 均不能为空');
    const data = await this.distributionService.bindInviter(body.user_id, body.inviter_id, body.merchant_id);
    return { code: 200, msg: 'success', data };
  }

  /** 订单分佣（内部钩子：支付成功/核销后调用；对外仅管理员可手动补结算） */
  @Roles('admin')
  @Post('settle')
  @HttpCode(200)
  async settle(@Body() body: { order_no?: string }) {
    if (!body?.order_no) throw new BadRequestException('order_no 不能为空');
    const data = await this.distributionService.settleOrder(body.order_no);
    return { code: 200, msg: 'success', data };
  }

  /** 我的分销概览 */
  @Get('my/:userId/overview')
  async overview(@Param('userId') userId: string, @Query('merchant_id') merchantId?: string) {
    const data = await this.distributionService.getOverview(userId, merchantId);
    return { code: 200, msg: 'success', data };
  }

  /** 我的团队（合规：仅支持两级，level=1/2） */
  @Get('my/:userId/team')
  async team(@Param('userId') userId: string, @Query('level') level?: string) {
    const lv = Math.min(2, Math.max(1, parseInt(level || '1', 10) || 1));
    const data = await this.distributionService.getTeam(userId, lv);
    return { code: 200, msg: 'success', data };
  }

  /** 佣金明细 */
  @Get('my/:userId/commissions')
  async commissions(@Param('userId') userId: string, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    const data = await this.distributionService.getCommissions(
      userId,
      parseInt(page || '1', 10) || 1,
      Math.min(50, parseInt(pageSize || '20', 10) || 20),
    );
    return { code: 200, msg: 'success', data };
  }

  /** 申请提现 */
  @Authenticated()
  @Post('withdraw')
  @HttpCode(200)
  async withdraw(@Body() body: { user_id?: string; amount?: number }) {
    if (!body?.user_id) throw new BadRequestException('user_id 不能为空');
    const data = await this.distributionService.applyWithdraw(body.user_id, Number(body.amount));
    return { code: 200, msg: 'success', data };
  }

  /** 我的提现记录 */
  @Get('my/:userId/withdraws')
  async withdraws(@Param('userId') userId: string) {
    const data = await this.distributionService.getWithdraws(userId);
    return { code: 200, msg: 'success', data };
  }

  /** 管理员：提现审核列表 */
  @Roles('admin')
  @Get('admin/withdraws')
  async adminWithdraws(@Query('status') status?: string) {
    const data = await this.distributionService.adminWithdraws(status);
    return { code: 200, msg: 'success', data };
  }

  /** 管理员：资金看板（各状态佣金汇总 + 待入账明细） */
  @Roles('admin')
  @Get('admin/funds')
  async adminFunds() {
    const data = await this.distributionService.adminFunds();
    return { code: 200, msg: 'success', data };
  }

  /** 管理员：手动释放到期佣金（可选指定用户） */
  @Roles('admin')
  @Post('admin/release')
  @HttpCode(200)
  async adminRelease(@Body() body: { user_id?: string }) {
    const data = await this.distributionService.adminRelease(body?.user_id);
    return { code: 200, msg: 'success', data };
  }

  /** 管理员：审核提现 */
  @Roles('admin')
  @Post('admin/withdraws/:id/audit')
  @HttpCode(200)
  async auditWithdraw(@Param('id') id: string, @Body() body: { action?: string; reject_reason?: string }) {
    if (!['approve', 'reject'].includes(body?.action || '')) {
      throw new BadRequestException('action 仅支持 approve / reject');
    }
    const data = await this.distributionService.auditWithdraw(id, body.action as 'approve' | 'reject', body.reject_reason);
    return { code: 200, msg: 'success', data };
  }
}
