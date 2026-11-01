import { Controller, Get, Post, Put, Body, Param, Query, HttpCode, BadRequestException } from '@nestjs/common';
import { StorePartnerService } from './store-partner.service';
import { StorePartnerPayoutService } from './store-partner-payout.service';
import { StorePartnerStatsService } from './store-partner-stats.service';
import { ShareService } from '../share/share.service';
import { Authenticated, Roles } from '@/auth/decorators';

/**
 * 门店带货合伙人接口
 * 路由前缀 /api/distribution/store，与二级种草官分销（/api/distribution）并存。
 * 两者是独立业务：本模块走 distribution_store_* 账本，旧模块走 distribution_* 账本，结算互不重复。
 */
@Controller('distribution/store')
export class StorePartnerController {
  constructor(
    private readonly partnerService: StorePartnerService,
    private readonly payoutService: StorePartnerPayoutService,
    private readonly statsService: StorePartnerStatsService,
    private readonly shareService: ShareService,
  ) {}

  /** 门店带货配置：读取 */
  @Get('config')
  async getStoreConfig(@Query('merchant_id') merchantId?: string) {
    const data = await this.partnerService.getStoreConfig(merchantId || '');
    return { code: 200, msg: 'success', data };
  }

  /** 门店带货配置：商家保存 */
  @Roles('admin', 'merchant')
  @Put('config')
  async updateStoreConfig(@Body() body: Record<string, unknown>, @Query('merchant_id') merchantId?: string) {
    const id = merchantId || (body?.merchant_id as string);
    const data = await this.partnerService.updateStoreConfig(id, body || {});
    return { code: 200, msg: 'success', data };
  }

  /** 绑定门店（扫码 / 推广码效果一致） */
  @Authenticated()
  @Post('bind')
  @HttpCode(200)
  async bind(@Body() body: { user_id?: string; merchant_id?: number | string; invite_code?: string; inviter_user_id?: string }) {
    const data = await this.partnerService.bindStore(
      body?.user_id || '',
      body?.merchant_id || '',
      body?.invite_code || null,
      body?.inviter_user_id || null,
    );
    return { code: 200, msg: 'success', data };
  }

  /** 按绑定码绑定门店（门店合伙人码 / 用户邀请码同一入口） */
  @Authenticated()
  @Post('bind-by-code')
  @HttpCode(200)
  async bindByCode(@Body() body: { user_id?: string; code?: string }) {
    const data = await this.partnerService.bindByCode(body?.user_id || '', body?.code || '');
    return { code: 200, msg: 'success', data };
  }

  /** 我的已绑定门店 */
  @Get('my/:userId/stores')
  async myStores(@Param('userId') userId: string) {
    const data = await this.partnerService.myStores(userId);
    return { code: 200, msg: 'success', data };
  }

  /** 绑定码预览门店（加入前确认回显）：支持门店合伙人码与用户邀请码 */
  @Get('preview')
  async preview(@Query('code') code?: string, @Query('invite_code') inviteCode?: string) {
    const data = await this.partnerService.previewByCode(code || inviteCode || '');
    return { code: 200, msg: 'success', data };
  }

  /** 门店合伙人码：读取（不存在则自动生成） */
  @Get('partner-code')
  async partnerCode(@Query('merchant_id') merchantId?: string) {
    const code = await this.partnerService.ensurePartnerCode(merchantId || '');
    return { code: 200, msg: 'success', data: { merchant_id: Number(merchantId) || null, invite_code: code } };
  }

  /** 门店合伙人码：生成太阳码（微信原生扫码可直达绑定页） */
  @Get('partner-qrcode')
  @HttpCode(200)
  async partnerQrCode(@Query('merchant_id') merchantId?: string) {
    const mid = Number(merchantId);
    if (!Number.isInteger(mid) || mid <= 0) throw new BadRequestException('门店 ID 无效');
    const inviteCode = await this.partnerService.ensurePartnerCode(mid);
    const { url, code } = await this.shareService.createPosterQrCode('pages/store-partner/index', {
      merchant_id: mid,
      partner_code: inviteCode,
    });
    return { code: 200, msg: 'success', data: { merchant_id: mid, invite_code: inviteCode, qrcode: url, short_code: code } };
  }

  /** 我的圈子（两层关系概览） */
  @Get('my/:userId/circle')
  async circle(@Param('userId') userId: string, @Query('merchant_id') merchantId?: string) {
    const data = await this.partnerService.myCircle(userId, merchantId || '');
    return { code: 200, msg: 'success', data };
  }

  /** 分享卡信息 */
  @Get('my/:userId/share-card')
  async shareCard(@Param('userId') userId: string, @Query('merchant_id') merchantId?: string) {
    const data = await this.partnerService.shareCard(userId, merchantId || '');
    return { code: 200, msg: 'success', data };
  }

  /** 带货奖励账单（按门店 + 状态 + 订单号筛选） */
  @Get('my/:userId/rewards')
  async rewards(
    @Param('userId') userId: string,
    @Query('merchant_id') merchantId?: string,
    @Query('status') status?: string,
    @Query('order_no') orderNo?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const data = await this.payoutService.getRewards(userId, {
      merchantId,
      status,
      orderNo,
      page: parseInt(page || '1', 10) || 1,
      pageSize: Math.min(50, parseInt(pageSize || '20', 10) || 20),
    });
    return { code: 200, msg: 'success', data };
  }

  /** 带货奖励汇总（累计 / 可提现 / 观察期） */
  @Get('my/:userId/rewards-summary')
  async rewardsSummary(@Param('userId') userId: string) {
    const data = await this.payoutService.getRewardsSummary(userId);
    return { code: 200, msg: 'success', data };
  }

  /** 收款方式：读取 */
  @Get('my/:userId/payout-accounts')
  async payoutAccounts(@Param('userId') userId: string) {
    const data = await this.payoutService.getPayoutAccounts(userId);
    return { code: 200, msg: 'success', data };
  }

  /** 收款方式：保存（微信收款二维码 / 银行卡） */
  @Authenticated()
  @Post('my/:userId/payout-accounts')
  @HttpCode(200)
  async savePayoutAccount(
    @Param('userId') userId: string,
    @Body() body: { account_type?: string; account_name?: string; account_number?: string; qr_code_url?: string; confirmed?: boolean },
  ) {
    const data = await this.payoutService.savePayoutAccount(userId, body || {});
    return { code: 200, msg: 'success', data };
  }

  /** 提现申请 */
  @Authenticated()
  @Post('my/:userId/withdrawals')
  @HttpCode(200)
  async applyWithdrawal(
    @Param('userId') userId: string,
    @Body() body: { amount?: number; account_id?: string },
  ) {
    const data = await this.payoutService.applyWithdrawal(userId, Number(body?.amount), body?.account_id || '');
    return { code: 200, msg: 'success', data };
  }

  /** 我的提现记录与进度 */
  @Get('my/:userId/withdrawals')
  async myWithdrawals(@Param('userId') userId: string) {
    const data = await this.payoutService.myWithdrawals(userId);
    return { code: 200, msg: 'success', data };
  }

  /** 平台管理员：提现审核列表 */
  @Roles('admin')
  @Get('admin/withdrawals')
  async adminWithdrawals(@Query('status') status?: string) {
    const data = await this.payoutService.adminWithdrawals(status);
    return { code: 200, msg: 'success', data };
  }

  /** 平台管理员：审核提现（通过 → 进入财务打款队列；驳回 → 退回余额） */
  @Roles('admin')
  @Post('admin/withdrawals/:id/review')
  @HttpCode(200)
  async reviewWithdrawal(
    @Param('id') id: string,
    @Body() body: { action?: string; reviewer_note?: string },
  ) {
    if (!['approve', 'reject'].includes(body?.action || '')) {
      throw new BadRequestException('action 仅支持 approve / reject');
    }
    const data = await this.payoutService.reviewWithdrawal(id, body?.action as 'approve' | 'reject', body?.reviewer_note);
    return { code: 200, msg: 'success', data };
  }

  /** 平台财务：上传打款凭证并完成提现单 */
  @Roles('admin')
  @Post('admin/withdrawals/:id/voucher')
  @HttpCode(200)
  async uploadVoucher(
    @Param('id') id: string,
    @Body() body: { voucher_url?: string; paid?: boolean },
  ) {
    const data = await this.payoutService.uploadVoucher(id, body?.voucher_url || '', body?.paid !== false);
    return { code: 200, msg: 'success', data };
  }

  /**
   * 商家端：带货推广数据（合伙人人数、带货订单、二级人头与业绩）
   * 数据每日更新一次；带 refresh=1 可强制重算
   */
  @Get('merchant/:merchantId/overview')
  async merchantOverview(@Param('merchantId') merchantId: string, @Query('refresh') refresh?: string) {
    const id = Number(merchantId);
    if (!Number.isInteger(id) || id <= 0) throw new BadRequestException('门店 ID 不合法');
    const data = await this.statsService.getMerchantOverview(id, refresh === '1');
    return { code: 200, msg: 'success', data };
  }

  /** 平台财务：提现看板 */
  @Roles('admin')
  @Get('admin/funds')
  async adminFunds() {
    const data = await this.payoutService.adminFunds();
    return { code: 200, msg: 'success', data };
  }

  /** 平台：解冻已过观察期的带货奖励（定时任务或管理端手动触发） */
  @Roles('admin')
  @Post('admin/rewards/release')
  @HttpCode(200)
  async releaseRewards(@Body() body: { user_id?: string }) {
    const data = await this.payoutService.releaseMaturedRewards(body?.user_id);
    return { code: 200, msg: 'success', data };
  }

  /** 平台：按订单补发带货奖励（用于历史订单补录或异常重试） */
  @Roles('admin')
  @Post('admin/rewards/grant')
  @HttpCode(200)
  async grantRewards(@Body() body: { order_no?: string }) {
    if (!body?.order_no) throw new BadRequestException('order_no 不能为空');
    const data = await this.payoutService.grantStoreRewards(body.order_no);
    return { code: 200, msg: 'success', data };
  }
}
