import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Delete,
} from '@nestjs/common';
import { CurrentUser, Public, RequestUser, Roles } from '@/auth/decorators';
import { MatchGameAdsService, MatchGameAdInput } from './match-game-ads.service';
import { MatchGameService, MatchGameConfig } from './match-game.service';
import {
  MatchGameMerchantService,
  MerchantGameConfigDto,
} from './match-game-merchant.service';

@Controller('match-game')
export class MatchGameController {
  constructor(
    private readonly game: MatchGameService,
    private readonly merchant: MatchGameMerchantService,
    private readonly ads: MatchGameAdsService,
  ) {}

  /* ------------------------- C 端 ------------------------- */

  @Public()
  @Get('ads')
  @HttpCode(HttpStatus.OK)
  async getPublicAds(@Query('merchant_id') merchantId: string) {
    const id = Number(merchantId);
    if (!Number.isInteger(id) || id <= 0) throw new BadRequestException('缺少有效门店标识');
    return { code: 200, msg: 'success', data: await this.ads.listPublic(id) };
  }

  @Roles('admin', 'merchant')
  @Get('ads/manage')
  async getManagedAds(@CurrentUser() user: RequestUser, @Query('merchant_id') merchantId?: string) {
    return { code: 200, msg: 'success', data: await this.ads.listManage(user, Number(merchantId) || undefined) };
  }

  @Roles('admin', 'merchant')
  @Post('ads/manage')
  @HttpCode(HttpStatus.OK)
  async createAd(@CurrentUser() user: RequestUser, @Body() body: MatchGameAdInput & { merchant_id?: number }) {
    return { code: 200, msg: 'success', data: await this.ads.create(user, body) };
  }

  @Roles('admin', 'merchant')
  @Put('ads/manage/:id')
  @HttpCode(HttpStatus.OK)
  async updateAd(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: MatchGameAdInput) {
    return { code: 200, msg: 'success', data: await this.ads.update(user, id, body) };
  }

  @Roles('admin', 'merchant')
  @Delete('ads/manage/:id')
  @HttpCode(HttpStatus.OK)
  async deleteAd(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return { code: 200, msg: 'success', data: await this.ads.remove(user, id) };
  }

  @Get('merchants')
  @HttpCode(HttpStatus.OK)
  async listMerchants(@Query('user_id') userId?: string) {
    const data = await this.game.listMerchants(userId);
    return { code: 200, msg: 'success', data };
  }

  @Get('rules')
  @HttpCode(HttpStatus.OK)
  async getRules() {
    const data = await this.game.getRules();
    return { code: 200, msg: 'success', data };
  }

  /** 系统抽奖记录页「未抽奖」tab：消消乐当日待抽奖机会 */
  @Get('draw-chances')
  @HttpCode(HttpStatus.OK)
  async getDrawChances(@Query('user_id') userId?: string) {
    const data = await this.game.getDrawChances(String(userId || ''));
    return { code: 200, msg: 'success', data };
  }

  @Get('progress')
  @HttpCode(HttpStatus.OK)
  async getProgress(@Query('user_id') userId?: string) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    const data = await this.game.getProgress(userId);
    return { code: 200, msg: 'success', data };
  }

  /** 生成好友助力邀请（分享卡片的 path 里带这个 token） */
  @Post('share-token')
  @HttpCode(HttpStatus.OK)
  async createShareToken(@Body() body: { user_id?: string; merchant_id?: number }) {
    if (!body?.user_id) throw new BadRequestException('缺少用户标识');
    const data = await this.game.createShareToken(body.user_id, Number(body.merchant_id) || undefined);
    return { code: 200, msg: 'success', data };
  }

  /** 好友打开分享卡片后为他助力，分享者 +1 次游玩机会（每天上限 3 次） */
  @Post('assist')
  @HttpCode(HttpStatus.OK)
  async assistFriend(@Body() body: { token?: string; sharer_id?: string; helper_id?: string }) {
    if (!body?.helper_id || (!body?.token && !body?.sharer_id)) {
      throw new BadRequestException('缺少助力参数');
    }
    const data = await this.game.assistFriend({
      token: body.token,
      sharerId: body.sharer_id,
      helperId: String(body.helper_id),
    });
    return { code: 200, msg: data.message, data };
  }

  /** 好友助力进度：分享者今天已获得的助力次数 */
  @Get('assist/status')
  @HttpCode(HttpStatus.OK)
  async getAssistStatus(@Query('user_id') userId?: string) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    const data = await this.game.getAssistStatus(userId);
    return { code: 200, msg: 'success', data };
  }

  /** 分享成功即领取奖励（好友无需点进，每天上限 3 次、同一用户每天仅可领取 1 次） */
  @Post('share-reward')
  @HttpCode(HttpStatus.OK)
  async shareReward(@Body() body: { user_id?: string }) {
    if (!body?.user_id) throw new BadRequestException('缺少用户标识');
    const data = await this.game.shareReward(body.user_id);
    return { code: 200, msg: data.message, data };
  }

  /** 失败后放弃闯关，本轮结束，可直接去抽奖 */
  @Post('runs/abandon')
  @HttpCode(HttpStatus.OK)
  async abandonRun(@Body() body: { user_id?: string; merchant_id?: number }) {
    if (!body?.user_id || !body?.merchant_id) throw new BadRequestException('缺少必要参数');
    const data = await this.game.abandonRun(body.user_id, Number(body.merchant_id));
    return { code: 200, msg: 'success', data };
  }

  @Get('records')
  @HttpCode(HttpStatus.OK)
  async getRecords(
    @Query('user_id') userId?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
  ) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    const data = await this.game.getRecords(userId, Number(page) || 1, Number(size) || 20);
    return { code: 200, msg: 'success', data };
  }

  @Get('merchants/:id')
  @HttpCode(HttpStatus.OK)
  async getMerchantDetail(@Param('id') id: string, @Query('user_id') userId?: string) {
    const data = await this.game.getMerchantDetail(Number(id), userId);
    return { code: 200, msg: 'success', data };
  }

  @Post('sessions')
  @HttpCode(HttpStatus.OK)
  async createSession(@Body() body: { user_id?: string; merchant_id?: number; level?: number }) {
    if (!body?.user_id || !body?.merchant_id) throw new BadRequestException('缺少必要参数');
    const data = await this.game.createSession(body.user_id, Number(body.merchant_id), Number(body.level) || undefined);
    return { code: 200, msg: 'success', data };
  }

  @Post('sessions/:id/settle')
  @HttpCode(HttpStatus.OK)
  async settleSession(
    @Param('id') id: string,
    @Body()
    body: {
      user_id?: string;
      moves?: ({ r1: number; c1: number; r2: number; c2: number } | { type: 'shuffle' })[];
      claimedScore?: number;
      claimedStatus?: string;
      durationMs?: number;
      powerupUsed?: boolean;
    },
  ) {
    const data = await this.game.settleSession(id, {
      user_id: body?.user_id || '',
      moves: body?.moves || [],
      claimedScore: body?.claimedScore,
      claimedStatus: body?.claimedStatus,
      durationMs: body?.durationMs,
      powerupUsed: body?.powerupUsed,
    });
    return { code: 200, msg: 'success', data };
  }

  /** 道具状态：今日是否还有使用机会 */
  @Get('powerup/status')
  @HttpCode(HttpStatus.OK)
  async getPowerupStatus(@Query('user_id') userId?: string) {
    if (!userId) throw new BadRequestException('缺少用户标识');
    const data = await this.game.getPowerupStatus(userId);
    return { code: 200, msg: 'success', data };
  }

  /** 使用炸弹：每天一次 */
  @Post('sessions/:id/powerup')
  @HttpCode(HttpStatus.OK)
  async usePowerup(@Param('id') id: string, @Body() body: { user_id?: string }) {
    if (!body?.user_id) throw new BadRequestException('缺少用户标识');
    const data = await this.game.usePowerup(id, body.user_id);
    return { code: 200, msg: data.message, data };
  }

  @Post('sessions/:id/draw')
  @HttpCode(HttpStatus.OK)
  async drawPrize(
    @Param('id') id: string,
    @Body() body: { user_id?: string; mode?: 'guaranteed' | 'blindbox' },
  ) {
    if (!body?.user_id) throw new BadRequestException('缺少用户标识');
    const data = await this.game.drawPrize(id, { user_id: body.user_id, mode: body.mode || 'guaranteed' });
    return { code: 200, msg: 'success', data };
  }

  @Post('sessions/:id/abandon')
  @HttpCode(HttpStatus.OK)
  async abandonSession(@Param('id') id: string, @Body() body: { user_id?: string }) {
    const data = await this.game.abandonSession(id, body?.user_id);
    return { code: 200, msg: 'success', data };
  }

  /* ------------------------- 解救团团（Rescue） ------------------------- */

  /** 解救团团：开局，返回种子与初始棋盘 */
  @Post('rescue/start')
  @HttpCode(HttpStatus.OK)
  async rescueStart(@Body() body: { user_id?: string; userId?: string; level?: number }) {
    const uid = body?.user_id || body?.userId;
    if (!uid) throw new BadRequestException('缺少用户标识');
    const data = await this.game.rescueStart(String(uid), Number(body?.level) || 1);
    return { code: 200, msg: 'success', data };
  }

  /** 解救团团：结算，服务端重放校验胜负 */
  @Post('rescue/settle')
  @HttpCode(HttpStatus.OK)
  async rescueSettle(@Body() body: { sessionId?: string; session_id?: string; taps?: any[]; adUnlocked?: boolean }) {
    const sid = body?.sessionId || body?.session_id;
    if (!sid) throw new BadRequestException('缺少对局标识');
    const data = await this.game.rescueSettle(String(sid), body?.taps || [], !!body?.adUnlocked);
    return { code: 200, msg: 'success', data };
  }

  /* ------------------------- 商家端 ------------------------- */

  @Get('merchant/config/:merchantId')
  @HttpCode(HttpStatus.OK)
  async getMerchantConfig(@Param('merchantId') merchantId: string) {
    const data = await this.merchant.getConfig(Number(merchantId));
    return { code: 200, msg: 'success', data };
  }

  @Post('merchant/enroll')
  @HttpCode(HttpStatus.OK)
  async enroll(
    @Body()
    body: {
      merchantId?: number;
      contact?: string;
      phone?: string;
      note?: string;
      operatorId?: string;
      guaranteed_prize_ids?: string[];
      blindbox_prize_ids?: string[];
      daily_play_limit?: number;
    },
  ) {
    if (!body?.merchantId) throw new BadRequestException('缺少门店标识');
    const data = await this.merchant.enroll({
      merchantId: Number(body.merchantId),
      contact: body.contact,
      phone: body.phone,
      note: body.note,
      operatorId: body.operatorId,
      guaranteed_prize_ids: body.guaranteed_prize_ids,
      blindbox_prize_ids: body.blindbox_prize_ids,
      daily_play_limit: body.daily_play_limit,
    });
    return { code: 200, msg: 'success', data };
  }

  @Post('merchant/enroll/withdraw')
  @HttpCode(HttpStatus.OK)
  async withdraw(@Body() body: { merchantId?: number; operatorId?: string }) {
    if (!body?.merchantId) throw new BadRequestException('缺少门店标识');
    const data = await this.merchant.withdraw(Number(body.merchantId), body.operatorId);
    return { code: 200, msg: 'success', data };
  }

  @Put('merchant/config/:merchantId')
  @HttpCode(HttpStatus.OK)
  async updateMerchantConfig(
    @Param('merchantId') merchantId: string,
    @Body() body: MerchantGameConfigDto & { operatorId?: string },
  ) {
    const { operatorId, ...dto } = body || ({} as any);
    const data = await this.merchant.updateConfig(Number(merchantId), dto, operatorId);
    return { code: 200, msg: 'success', data };
  }

  @Post('merchant/offline')
  @HttpCode(HttpStatus.OK)
  async offline(@Body() body: { merchantId?: number; operatorId?: string }) {
    if (!body?.merchantId) throw new BadRequestException('缺少门店标识');
    const data = await this.merchant.offline(Number(body.merchantId), body.operatorId);
    return { code: 200, msg: 'success', data };
  }

  @Get('merchant/stats/:merchantId')
  @HttpCode(HttpStatus.OK)
  async merchantStats(@Param('merchantId') merchantId: string) {
    const data = await this.merchant.getStats(Number(merchantId));
    return { code: 200, msg: 'success', data };
  }

  /* ------------------------- 平台端 ------------------------- */

  @Get('admin/config')
  @HttpCode(HttpStatus.OK)
  async adminGetConfig(@Query('operator_id') operatorId?: string) {
    const data = await this.merchant.adminGetConfig(operatorId);
    return { code: 200, msg: 'success', data };
  }

  @Put('admin/config')
  @HttpCode(HttpStatus.OK)
  async adminUpdateConfig(@Body() body: Partial<MatchGameConfig> & { operator_id?: string }) {
    const { operator_id, ...patch } = body || ({} as any);
    const data = await this.merchant.adminUpdateConfig(patch, operator_id);
    return { code: 200, msg: 'success', data };
  }

  @Get('admin/enrollments')
  @HttpCode(HttpStatus.OK)
  async adminListEnrollments(
    @Query('status') status?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
    @Query('operator_id') operatorId?: string,
  ) {
    const data = await this.merchant.adminListEnrollments(
      { status, keyword, page: Number(page) || 1, size: Number(size) || 20 },
      operatorId,
    );
    return { code: 200, msg: 'success', data };
  }

  @Post('admin/enrollments/:id/audit')
  @HttpCode(HttpStatus.OK)
  async adminAudit(
    @Param('id') id: string,
    @Body() body: { action?: 'approve' | 'reject'; reason?: string; operator_id?: string },
  ) {
    if (body?.action !== 'approve' && body?.action !== 'reject') throw new BadRequestException('审核动作不合法');
    const data = await this.merchant.adminAudit(id, body.action, body.reason, body.operator_id);
    return { code: 200, msg: 'success', data };
  }

  @Get('admin/stats')
  @HttpCode(HttpStatus.OK)
  async adminStats(@Query('operator_id') operatorId?: string) {
    const data = await this.merchant.adminStats(operatorId);
    return { code: 200, msg: 'success', data };
  }
}
