import { Injectable, Logger, BadRequestException, ForbiddenException } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { getWechatCredentials } from '../user/wechat-config';
import { SupabaseClient } from '@supabase/supabase-js';
import { NotificationType, NOTIFICATION_TEMPLATES } from './notification.templates';
import { TemplateKeywordRule, buildWechatData, parseTemplateContent } from './template-fields';

export interface WechatSubscribeParams {
  /** 接收用户的微信 openid（users.open_id） */
  openId: string;
  /** 通知类型（用于映射订阅消息模板） */
  type: NotificationType;
  /** 模板数据（业务字段，内部按模板关键字规则映射） */
  data: Record<string, any>;
  /** 点击模板消息后跳转的小程序页面路径 */
  page?: string;
}

/** 通知类型中文描述（管理后台配置页展示用） */
export const TEMPLATE_TYPE_LABELS: Record<NotificationType, string> = {
  withdraw_arrived: '提现到账通知（商家）',
  withdraw_submitted: '提现申请提交成功（商家）',
  withdraw_rejected: '提现申请被拒绝（商家）',
  order_created: '下单成功提醒（用户）',
  coupon_expiring: '优惠券到期提醒（用户）',
  order_paid: '付款成功通知（用户）',
  order_expiring: '订单到期提醒（用户）',
  order_verified: '核销成功通知（用户）',
  order_verify_revoked: '核销撤销通知（用户）',
  prize_won: '中奖通知（用户）',
  team_ready: '组队成功提醒（用户）',
  merchant_refund_success: '退款成功通知（商家）',
  prize_expiring: '奖品到期提醒（用户）',
  share_success: '分享成功提示（用户）',
  prize_redeemed: '奖品核销成功通知（用户）',
  customer_refund_success: '退款成功通知（用户）',
  merchant_enroll_apply: '商家报名待审核提醒（平台管理员）',
  community_audit_manual: '社区内容待人工审核（平台管理员）',
  community_audit_approved: '社区内容审核通过（作者）',
  community_audit_rejected: '社区内容审核未通过（作者）',
};

/** 单条模板配置（含已同步的关键字规则） */
export interface TemplateConfig {
  templateId: string;
  /** 微信侧模板标题 */
  title: string;
  /** 微信侧模板内容（含 {{keyword.DATA}} 占位） */
  content: string;
  rules: TemplateKeywordRule[];
}

/** 微信模板列表项 */
export interface WechatTemplateMeta {
  priTmplId: string;
  title: string;
  content: string;
  type?: number;
  keywords: string[];
  label: string;
}

interface AccessTokenCache {
  token: string;
  expiresAt: number;
}

@Injectable()
export class WechatNotifyService {
  private readonly logger = new Logger(WechatNotifyService.name);
  private readonly supabase: SupabaseClient = getSupabaseClient();
  private tokenCache: AccessTokenCache | null = null;
  private configCache: { map: Record<string, TemplateConfig>; at: number } | null = null;
  private remoteCache: { list: WechatTemplateMeta[]; at: number } | null = null;

  // ============ access_token ============

  /** 获取 access_token（缓存，force 强制刷新） */
  async getAccessToken(force = false): Promise<string | null> {
    if (!force && this.tokenCache && this.tokenCache.expiresAt > Date.now()) {
      return this.tokenCache.token;
    }
    let cred: { appid?: string; secret?: string } | null = null;
    try {
      cred = await getWechatCredentials();
    } catch (e) {
      this.logger.error(`读取微信配置失败: ${(e as Error).message}`);
      return null;
    }
    if (!cred?.appid || !cred?.secret) {
      this.logger.warn('微信 appId/appSecret 未配置，无法推送订阅消息');
      return null;
    }
    const url =
      'https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential' +
      `&appid=${encodeURIComponent(cred.appid)}&secret=${encodeURIComponent(cred.secret)}`;
    try {
      const res = await fetch(url);
      const json: any = await res.json();
      if (!json?.access_token) {
        this.logger.error(`获取 access_token 失败: ${JSON.stringify(json)}`);
        return null;
      }
      const ttl = Math.max(60, Number(json.expires_in ?? 7200) - 300);
      this.tokenCache = { token: json.access_token, expiresAt: Date.now() + ttl * 1000 };
      return this.tokenCache.token;
    } catch (e) {
      this.logger.error(`获取 access_token 异常: ${(e as Error).message}`);
      return null;
    }
  }

  // ============ 微信模板库 ============

  /** 拉取本小程序账号下的订阅消息模板列表（含真实关键字） */
  async fetchWechatTemplates(force = false): Promise<WechatTemplateMeta[]> {
    if (!force && this.remoteCache && Date.now() - this.remoteCache.at < 60_000) {
      return this.remoteCache.list;
    }
    const token = await this.getAccessToken();
    if (!token) return [];
    try {
      const res = await fetch(`https://api.weixin.qq.com/wxaapi/newtmpl/gettemplate?access_token=${token}`);
      const json: any = await res.json();
      if (json?.errcode) {
        this.logger.error(`拉取微信模板列表失败: ${JSON.stringify(json)}`);
        return [];
      }
      const list: WechatTemplateMeta[] = (json?.data ?? []).map((t: any) => {
        const rules = parseTemplateContent(t.content || '');
        return {
          priTmplId: t.priTmplId,
          title: t.title || '',
          content: t.content || '',
          type: t.type,
          keywords: rules.map((r) => r.keyword),
          label: rules.map((r) => `${r.label}(${r.keyword})`).join(' / '),
        };
      });
      this.remoteCache = { list, at: Date.now() };
      return list;
    } catch (e) {
      this.logger.error(`拉取微信模板列表异常: ${(e as Error).message}`);
      return [];
    }
  }

  // ============ 模板配置（DB） ============

  private parseRemark(remark?: string | null): { title?: string; content?: string } {
    if (!remark) return {};
    try {
      const parsed = JSON.parse(remark);
      if (parsed && typeof parsed === 'object') return parsed;
      return { title: String(remark) };
    } catch {
      return { title: String(remark) };
    }
  }

  private async persistMeta(type: string, cfg: TemplateConfig): Promise<void> {
    await this.supabase
      .from('notification_template_configs')
      .update({
        remark: JSON.stringify({ title: cfg.title, content: cfg.content }),
        updated_at: new Date().toISOString(),
      })
      .eq('type', type);
    this.configCache = null;
  }

  /** 读取模板配置（含关键字规则，未同步的会尝试用远程模板补齐） */
  async getTemplateConfigs(force = false): Promise<Record<string, TemplateConfig>> {
    if (!force && this.configCache && Date.now() - this.configCache.at < 60_000) {
      return this.configCache.map;
    }
    const { data, error } = await this.supabase
      .from('notification_template_configs')
      .select('type, template_id, remark');
    if (error) {
      this.logger.error(`读取模板配置失败: ${error.message}`);
      return {};
    }
    const map: Record<string, TemplateConfig> = {};
    (data || []).forEach((row: any) => {
      const templateId = String(row.template_id || '').trim();
      if (!templateId) return;
      const meta = this.parseRemark(row.remark);
      map[row.type] = {
        templateId,
        title: meta.title || '',
        content: meta.content || '',
        rules: parseTemplateContent(meta.content || ''),
      };
    });
    this.configCache = { map, at: Date.now() };
    return map;
  }

  /** 已启用的模板配置（缺关键字规则的会尝试用远程模板自动补齐） */
  async getEnabledTemplates(): Promise<Record<string, TemplateConfig>> {
    const map = await this.getTemplateConfigs();
    const missing = Object.keys(map).filter((type) => !map[type].rules.length);
    if (!missing.length) return map;
    const remote = await this.fetchWechatTemplates();
    if (!remote.length) return map;
    for (const type of missing) {
      const cfg = map[type];
      const hit = remote.find((t) => t.priTmplId === cfg.templateId);
      if (!hit) continue;
      cfg.title = hit.title;
      cfg.content = hit.content;
      cfg.rules = parseTemplateContent(hit.content);
      await this.persistMeta(type, cfg);
      this.logger.log(`[${type}] 已自动补齐模板关键字: ${hit.keywords.join(',')}`);
    }
    return map;
  }

  /** 管理后台：全部通知类型的模板配置状态 */
  async getTemplateConfigList() {
    const [map, remote] = await Promise.all([this.getTemplateConfigs(), this.fetchWechatTemplates()]);
    return (Object.keys(NOTIFICATION_TEMPLATES) as NotificationType[]).map((type) => {
      const cfg = map[type];
      const remoteMeta = cfg ? remote.find((t) => t.priTmplId === cfg.templateId) : undefined;
      const rules = cfg?.rules?.length ? cfg.rules : parseTemplateContent(remoteMeta?.content || '');
      return {
        type,
        label: TEMPLATE_TYPE_LABELS[type],
        title: NOTIFICATION_TEMPLATES[type].title,
        description: cfg?.templateId
          ? rules.length
            ? `模板字段 ${rules.length} 个，登录后自动推送`
            : '模板字段未同步，请重新保存模板 ID'
          : '仅发送站内通知，点击配置微信推送',
        templateId: cfg?.templateId || '',
        configured: !!cfg?.templateId,
        templateTitle: remoteMeta?.title || cfg?.title || '',
        keywords: rules.map((r) => `${r.label}(${r.keyword})`),
        keywordCount: rules.length,
        synced: rules.length > 0,
      };
    });
  }

  /** 校验操作人是否为平台管理员 */
  private async assertAdmin(adminUserId: string): Promise<void> {
    if (!adminUserId) throw new ForbiddenException('缺少操作人信息，请重新登录后再试');
    const { data } = await this.supabase
      .from('users')
      .select('role')
      .eq('user_id', adminUserId)
      .maybeSingle();
    if (!data || data.role !== 'admin') {
      throw new ForbiddenException('仅平台管理员可配置通知模板');
    }
  }

  /** 管理后台：保存某个通知类型的微信模板 ID（自动校验并同步关键字） */
  async saveTemplateConfig(type: NotificationType, templateId: string, adminUserId: string) {
    await this.assertAdmin(adminUserId);
    if (!TEMPLATE_TYPE_LABELS[type]) throw new BadRequestException(`未知的通知类型: ${type}`);
    const id = String(templateId || '').trim();

    // 空模板 ID = 停用微信推送
    if (!id) {
      await this.supabase.from('notification_template_configs').upsert(
        {
          type,
          template_id: '',
          remark: JSON.stringify({ title: '', content: '' }),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'type' },
      );
      this.configCache = null;
      return {
        type,
        templateId: '',
        configured: false,
        synced: false,
        templateTitle: '',
        keywords: [] as string[],
        message: '已停用该通知的微信推送',
      };
    }

    const remote = await this.fetchWechatTemplates(true);
    const hit = remote.find((t) => t.priTmplId === id);
    if (remote.length && !hit) {
      throw new BadRequestException('该模板 ID 不属于当前小程序，请从「微信公众平台-订阅消息」复制正确的模板 ID');
    }
    const content = hit?.content || '';
    const rules = parseTemplateContent(content);

    await this.supabase.from('notification_template_configs').upsert(
      {
        type,
        template_id: id,
        remark: JSON.stringify({ title: hit?.title || '', content }),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'type' },
    );
    this.configCache = null;

    return {
      type,
      templateId: id,
      configured: true,
      synced: rules.length > 0,
      templateTitle: hit?.title || '',
      keywords: rules.map((r) => `${r.label}(${r.keyword})`),
      message: rules.length
        ? `已启用「${hit?.title || '模板'}」，同步到 ${rules.length} 个模板字段`
        : '已保存模板 ID，但未能读取模板字段（请确认模板已生效后点「同步模板」）',
    };
  }

  /** 管理后台：从微信同步模板标题与关键字（修复历史配置的字段缺失） */
  async syncTemplates(adminUserId: string) {
    await this.assertAdmin(adminUserId);
    const remote = await this.fetchWechatTemplates(true);
    if (!remote.length) {
      throw new BadRequestException('未能获取微信模板列表，请检查小程序 appId/appSecret 配置是否正确');
    }
    const map = await this.getTemplateConfigs(true);
    let synced = 0;
    const unmatched: string[] = [];
    const updated: { type: string; templateTitle: string; keywords: string[] }[] = [];
    for (const type of Object.keys(map)) {
      const cfg = map[type];
      const hit = remote.find((t) => t.priTmplId === cfg.templateId);
      if (!hit) {
        unmatched.push(type);
        continue;
      }
      const content = hit.content || '';
      await this.persistMeta(type, {
        ...cfg,
        title: hit.title,
        content,
        rules: parseTemplateContent(content),
      });
      synced += 1;
      updated.push({ type, templateTitle: hit.title, keywords: hit.keywords });
    }
    this.configCache = null;
    return {
      total: remote.length,
      configured: Object.keys(map).length,
      synced,
      unmatched,
      updated,
      templates: remote,
      message: `同步完成：${synced} 个已配置模板更新成功${
        unmatched.length ? `，${unmatched.length} 个模板 ID 未在微信模板库中找到` : ''
      }`,
    };
  }

  // ============ 发送 ============

  /** 小程序版本状态（用户点消息后打开的版本） */
  private getMiniProgramState(): 'developer' | 'trial' | 'formal' {
    const configured = String(process.env.MINIPROGRAM_STATE || '').trim();
    if (configured === 'developer' || configured === 'trial' || configured === 'formal') return configured;
    return 'formal';
  }

  /**
   * 发送订阅消息
   *
   * 注意：微信一次性订阅消息需要用户在小程序内点击授权过对应模板，否则返回 43101/43004。
   */
  async sendSubscribeMessage(params: WechatSubscribeParams): Promise<boolean> {
    const { openId, type, data, page } = params;
    if (!openId) {
      this.logger.warn(`[${type}] 跳过微信推送：用户没有 openid`);
      return false;
    }
    const configs = await this.getEnabledTemplates();
    const cfg = configs[type];
    if (!cfg?.templateId) {
      this.logger.log(`[${type}] 未配置微信模板 ID，仅发送站内通知`);
      return false;
    }
    if (!cfg.rules.length) {
      this.logger.warn(`[${type}] 模板关键字未同步（模板 ${cfg.templateId}），跳过微信推送，请在后台重新保存该模板 ID`);
      return false;
    }

    const templateData = buildWechatData(type, data, cfg.rules);
    const payload = {
      touser: openId,
      template_id: cfg.templateId,
      page: page || 'pages/notification-center/index',
      data: templateData,
      miniprogram_state: this.getMiniProgramState(),
      lang: 'zh_CN',
    };
    return this.requestSend(payload, type);
  }

  private async requestSend(payload: any, type: string, retried = false): Promise<boolean> {
    const token = await this.getAccessToken(retried);
    if (!token) return false;
    try {
      const res = await fetch(
        `https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${token}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      const json: any = await res.json();
      if (Number(json?.errcode) === 0) {
        this.logger.log(`[${type}] 微信订阅消息发送成功 openid=${payload.touser}`);
        return true;
      }
      // access_token 失效 → 强制刷新后重试一次
      if (!retried && [40001, 40014, 42001].includes(Number(json?.errcode))) {
        this.logger.warn(`[${type}] access_token 失效(${json?.errcode})，刷新后重试`);
        this.tokenCache = null;
        return this.requestSend(payload, type, true);
      }
      this.logger.error(
        `[${type}] 微信订阅消息发送失败 errcode=${json?.errcode} errmsg=${json?.errmsg} data=${JSON.stringify(
          payload.data,
        )}`,
      );
      if (Number(json?.errcode) === 47003) {
        this.logger.error(`[${type}] 47003 模板参数不匹配，请在后台「消息模板配置」重新保存模板 ID 以同步关键字`);
      }
      if ([43101, 43004].includes(Number(json?.errcode))) {
        this.logger.warn(`[${type}] 用户未订阅或订阅次数已用完，需用户在小程序内重新授权订阅`);
      }
      return false;
    } catch (e) {
      this.logger.error(`[${type}] 微信订阅消息请求异常: ${(e as Error).message}`);
      return false;
    }
  }
}
