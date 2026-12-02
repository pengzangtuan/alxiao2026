import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Authenticated, CurrentUser, RequestUser } from '@/auth/decorators';
import { CommunityService } from './community.service';

/** 邻里生活圈：动态、评论、点赞、草稿、消息、举报 */
@Controller('community')
export class CommunityController {
  constructor(private readonly communityService: CommunityService) {}

  /** 信息流（公开，带 token 时返回点赞/我的状态） */
  @Get('feed')
  async feed(
    @Query('tab') tab: string,
    @Query('page') page: string,
    @Query('pageSize') pageSize: string,
    @Query('keyword') keyword: string,
    @Query('sort') sort: string,
    @CurrentUser() user: RequestUser | null,
  ) {
    const data = await this.communityService.listFeed({ tab, page, pageSize, keyword, sort, user } as any);
    return { code: 200, msg: 'success', data };
  }

  /** 搜索（内容 + 用户） */
  @Get('search')
  async search(@Query('keyword') keyword: string, @CurrentUser() user: RequestUser | null) {
    const data = await this.communityService.search(keyword, user);
    return { code: 200, msg: 'success', data };
  }

  /** 首屏公告统计 */
  @Get('summary')
  async summary() {
    const data = await this.communityService.summary();
    return { code: 200, msg: 'success', data };
  }

  /** 类型标签（话题/需求发布可选，支持智能归类） */
  @Get('tags')
  async tags(@Query('scope') scope: string) {
    const data = await this.communityService.listTags(scope);
    return { code: 200, msg: 'success', data };
  }

  /** 管理员审核队列（AI 转人工内容） */
  @Get('admin/audit-queue')
  @Authenticated()
  async auditQueue(@CurrentUser() user: RequestUser, @Query('page') page: string) {
    const data = await this.communityService.adminAuditQueue(user, page);
    return { code: 200, msg: 'success', data };
  }

  /** 管理员审核操作：通过 / 拒绝 */
  @Post('admin/audit-queue/:id/review')
  @Authenticated()
  @HttpCode(200)
  async auditReview(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() body: { action: 'approve' | 'reject'; reason?: string },
  ) {
    const data = await this.communityService.adminReviewPost(id, body, user);
    return { code: 200, msg: 'success', data };
  }

  /** 发布选项（商家可选活动） */
  @Get('publish-options')
  @Authenticated()
  async publishOptions(@CurrentUser() user: RequestUser) {
    const data = await this.communityService.publishOptions(user);
    return { code: 200, msg: 'success', data };
  }

  /** 我的发布 */
  @Get('me/posts')
  @Authenticated()
  async myPosts(
    @CurrentUser() user: RequestUser,
    @Query('type') type: string,
    @Query('page') page: string,
  ) {
    const data = await this.communityService.myPosts(user, type, page);
    return { code: 200, msg: 'success', data };
  }

  /** 互动消息列表 */
  @Get('notifications')
  @Authenticated()
  async notifications(
    @CurrentUser() user: RequestUser,
    @Query('page') page: string,
    @Query('pageSize') pageSize: string,
  ) {
    const data = await this.communityService.listNotifications(user, page, pageSize);
    return { code: 200, msg: 'success', data };
  }

  @Get('notifications/unread-count')
  @Authenticated()
  async unread(@CurrentUser() user: RequestUser) {
    const data = await this.communityService.unreadCount(user);
    return { code: 200, msg: 'success', data };
  }

  @Post('notifications/read')
  @Authenticated()
  @HttpCode(200)
  async readNotifications(@CurrentUser() user: RequestUser, @Body() body: { id?: string }) {
    const data = await this.communityService.readNotifications(user, body?.id);
    return { code: 200, msg: 'success', data };
  }

  /** 草稿 */
  @Get('drafts/:type')
  @Authenticated()
  async getDraft(@CurrentUser() user: RequestUser, @Param('type') type: string) {
    const data = await this.communityService.getDraft(user, type);
    return { code: 200, msg: 'success', data };
  }

  @Put('drafts/:type')
  @Authenticated()
  @HttpCode(200)
  async saveDraft(
    @CurrentUser() user: RequestUser,
    @Param('type') type: string,
    @Body() body: Record<string, any>,
  ) {
    const data = await this.communityService.saveDraft(user, type, body);
    return { code: 200, msg: 'success', data };
  }

  @Delete('drafts/:type')
  @Authenticated()
  async clearDraft(@CurrentUser() user: RequestUser, @Param('type') type: string) {
    const data = await this.communityService.clearDraft(user, type);
    return { code: 200, msg: 'success', data };
  }

  /** 邻里主页 */
  @Get('users/:userId')
  async userProfile(@Param('userId') userId: string, @CurrentUser() user: RequestUser | null) {
    const data = await this.communityService.userProfile(userId, user);
    return { code: 200, msg: 'success', data };
  }

  /** 详情 */
  @Get('posts/:id')
  async detail(@Param('id') id: string, @CurrentUser() user: RequestUser | null) {
    const data = await this.communityService.getPost(id, user);
    return { code: 200, msg: 'success', data };
  }

  /** 发布 */
  @Post('posts')
  @Authenticated()
  @HttpCode(200)
  async create(@CurrentUser() user: RequestUser, @Body() body: Record<string, any>) {
    const data = await this.communityService.createPost(body, user);
    return { code: 200, msg: 'success', data };
  }

  /** 编辑 */
  @Put('posts/:id')
  @Authenticated()
  @HttpCode(200)
  async update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    const data = await this.communityService.updatePost(id, body, user);
    return { code: 200, msg: 'success', data };
  }

  /** 删除 */
  @Delete('posts/:id')
  @Authenticated()
  async remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    const data = await this.communityService.deletePost(id, user);
    return { code: 200, msg: 'success', data };
  }

  /** 需求标记已解决 */
  @Post('posts/:id/resolve')
  @Authenticated()
  @HttpCode(200)
  async resolve(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() body: { resolved?: boolean },
  ) {
    const data = await this.communityService.resolveNeed(id, body?.resolved !== false, user);
    return { code: 200, msg: 'success', data };
  }

  /** 不感兴趣 */
  @Post('posts/:id/hide')
  @Authenticated()
  @HttpCode(200)
  async hide(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    const data = await this.communityService.hidePost(id, user);
    return { code: 200, msg: 'success', data };
  }

  /** 点赞 / 取消点赞 */
  @Post('posts/:id/like')
  @Authenticated()
  @HttpCode(200)
  async likePost(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    const data = await this.communityService.toggleLike('post', id, user);
    return { code: 200, msg: 'success', data };
  }

  @Post('comments/:id/like')
  @Authenticated()
  @HttpCode(200)
  async likeComment(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    const data = await this.communityService.toggleLike('comment', id, user);
    return { code: 200, msg: 'success', data };
  }

  /** 评论 */
  @Get('posts/:id/comments')
  async comments(
    @Param('id') id: string,
    @Query('page') page: string,
    @Query('pageSize') pageSize: string,
  ) {
    const list = await this.communityService.listComments(id, page, pageSize);
    return { code: 200, msg: 'success', data: { list } };
  }

  @Post('comments')
  @Authenticated()
  @HttpCode(200)
  async createComment(@CurrentUser() user: RequestUser, @Body() body: Record<string, any>) {
    const data = await this.communityService.createComment(body, user);
    return { code: 200, msg: 'success', data };
  }

  /** 举报 */
  @Post('reports')
  @Authenticated()
  @HttpCode(200)
  async report(@CurrentUser() user: RequestUser, @Body() body: Record<string, any>) {
    const data = await this.communityService.report(body, user);
    return { code: 200, msg: 'success', data };
  }
}
