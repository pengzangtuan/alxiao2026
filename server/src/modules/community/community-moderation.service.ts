import { Injectable, Logger } from '@nestjs/common';
import { Config, LLMClient } from 'coze-coding-dev-sdk';

export interface PostReviewInput {
  /** 内容类型：topic / need */
  type: string;
  title: string;
  content: string;
  /** 发布者自己指定的标签（可为空 = 交给 AI 归类） */
  userTag?: string;
  /** 现有可选标签 */
  existingTags: string[];
}

export interface PostReviewResult {
  /** approved = 自动通过 / rejected = 自动拒绝 / manual = 转人工审核 */
  decision: 'approved' | 'rejected' | 'manual';
  reason: string;
  /** 最终标签名（现有标签名或新标签名） */
  tagName: string;
  /** tagName 是否命中现有标签（true = 归类到相近标签，false = 新标签） */
  tagMatched: boolean;
}

const REVIEW_SYSTEM_PROMPT = `你是小区邻里社区「膨胀团」的内容审核员与话题归类助手，请对一条邻里内容同时完成审核和归类：

【审核规则 decision】
- approved：正常邻里内容（日常闲聊、求助、二手交换、活动分享等）
- rejected：明确违规（违法违规、色情低俗、赌博诈骗、违禁品交易、人身攻击、谣言）
- manual：疑似广告营销、二维码/微信号导流、刷单兼职、边界模糊或你无法确定的内容

【归类规则 tagName】
- 优先从【现有标签】中选一个语义最相近的标签名，此时 tagMatched=true
- 现有标签都不相近时，新建一个 2-6 字的中文标签，tagMatched=false
- 发布者指定了标签时：与某个现有标签语义相近 → 归到该现有标签（tagMatched=true）；都不相近 → 沿用发布者标签（可精简为 2-6 字，tagMatched=false）
- 发布者未指定标签 → 根据标题和正文智能归类

只输出一个 JSON 对象，不要输出其他文字：
{"decision":"approved|rejected|manual","reason":"20字内说明","tagName":"标签名","tagMatched":true}`;

/** 社区内容 AI 审核 + 智能标签归类 */
@Injectable()
export class CommunityModerationService {
  private readonly logger = new Logger(CommunityModerationService.name);

  /**
   * 审核 + 归类一次完成。
   * 返回 null 表示 AI 服务不可用（调用方应兜底转人工）。
   */
  async reviewPost(input: PostReviewInput): Promise<PostReviewResult | null> {
    try {
      const client = new LLMClient(new Config());
      const tagList = input.existingTags.slice(0, 30).join('、') || '暂无';
      const userTagLine = input.userTag
        ? `发布者指定标签：${input.userTag}`
        : '发布者未指定标签，请根据内容智能归类';
      const typeText = input.type === 'need' ? '邻里需求' : '邻里话题';
      const response = await client.invoke(
        [
          { role: 'system', content: REVIEW_SYSTEM_PROMPT },
          {
            role: 'user',
            content: `内容类型：${typeText}\n标题：${input.title || '无'}\n正文：${input.content.slice(0, 800)}\n现有标签：${tagList}\n${userTagLine}`,
          },
        ],
        { model: 'doubao-seed-2-0-lite-260215', temperature: 0.1, thinking: 'disabled' },
      );
      return this.parseResult(response.content);
    } catch (e) {
      this.logger.warn(`AI 审核调用失败: ${(e as Error).message}`);
      return null;
    }
  }

  private parseResult(raw: string): PostReviewResult | null {
    const hit = raw.match(/\{[\s\S]*\}/);
    if (!hit) return null;
    try {
      const data = JSON.parse(hit[0]) as Record<string, any>;
      const decision = ['approved', 'rejected', 'manual'].includes(String(data.decision))
        ? (String(data.decision) as PostReviewResult['decision'])
        : 'manual';
      const tagName = String(data.tagName || '').trim().slice(0, 12);
      if (!tagName) return null;
      return {
        decision,
        reason: String(data.reason || '').trim().slice(0, 60) || '无',
        tagName,
        tagMatched: !!data.tagMatched,
      };
    } catch {
      return null;
    }
  }
}
