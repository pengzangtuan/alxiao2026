import { NOTIFICATION_TEMPLATES, NotificationType } from './notification.templates';

/**
 * 微信订阅消息「模板字段驱动」数据组装
 *
 * 背景：订阅消息模板的关键字由运营在公众平台申请，不同模板的字段名完全不同
 * （如「核销成功通知」是 thing1/thing6/thing10/date4/phrase9，「下单成功通知」是
 * thing1/thing20/amount28/phrase13/date10）。写死字段会导致微信返回 47003（参数不匹配）。
 *
 * 方案：读取模板详情里的 content（形如 `商家名称:{{thing1.DATA}}`），
 * 按「中文标签语义 → 业务数据」自动填充，模板换字段也能自适应。
 */

export interface TemplateKeywordRule {
  /** 微信关键字，如 thing1、amount28 */
  keyword: string;
  /** 关键字类型（去掉尾部序号），如 thing、amount、date */
  kind: string;
  /** 模板里的中文标签，如「核销时间」 */
  label: string;
}

/** 解析模板 content，得到关键字规则 */
export function parseTemplateContent(content: string): TemplateKeywordRule[] {
  if (!content) return [];
  const rules: TemplateKeywordRule[] = [];
  const re = /\{\{\s*([a-zA-Z_]+\d*)\.DATA\s*\}\}/;
  content.split(/\r?\n/).forEach((line) => {
    const hit = re.exec(line);
    if (!hit) return;
    const keyword = hit[1];
    const label = line
      .replace(/\{\{.*?\}\}/g, '')
      .replace(/[:：]\s*$/, '')
      .trim();
    rules.push({ keyword, kind: keyword.replace(/\d+$/, ''), label });
  });
  return rules;
}

/** 订单/业务状态短语（phrase 类型限 5 个汉字） */
const STATUS_TEXT: Record<string, string> = {
  withdraw_arrived: '已到账',
  withdraw_submitted: '审核中',
  withdraw_rejected: '未通过',
  order_created: '待抽奖',
  order_paid: '已支付',
  order_verified: '已核销',
  order_verify_revoked: '已撤销',
  order_expiring: '待使用',
  coupon_expiring: '即将过期',
  prize_won: '已中奖',
  prize_redeemed: '已核销',
  prize_expiring: '即将过期',
  share_success: '已分享',
  merchant_refund_success: '已退款',
  customer_refund_success: '已退款',
  community_audit_manual: '待审核',
  community_audit_approved: '已通过',
  community_audit_rejected: '未通过',
};

/** 温馨提示短语 */
const TIP_TEXT: Record<string, string> = {
  withdraw_arrived: '请注意查收',
  withdraw_submitted: '请耐心等待审核',
  withdraw_rejected: '可重新申请提现',
  order_created: '去参与门店摇奖活动',
  order_paid: '感谢您的购买',
  order_verified: '欢迎下次光临',
  order_verify_revoked: '如有疑问请联系门店',
  order_expiring: '请在有效期内到店使用',
  coupon_expiring: '请在有效期内使用',
  prize_won: '请在有效期内兑换',
  prize_redeemed: '感谢您的参与',
  prize_expiring: '请尽快兑换使用',
  share_success: '继续分享可增加机会',
  merchant_refund_success: '退款已原路退回',
  customer_refund_success: '退款已原路退回',
  community_audit_manual: '请及时人工复核',
  community_audit_approved: '可查看邻里生活圈',
  community_audit_rejected: '可修改后重新发布',
};

const pad = (n: number) => String(n).padStart(2, '0');

const toDate = (v?: any): Date => {
  if (!v) return new Date();
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? new Date() : d;
};

/** 按关键字类型格式化取值（长度/格式限制来自微信文档） */
function formatByKind(kind: string, raw: any): string {
  const s = String(raw ?? '').trim();
  switch (kind) {
    case 'amount': {
      const n = Number(String(raw ?? '').replace(/[^\d.-]/g, ''));
      return Number.isFinite(n) ? n.toFixed(2) : '0.00';
    }
    case 'date':
      return `${toDate(raw).getFullYear()}年${toDate(raw).getMonth() + 1}月${toDate(raw).getDate()}日 ${pad(
        toDate(raw).getHours(),
      )}:${pad(toDate(raw).getMinutes())}`;
    case 'time':
      // 微信 time 类型支持「年月日 + 时分」（如 2019年10月1日 15:01），业务上需要完整时间
      return `${toDate(raw).getFullYear()}年${toDate(raw).getMonth() + 1}月${toDate(raw).getDate()}日 ${pad(
        toDate(raw).getHours(),
      )}:${pad(toDate(raw).getMinutes())}`;
    case 'phrase':
      return s.slice(0, 5) || '已完成';
    case 'phone_number': {
      const digits = s.replace(/\D/g, '');
      return digits || '13800000000';
    }
    case 'character_string':
      return s.replace(/[^0-9A-Za-z]/g, '').slice(0, 32) || '000000';
    case 'name':
      return s.slice(0, 10) || '微信用户';
    case 'number':
      return s.replace(/[^\d.]/g, '').slice(0, 32) || '0';
    case 'letter':
      return s.replace(/[^A-Za-z]/g, '').slice(0, 32) || 'A';
    case 'symbol':
      return s.slice(0, 5) || '—';
    case 'thing':
    default:
      return s.slice(0, 20) || '查看详情';
  }
}

/** 业务数据 → 对应关键字的原始值（按中文标签语义匹配） */
function pickSemanticValue(
  rule: TemplateKeywordRule,
  type: NotificationType,
  data: Record<string, any>,
): any {
  const label = rule.label || '';
  const has = (...keys: string[]) => keys.some((k) => label.includes(k));

  const tplTitle = NOTIFICATION_TEMPLATES[type]?.title || '业务通知';
  const name =
    data.package_name ||
    data.prize_name ||
    data.coupon_name ||
    data.product_name ||
    data.name ||
    tplTitle;
  const amount = data.amount ?? data.refund_amount ?? data.pay_amount ?? data.withdraw_amount ?? 0;
  const timeIso = data.time || data.verify_time || data.pay_time || new Date().toISOString();

  if (has('金额', '价格', '费用', '余额', '佣金')) return amount;
  if (has('单号', '订单号', '编号', '流水号')) return data.order_no || data.order_id || '';
  if (has('张数', '数量', '份数', '次数')) return data.count ?? data.quantity ?? 1;
  if (has('到期', '过期', '有效期', '截止')) return data.expire_at || data.expire_time || timeIso;
  if (has('时间', '日期', '有效期至')) return timeIso;
  if (has('打款方式', '支付方式', '付款方式')) return data.pay_method || '微信零钱';
  if (has('使用条件', '门槛', '满减')) return data.condition || '无门槛使用';
  if (has('被分享')) return data.shared_name || '好友';
  if (has('商家', '商户', '门店', '店铺', '使用门店')) return data.merchant_name || '膨胀团合作门店';
  if (has('套餐', '商品', '奖品', '优惠券', '礼品', '货品')) return name;
  if (has('状态', '结果')) return STATUS_TEXT[type] || '已完成';
  if (has('原因')) return data.reason || '无';
  if (has('昵称', '用户', '分享人')) return data.nick_name || data.user_name || '微信用户';
  if (has('电话', '手机', '号码', '帐号', '账号')) return data.phone || '';
  if (has('地址', '地点', '领取')) return data.address || '门店前台';
  if (has('备注', '提示', '说明', '须知')) return TIP_TEXT[type] || '点击查看详情';
  if (has('活动')) return data.activity_name || '膨胀团活动';
  return name;
}

/**
 * 按模板关键字规则组装订阅消息 data
 * @param rules 模板关键字规则（由 parseTemplateContent 生成）
 */
export function buildWechatData(
  type: NotificationType,
  data: Record<string, any>,
  rules: TemplateKeywordRule[],
): Record<string, { value: string }> {
  const result: Record<string, { value: string }> = {};
  rules.forEach((rule) => {
    const raw = pickSemanticValue(rule, type, data);
    result[rule.keyword] = { value: formatByKind(rule.kind, raw) };
  });
  return result;
}
