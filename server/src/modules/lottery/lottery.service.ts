import { Injectable, Logger, NotFoundException, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { S3Storage } from 'coze-coding-dev-sdk';
import { NotificationService } from '../notification/notification.service';
import { WechatPayService } from '../payment/wechat-pay.service';
import { QiniuService } from '../qiniu/qiniu.service';
import * as crypto from 'crypto';
import * as QRCode from 'qrcode';

export type PrizeType = 'coupon' | 'product' | 'free_meal';

export interface Prize {
  id: string;
  name: string;
  description: string | null;
  probability: string;
  image_url: string | null;
  stock: number;
  is_active: boolean;
  prize_type: PrizeType;
  coupon_amount: string;
  coupon_min_spend: string;
  discount_rate: string; // 折扣券折扣（如 8.5 表示 8.5 折），coupon 类型使用
  discount_cap: string; // 单笔最高优惠金额（0 表示不封顶），coupon 类型使用
  product_name: string;
  product_value: string;
  daily_quota: number | null; // 每日最多中出份数（null/0 表示不限）
  is_fallback: boolean; // 兜底奖标记：永远有货，承接兜底区间
}

export interface LotteryRecord {
  id: string;
  order_id: string;
  user_id: string;
  prize_id: string | null;
  prize_name: string | null;
  is_winner: boolean;
  redemption_code: string;
  refund_amount: string;
  refund_status: string;
  user_weight: string;
  ip_address: string;
  created_at: string;
  // 折扣券附加信息（draw 响应时注入，非数据库字段）
  discount_capped?: boolean;
  discount_rate?: number;
  discount_cap?: number;
  order_total?: number;
}

export interface LotterySettings {
  weight_enabled: boolean;
  weight_visitor: number;
  weight_ordered: number;
  weight_share_base: number;
  weight_share_increment: number;
  weight_social_post: number;
  weight_cap: number;
  share_boost_per_count: number; // 每分享1位好友对霸王餐的权重加成（默认0.5）
  share_boost_max_count: number; // 分享加成最多计入的好友数（默认10）
  rate_limit_enabled: boolean;
  rate_limit_max: number;
  captcha_enabled: boolean;
  redemption_expiry_hours: number;
}

const DEFAULT_SETTINGS: LotterySettings = {
  weight_enabled: true,
  weight_visitor: 1,
  weight_ordered: 2,
  weight_share_base: 3,
  weight_share_increment: 0.5,
  weight_social_post: 1,
  weight_cap: 20,
  share_boost_per_count: 0.5,
  share_boost_max_count: 10,
  rate_limit_enabled: true,
  rate_limit_max: 10,
  captcha_enabled: false,
  redemption_expiry_hours: 72,
};

@Injectable()
export class LotteryService {
  private client = getSupabaseClient();

  private readonly logger = new Logger(LotteryService.name);

  constructor(
    private readonly notificationService: NotificationService,
    private readonly wechatPay: WechatPayService,
    private readonly qiniuService: QiniuService,
  ) {}
  private storage = new S3Storage({
    endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
    accessKey: '',
    secretKey: '',
    bucketName: process.env.COZE_BUCKET_NAME,
    region: 'cn-beijing'
  });
  private settingsCache: { data: LotterySettings; expiry: number } | null = null;
  private static SETTINGS_CACHE_TTL = 30_000; // 30秒缓存

  // ========== 设置管理 ==========

  async getSettings(): Promise<LotterySettings> {
    if (this.settingsCache && Date.now() < this.settingsCache.expiry) {
      return this.settingsCache.data;
    }
    const { data, error } = await this.client
      .from('lottery_settings')
      .select('setting_key, setting_value');
    if (error) throw new Error(`查询抽奖设置失败: ${error.message}`);

    const map = new Map<string, string>();
    (data || []).forEach((row: any) => map.set(row.setting_key, row.setting_value));

    const settings: LotterySettings = {
      weight_enabled: (map.get('weight_enabled') || 'true') === 'true',
      weight_visitor: parseFloat(map.get('weight_visitor') || '1'),
      weight_ordered: parseFloat(map.get('weight_ordered') || '2'),
      weight_share_base: parseFloat(map.get('weight_share_base') || '3'),
      weight_share_increment: parseFloat(map.get('weight_share_increment') || '0.5'),
      weight_social_post: parseFloat(map.get('weight_social_post') || '1'),
      weight_cap: parseFloat(map.get('weight_cap') || '20'),
      share_boost_per_count: parseFloat(map.get('share_boost_per_count') || '0.5'),
      share_boost_max_count: parseInt(map.get('share_boost_max_count') || '10', 10),
      rate_limit_enabled: (map.get('rate_limit_enabled') || 'true') === 'true',
      rate_limit_max: parseInt(map.get('rate_limit_max') || '10', 10),
      captcha_enabled: (map.get('captcha_enabled') || 'false') === 'true',
      redemption_expiry_hours: parseInt(map.get('redemption_expiry_hours') || '72', 10),
    };

    this.settingsCache = { data: settings, expiry: Date.now() + LotteryService.SETTINGS_CACHE_TTL };
    return settings;
  }

  /** 以字符串键值对形式返回全部设置（供设置页回显，保证开关/数值均为字符串契约） */
  async getSettingsMap(): Promise<Record<string, string>> {
    const { data, error } = await this.client
      .from('lottery_settings')
      .select('setting_key, setting_value');
    if (error) throw new Error(`查询抽奖设置失败: ${error.message}`);

    const map: Record<string, string> = {
      weight_enabled: 'true',
      weight_visitor: '1',
      weight_ordered: '2',
      weight_share_base: '3',
      weight_share_increment: '0.5',
      weight_social_post: '1',
      weight_cap: '20',
      share_boost_per_count: '0.5',
      share_boost_max_count: '10',
      rate_limit_enabled: 'true',
      rate_limit_max: '10',
      captcha_enabled: 'false',
      redemption_expiry_hours: '72',
    };
    (data || []).forEach((row: any) => {
      if (row.setting_key) map[row.setting_key] = String(row.setting_value);
    });
    return map;
  }

  async updateSettings(updates: Record<string, string>): Promise<Record<string, string>> {
    for (const [key, value] of Object.entries(updates)) {
      const { error } = await this.client
        .from('lottery_settings')
        .upsert({ setting_key: key, setting_value: String(value), updated_at: new Date().toISOString() }, { onConflict: 'setting_key' });
      if (error) throw new Error(`更新设置失败 [${key}]: ${error.message}`);
    }
    this.settingsCache = null; // 清除缓存
    return this.getSettingsMap();
  }

  // ========== CSPRNG 安全随机源 ==========

  /** 使用 crypto.randomInt 生成加密安全随机数 [min, max) */
  private secureRandom(min: number, max: number): number {
    return crypto.randomInt(min, max);
  }

  /** 生成 [0, 1) 的加密安全浮点随机数 */
  private secureRandomFloat(): number {
    const buf = crypto.randomBytes(4);
    const uint32 = buf.readUInt32BE(0);
    return uint32 / 0x100000000;
  }

  // ========== 用户权重计算 ==========

  async calculateUserWeight(userId: string): Promise<number> {
    const settings = await this.getSettings();
    if (!settings.weight_enabled) return 1;

    // 检查是否有订单
    const { data: orders } = await this.client
      .from('orders')
      .select('id')
      .eq('user_id', userId)
      .limit(1);

    const hasOrdered = (orders || []).length > 0;

    // 基础权重：仅按「是否下单」区分身份档位（会员分层营销，不涉及用户行为操纵）
    // 微信合规：不得通过分享/助力等方式影响发奖概率，share/social 加成已全部下线；
    // weight_share_base/weight_share_increment/share_boost_*/weight_social_post 配置项仅保留占位，不再参与计算
    let weight = hasOrdered ? settings.weight_ordered : settings.weight_visitor;

    // 封顶
    return Math.min(weight, settings.weight_cap);
  }

  /**
   * 霸王餐分享加成系数（已合规下线，恒定返回 1）
   * 微信合规：不得通过分享/助力等方式影响发奖概率；本系数保留函数签名以免改动调用链，但不再产生任何加成
   */
  async getShareBoost(_userId: string): Promise<number> {
    return 1;
  }

  // ========== IP 限流 ==========

  private async checkRateLimit(ipAddress: string): Promise<void> {
    const settings = await this.getSettings();
    if (!settings.rate_limit_enabled) return;

    const now = new Date();
    const windowMs = 60_000; // 1分钟窗口
    const windowStart = new Date(now.getTime() - windowMs);

    // 查询当前IP的记录
    const { data: existing } = await this.client
      .from('lottery_rate_limits')
      .select('*')
      .eq('ip_address', ipAddress)
      .maybeSingle();

    if (existing) {
      const recordStart = new Date((existing as any).window_start);
      if (recordStart > windowStart) {
        // 仍在窗口期内
        const count = (existing as any).request_count || 0;
        if (count >= settings.rate_limit_max) {
          throw new HttpException('请求过于频繁，请稍后再试', HttpStatus.TOO_MANY_REQUESTS);
        }
        await this.client
          .from('lottery_rate_limits')
          .update({ request_count: count + 1 })
          .eq('ip_address', ipAddress);
        return;
      }
    }

    // 重置或新建窗口
    await this.client
      .from('lottery_rate_limits')
      .upsert({
        ip_address: ipAddress,
        request_count: 1,
        window_start: now.toISOString(),
      }, { onConflict: 'ip_address' });
  }

  // ========== 操作日志 ==========

  private async logOperation(log: {
    user_id: string;
    order_id?: string;
    action: string;
    user_weight: number;
    prize_id?: string;
    prize_name?: string;
    is_winner: boolean;
    ip_address: string;
    user_agent?: string;
    detail?: Record<string, any>;
  }): Promise<void> {
    try {
      await this.client.from('lottery_logs').insert({
        user_id: log.user_id,
        order_id: log.order_id || null,
        action: log.action,
        user_weight: log.user_weight,
        prize_id: log.prize_id || null,
        prize_name: log.prize_name || null,
        is_winner: log.is_winner,
        ip_address: log.ip_address,
        user_agent: log.user_agent || '',
        detail: log.detail || {},
      });
    } catch (e) {
      console.error('写入抽奖日志失败:', e);
    }
  }

  // ========== 加权抽奖算法 ==========

  /**
   * 固定概率轮盘 + 用户权重放大 + 兜底吸收（四层保护模型）+ CSPRNG
   *
   * 规则：
   * 1. 每个奖品的基础中奖率 = 后台设置的 probability（百分比），不随其他奖品库存减少而改变
   * 2. 用户权重 userWeight 实打实放大全部奖品的中奖概率（权重 2 = 中奖率 ×2），由 weight_enabled 开关控制
   * 3. 兜底区间 = 100% − Σ可用奖品概率，承接权重/分享加成的放大部分与库存/配额耗尽奖品的份额
   * 4. 分享加成仅额外放大霸王餐（free_meal），多出部分同样从兜底区扣减
   * 5. 返回 null 表示摇中兜底区间（由调用方决定发兜底奖或"再接再厉"）
   *
   * 注意：库存可用性由调用方判定，本函数只按传入奖品的固定概率摇奖
   */
  private calculateWeightedLottery(prizes: Prize[], freeMealBoost: number, userWeight: number = 1): Prize | null {
    const weight = Math.max(0, userWeight);
    const segments: { prize: Prize; prob: number }[] = [];
    let usedProb = 0;
    for (const p of prizes) {
      const base = parseFloat(p.probability || '0');
      if (base <= 0) continue;
      const boosted = base * weight;
      const prob = p.prize_type === 'free_meal' ? boosted * freeMealBoost : boosted;
      segments.push({ prize: p, prob });
      usedProb += prob;
    }

    if (segments.length === 0) return null;

    // 兜底段：补足到 100%；若奖品概率总和超过 100%（配置超出或加成放大），兜底为 0
    const fallbackProb = Math.max(0, 100 - usedProb);
    const totalProb = usedProb + fallbackProb;

    // CSPRNG 生成 [0, totalProb) 的随机数
    const random = this.secureRandomFloat() * totalProb;

    // 区间匹配（未命中任何奖品段即落入兜底段）
    let cumulative = 0;
    for (const seg of segments) {
      cumulative += seg.prob;
      if (random < cumulative) {
        return seg.prize;
      }
    }

    return null; // 兜底区间
  }

  // ========== 库存锁（原子扣减） ==========

  /** 原子扣减库存，防止并发超发。返回新库存，失败返回 -1 */
  private async atomicDecrementStock(prizeId: string): Promise<number> {
    // 先尝试 RPC 函数（如果 schema cache 已刷新）
    const { data: rpcData, error: rpcError } = await this.client.rpc('decrement_prize_stock', { prize_id_param: prizeId });
    if (!rpcError && rpcData !== null && rpcData !== undefined) {
      return rpcData as number;
    }

    // RPC 不可用时，使用乐观锁降级：先查后减
    const { data: prize, error: queryError } = await this.client
      .from('prizes')
      .select('stock')
      .eq('id', prizeId)
      .maybeSingle();

    if (queryError || !prize) {
      console.error('库存查询失败:', queryError?.message || 'prize not found');
      return -1;
    }

    const currentStock = (prize as any).stock as number;
    if (currentStock <= 0) {
      return -1;
    }

    // 乐观锁：只在 stock 仍为当前值时更新
    const { data: updatedRows, error: updateError } = await this.client
      .from('prizes')
      .update({ stock: currentStock - 1 })
      .eq('id', prizeId)
      .eq('stock', currentStock)
      .select('id');

    if (updateError) {
      console.error('库存扣减失败:', updateError.message);
      return -1;
    }
    // CAS 未命中（并发下 stock 已被他人改动）时 Supabase 不报错、只返回 0 行，必须按影响行数判定
    if (!updatedRows || updatedRows.length === 0) {
      return -1;
    }

    return currentStock - 1;
  }

  private async isTeamMemberOrder(orderId: string): Promise<boolean> {
    const { data, error } = await this.client
      .from('team_lottery_members')
      .select('id')
      .eq('order_id', orderId)
      .limit(1);
    if (error) throw new Error(`检查组队订单失败: ${error.message}`);
    return !!(data && data.length > 0);
  }

  // ========== 抽奖主流程 ==========

  async draw(orderId: string, userId: string, ipAddress: string = '', userAgent: string = ''): Promise<{ is_winner: boolean; prize: Prize | null; record: LotteryRecord }> {
    // 0. IP 限流检查
    await this.checkRateLimit(ipAddress);

    // 1. 验证订单
    const { data: order, error: orderError } = await this.client
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();
    if (orderError) throw new Error(`查询订单失败: ${orderError.message}`);
    if (!order) throw new NotFoundException('订单不存在');

    const orderData = order as any;
    if (orderData.user_id !== userId) {
      throw new BadRequestException('无权操作该订单');
    }

    // 2.5 订单状态门槛：已支付(paid)/已核销(used)订单可抽奖；
    // 部分退款结清(refunded)的订单，只要仍有未退款份数（留一份没退款）也可参加抽奖，抽到的奖品都可正常使用
    const totalQty = Number(orderData.quantity || 1);
    const refundedQty = Number(orderData.refunded_quantity || 0);
    const effectiveQty = Math.max(0, totalQty - refundedQty);
    if (effectiveQty <= 0) {
      throw new BadRequestException('订单已全部退款，无法参与抽奖');
    }
    const statusOk = ['paid', 'used'].includes(orderData.status);
    const refundedButRemaining = orderData.status === 'refunded' && effectiveQty > 0;
    if (!statusOk && !refundedButRemaining) {
      throw new BadRequestException('订单支付成功后才可参与抽奖');
    }

    // 3. 验证未重复抽奖
    const { data: existingRecord } = await this.client
      .from('lottery_records')
      .select('*')
      .eq('order_id', orderId)
      .maybeSingle();
    if (existingRecord) {
      throw new BadRequestException('该订单已抽过奖，不能重复抽奖');
    }

    // 3.4 组队摇券来源订单不参与系统抽盲盒：
    //   - 实物商品奖直接生成的订单（orders.source = 'team_coupon'）
    //   - 使用组队摇券「指定商品折扣券」支付的订单（coupon_record_id 前缀 tc_ 且绑定指定商品）
    //     · 现金券不绑定商品（package_id 为空），仍可正常参与抽盲盒
    if ((orderData as any).source === 'team_coupon') {
      throw new BadRequestException('组队摇券中奖的实物商品订单不参与抽盲盒活动');
    }
    const couponRecordId = (orderData as any).coupon_record_id;
    if (couponRecordId && typeof couponRecordId === 'string' && couponRecordId.startsWith('tc_')) {
      const { data: discountCoupon } = await this.client
        .from('discount_coupons')
        .select('package_id')
        .eq('id', couponRecordId)
        .maybeSingle();
      if (discountCoupon && (discountCoupon as any).package_id) {
        throw new BadRequestException('使用组队摇券指定商品折扣券的订单不参与抽盲盒活动');
      }
    }

    // 3.5 资格互斥：订单已用于组队抽奖（开团或团员加入），不能再参与普通抽奖
    const { data: teamGroup } = await this.client
      .from('team_lottery_groups')
      .select('id')
      .eq('leader_order_id', orderId)
      .limit(1);
    if (teamGroup && teamGroup.length > 0) {
      throw new BadRequestException('该订单已用于组队抽奖，不能再参与普通抽奖');
    }
    const { data: teamMemberOrder } = await this.client
      .from('team_lottery_members')
      .select('id')
      .eq('order_id', orderId)
      .limit(1);
    if (teamMemberOrder && teamMemberOrder.length > 0) {
      throw new BadRequestException('该订单已用于组队抽奖，不能再参与普通抽奖');
    }

    // 4. 计算用户权重（留痕；分享/助力加成已按微信合规要求下线，shareBoost 恒为 1）
    const userWeight = await this.calculateUserWeight(userId);
    const shareBoost = await this.getShareBoost(userId);

    // 5. 获取活动奖品列表（库存>0，按订单所属商家隔离奖池：订单 → 套餐 → 商家）
    let poolMerchantId: string | number | null = null;
    if (orderData.package_id) {
      const { data: pkg } = await this.client
        .from('packages')
        .select('merchant_id')
        .eq('id', orderData.package_id)
        .maybeSingle();
      poolMerchantId = (pkg as any)?.merchant_id ?? null;
    }

    let prizesQuery = this.client
      .from('prizes')
      .select('*')
      .eq('is_active', true)
      .order('created_at', { ascending: true });
    if (poolMerchantId !== null && poolMerchantId !== undefined && `${poolMerchantId}` !== '') {
      prizesQuery = prizesQuery.eq('merchant_id', poolMerchantId);
    }
    const { data: prizes, error: prizesError } = await prizesQuery;
    if (prizesError) throw new Error(`查询奖品失败: ${prizesError.message}`);

    // 按剩余未退款份数计算订单总额：已退款份数不参与霸王餐返款与折扣券返额计算
    const orderTotal = parseFloat(orderData.price || '0') * effectiveQty;

    // 5a. 奖池分类：兜底奖（永远有货，承接兜底区间）与常规奖
    const pool = (prizes as Prize[]) || [];
    let fallbackPrize: Prize | null = pool.find(p => p.is_fallback) || null;

    // 5b. 每日配额检查：今日已中数量达到 daily_quota 的奖品视为不可用（份额归兜底）
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const isQuotaExhausted = async (prizeId: string, quota: number | null): Promise<boolean> => {
      if (!quota || quota <= 0) return false;
      const { count } = await this.client
        .from('lottery_records')
        .select('id', { count: 'exact', head: true })
        .eq('prize_id', prizeId)
        .eq('is_winner', true)
        .gte('created_at', todayStart.toISOString());
      return (count || 0) >= quota;
    };

    // 5c. 常规奖可用性过滤：库存、每日配额、消费券门槛
    //     不可用奖品的概率份额自动归入兜底区间，其他奖品中奖率保持不变
    const eligiblePrizes: Prize[] = [];
    for (const p of pool.filter(x => !x.is_fallback)) {
      if (p.stock <= 0) continue; // 库存耗尽 → 份额归兜底
      if (await isQuotaExhausted(p.id, p.daily_quota)) continue; // 今日配额用尽 → 份额归兜底
      if (p.prize_type === 'coupon') {
        // 消费券两种形态都参与抽奖：
        // 1) 折扣券 discount_rate ∈ (0,10)（如 8.5 表示 8.5 折）
        // 2) 定额券 coupon_amount > 0（如「2 元代金券」）
        const rate = parseFloat(p.discount_rate || '0');
        const fixedAmount = parseFloat(p.coupon_amount || '0');
        const rateValid = rate > 0 && rate < 10;
        const amountValid = fixedAmount > 0;
        if (!rateValid && !amountValid) {
          // 配置无效（既不是折扣券也不是定额券）→ 份额归兜底，并打印显式告警便于后台排查
          console.warn(
            `[lottery] 奖品「${p.name}」为消费券但折扣/金额均未配置，已从奖池剔除 prize=${p.id} rate=${p.discount_rate} amount=${p.coupon_amount}`,
          );
          continue;
        }
      }
      eligiblePrizes.push(p);
    }

    // 兜底奖本身也受每日配额限制（每日安慰奖数量可控）
    if (fallbackPrize && (await isQuotaExhausted(fallbackPrize.id, fallbackPrize.daily_quota))) {
      fallbackPrize = null;
    }

    if (eligiblePrizes.length === 0 && !fallbackPrize) {
      throw new BadRequestException('该商家当前没有可抽取的奖品');
    }

    // 6. 固定概率轮盘（CSPRNG）— 用户权重放大全品类中奖率，分享加成仅额外作用于霸王餐，
    //    放大部分均从兜底区扣减；并发扣减失败时，该奖品移出轮盘（份额归兜底），重新摇奖
    const remaining = [...eligiblePrizes];
    let selectedPrize: Prize | null = null;
    while (remaining.length > 0) {
      const picked = this.calculateWeightedLottery(remaining, shareBoost, userWeight);
      if (!picked) break; // 摇中兜底区间
      const newStock = await this.atomicDecrementStock(picked.id);
      if (newStock >= 0) {
        picked.stock = newStock;
        selectedPrize = picked;
        break; // 扣减成功
      }
      // 并发下库存被抢光 → 移出轮盘（份额归兜底），重摇
      remaining.splice(remaining.findIndex(p => p.id === picked.id), 1);
    }

    // 7. 兜底区间命中：发放兜底奖（永远有货，不扣库存）；未配置兜底奖则"再接再厉"
    let isWinner = false;
    let resultPrize: Prize | null = null;
    if (selectedPrize) {
      isWinner = true;
      resultPrize = selectedPrize;
    } else if (fallbackPrize) {
      isWinner = true;
      resultPrize = fallbackPrize;
    }

    // 8. 中奖模式逻辑
    let redemptionCode = '';
    let refundAmount = 0;
    let refundStatus = '';
    let discountCapped = false;
    if (isWinner && resultPrize) {
      const prize = resultPrize;
      if (prize.prize_type === 'coupon') {
        // 消费券：先付后返模式，中奖后进入待返现(pending)，退款成功后置为 refunded；订单退款则权益作废(voided)
        // 折扣券：返还金额 = 订单金额 × (10 - 折扣) / 10，受【单笔最高优惠金额】封顶
        // 定额券：返还固定面额，最高不超过订单金额
        const rate = parseFloat(prize.discount_rate || '0');
        const cap = parseFloat(prize.discount_cap || '0');
        const fixedAmount = parseFloat(prize.coupon_amount || '0');
        if (rate > 0 && rate < 10) {
          const raw = Math.round((orderTotal * (10 - rate) / 10) * 100) / 100;
          discountCapped = cap > 0 && raw > cap;
          refundAmount = discountCapped ? cap : raw;
        } else {
          refundAmount = Math.round(Math.min(fixedAmount, orderTotal) * 100) / 100;
        }
        refundStatus = 'pending';
      } else if (prize.prize_type === 'product') {
        redemptionCode = `PRD-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        refundStatus = 'pending';
      } else if (prize.prize_type === 'free_meal') {
        // 普通抽奖直接退款；组队仅团长退款，团员保留到店核销
        if (orderId && await this.isTeamMemberOrder(orderId)) {
          refundStatus = 'pending';
          redemptionCode = `BWC-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        } else {
          refundAmount = orderTotal;
          refundStatus = 'pending'; // 待退款，退款受理成功后回写为 refunded
        }
      }
    }

    // 10. 记录抽奖结果（折扣券/霸王餐统一命名为「X元消费券/免单券」，X = 本单抵扣金额）
    const displayPrizeName = resultPrize
      ? resultPrize.prize_type === 'coupon'
        ? `${refundAmount}元消费券`
        : resultPrize.prize_type === 'free_meal'
          ? '霸王餐免单券'
          : resultPrize.name
      : null;
    const recordData: Record<string, any> = {
      order_id: orderId,
      user_id: userId,
      is_winner: isWinner,
      prize_name: displayPrizeName,
      prize_id: resultPrize?.id || null,
      redemption_code: redemptionCode,
      refund_amount: refundAmount,
      refund_status: refundStatus,
      redeemed_at: null,
      user_weight: userWeight,
      ip_address: ipAddress,
    };

    const { data: record, error: recordError } = await this.client
      .from('lottery_records')
      .insert(recordData)
      .select()
      .single();
    if (recordError) throw new Error(`保存抽奖记录失败: ${recordError.message}`);

    // 中奖自动返现：霸王餐退全款 / 折扣券退折扣差额（原路退回；内部容错，失败不阻塞抽奖结果）
    if (isWinner && refundAmount > 0 && (resultPrize?.prize_type === 'free_meal' || resultPrize?.prize_type === 'coupon')) {
      const couponRate = parseFloat(resultPrize.discount_rate || '0');
      const refundReason = resultPrize.prize_type === 'coupon'
        ? couponRate > 0 && couponRate < 10
          ? `膨胀团折扣券中奖返现（${couponRate}折）`
          : `膨胀团消费券中奖返现（${refundAmount}元）`
        : '膨胀盲盒霸王餐中奖免单退款';
      const refundPrefix = resultPrize.prize_type === 'coupon' ? 'CP' : 'FM';
      await this.autoRefundPrize(record.id, orderId, refundAmount, refundReason, refundPrefix);
    }

    // 11. 写入操作日志
    await this.logOperation({
      user_id: userId,
      order_id: orderId,
      action: 'draw',
      user_weight: userWeight,
      prize_id: resultPrize?.id,
      prize_name: resultPrize?.name,
      is_winner: isWinner,
      ip_address: ipAddress,
      user_agent: userAgent,
      detail: {
        order_total: parseFloat(orderData.price || '0') * (orderData.quantity || 1),
        prize_type: resultPrize?.prize_type,
        redemption_code: redemptionCode || undefined,
        refund_amount: refundAmount || undefined,
      },
    });

    // 通知8：抽中奖品通知
    if (isWinner && resultPrize) {
      const prizeValidity = await this.getPrizeValidityHours(resultPrize.id);
      const expireHours = prizeValidity ?? (await this.getRedemptionExpiryHours());
      await this.notificationService.notify(userId, 'prize_won', {
        prize_name: resultPrize.name,
        expire_time: `中奖后${expireHours}小时内有效`,
      });
    }

    return {
      is_winner: isWinner,
      prize: resultPrize,
      record: {
        ...(record as LotteryRecord),
        // 折扣券附加信息：供中奖页面展示返还金额与封顶提示
        discount_capped: discountCapped,
        discount_rate: resultPrize?.prize_type === 'coupon' ? parseFloat(resultPrize.discount_rate || '0') : undefined,
        discount_cap: resultPrize?.prize_type === 'coupon' ? parseFloat(resultPrize.discount_cap || '0') : undefined,
        order_total: orderTotal,
      },
    };
  }

  /**
   * 中奖自动返现：将返现金额原路退回用户支付账户（霸王餐退全款、折扣券退折扣差额）
   * 内部全容错：任何失败仅记录日志（人工介入补退），不阻塞抽奖主流程
   */
  private async autoRefundPrize(
    recordId: string,
    orderId: string,
    refundAmountYuan: number,
    reason: string,
    outRefundPrefix: string,
  ): Promise<void> {
    try {
      if (!this.wechatPay.isEnabled()) {
        this.logger.warn(`中奖返现跳过：微信支付未配置 (record=${recordId})`);
        return;
      }
      // 找到该订单已支付成功的支付单（含部分退款后仍为 paid 的单）
      const { data: payment, error: payQueryError } = await this.client
        .from('payments')
        .select('*')
        .eq('order_id', orderId)
        .in('status', ['paid', 'partial_refunded'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (payQueryError) throw new Error(`查询支付单失败: ${payQueryError.message}`);
      if (!payment) {
        this.logger.warn(`霸王餐中奖退款跳过：未找到已支付记录 (order=${orderId})`);
        return;
      }
      // 实付金额：pay_amount 为本单实际支付金额，缺失时回退 amount
      const paidYuan = Number(payment.pay_amount || payment.amount || 0);
      const totalFen = Math.round(paidYuan * 100);
      // 封顶需扣除已退款金额：部分退款后，霸王餐返款 = min(剩余份数总额, 实付 - 已退)
      const alreadyRefundedFen = Math.round(Number(payment.refund_amount || 0) * 100);
      const availableFen = Math.max(0, totalFen - alreadyRefundedFen);
      const refundFen = Math.min(Math.round(refundAmountYuan * 100), availableFen);
      if (totalFen <= 0 || refundFen <= 0) {
        this.logger.warn(`中奖返现跳过：金额异常 (order=${orderId}, total=${totalFen}, refund=${refundFen})`);
        return;
      }
      let refundedAt = new Date().toISOString();
      // Mock 通道：测试单未真实收款，跳过微信退款，直接落库模拟退款（与主动退款的 mock 行为保持一致）
      if (payment.channel === 'mock' || String(payment.transaction_id || '').startsWith('mock_')) {
        const { error: mockErr } = await this.client
          .from('payments')
          .update({
            refund_amount: Math.round((Number(payment.refund_amount || 0) + refundFen / 100) * 100) / 100,
            refunded_at: refundedAt,
            updated_at: refundedAt,
          })
          .eq('id', payment.id);
        if (mockErr) {
          this.logger.error(`Mock 中奖返现存档失败 record=${recordId}: ${mockErr.message}`);
          return;
        }
        await this.markPrizeRefunded(recordId, refundedAt);
        this.logger.log(`Mock 通道中奖返现 ¥${(refundFen / 100).toFixed(2)}（测试单模拟退款）record=${recordId}`);
        return;
      }
      // 微信通道：缺少可退款的交易号时按失败处理，回写退款失败状态，便于人工补退
      const outTradeNo = (payment as any).out_trade_no || payment.id.replace(/-/g, '');
      if (!payment.transaction_id && !outTradeNo) {
        throw new Error('支付单缺失微信交易号，无法原路退款');
      }
      const outRefundNo = `${outRefundPrefix}${Date.now()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const result = await this.wechatPay.createRefund({
        transactionId: payment.transaction_id || undefined,
        outTradeNo: payment.transaction_id ? undefined : outTradeNo,
        outRefundNo,
        refundFen,
        totalFen,
        reason,
      });
      const channelRefundNo = result?.refund_id || '';
      refundedAt = new Date().toISOString();
      // 累加已退金额到支付单（用户主动退款流程会读取，防止重复全额退款）
      await this.client
        .from('payments')
        .update({
          refund_amount: Math.round((Number(payment.refund_amount || 0) + refundFen / 100) * 100) / 100,
          refunded_at: refundedAt,
          updated_at: refundedAt,
        })
        .eq('id', payment.id);
      // 回写中奖记录退款状态与返现时间（消费者端"已退款"状态与到账时间据此展示）
      await this.markPrizeRefunded(recordId, refundedAt);
      this.logger.log(
        `中奖返现已受理：record=${recordId} order=${orderId} refund=${(refundFen / 100).toFixed(2)}元 reason=${reason} channel=${channelRefundNo}`
      );
    } catch (err: any) {
      // 退款失败：回写失败状态，前端展示"退款失败"提示，等待人工补退
      await this.client
        .from('lottery_records')
        .update({ refund_status: 'refund_failed' })
        .eq('id', recordId)
        .in('refund_status', ['pending', 'redeemed']);
      this.logger.error(`中奖返现失败（需人工介入补退）: record=${recordId} order=${orderId} reason=${reason}`, err?.message || err);
    }
  }

  /** 中奖返现成功：标记记录为已退款（refunded），并写入返现时间 */
  private async markPrizeRefunded(recordId: string, refundedAt: string): Promise<void> {
    const { error } = await this.client
      .from('lottery_records')
      .update({ refund_status: 'refunded', refunded_at: refundedAt })
      .eq('id', recordId);
    if (error) {
      this.logger.error(`中奖返现状态回写失败 record=${recordId}: ${error.message}`);
    }
  }

  // ========== 商品兑换码核销 ==========

  async redeemProduct(redemptionCode: string, merchantUserId: string, ipAddress: string = ''): Promise<LotteryRecord> {
    const { data: record, error } = await this.client
      .from('lottery_records')
      .select('*')
      .eq('redemption_code', redemptionCode)
      .eq('is_winner', true)
      .maybeSingle();
    if (error) throw new Error(`查询兑换记录失败: ${error.message}`);
    if (!record) throw new NotFoundException('兑换码无效');

    const recordData = record as LotteryRecord;
    // 订单已退款，奖品已作废的不能兑换
    if (recordData.refund_status === 'voided') {
      throw new BadRequestException('关联订单已退款，该奖品已作废');
    }
    if (recordData.refund_status === 'redeemed') {
      throw new BadRequestException('该商品已兑换过');
    }

    // 检查兑奖有效期（优先奖品单品有效期，其次全局设置）
    const prizeValidity = await this.getPrizeValidityHours(recordData.prize_id);
    const expiryHours = prizeValidity ?? await this.getRedemptionExpiryHours();
    const createdAt = new Date(recordData.created_at).getTime();
    const expiresAt = createdAt + expiryHours * 3600 * 1000;
    if (Date.now() > expiresAt) {
      throw new BadRequestException(`兑奖已过期（有效期${expiryHours}小时）`);
    }

    // 原子核销：以 refund_status 为条件更新，避免并发扫码导致重复核销。
    // 若影响行数为 0，说明该奖品已被其他请求核销或状态已变更。
    const { data: updated, error: updateError } = await this.client
      .from('lottery_records')
      .update({ refund_status: 'redeemed', redeemed_at: new Date().toISOString(), redeemed_by: merchantUserId })
      .eq('id', recordData.id)
      .neq('refund_status', 'redeemed')
      .neq('refund_status', 'voided')
      .select()
      .maybeSingle();
    if (updateError) throw new Error(`更新兑换状态失败: ${updateError.message}`);
    if (!updated) {
      throw new BadRequestException('该商品已被核销或状态已变更，请勿重复扫码');
    }

    // 消消乐游戏奖品：同步回写对局领奖状态，保证商家端与抽奖记录一致
    if (String(recordData.id || '').startsWith('mg_')) {
      await this.client
        .from('match_game_draws')
        .update({ refund_status: 'redeemed' })
        .eq('session_id', String(recordData.id).slice(3));
    }

    // 写入操作日志
    await this.logOperation({
      user_id: merchantUserId,
      action: 'redeem',
      user_weight: 0,
      prize_id: recordData.prize_id || undefined,
      prize_name: recordData.prize_name || undefined,
      is_winner: true,
      ip_address: ipAddress,
      detail: { redemption_code: redemptionCode, winner_user_id: recordData.user_id },
    });

    // 通知12：奖品核销成功通知
    await this.notificationService.notify(recordData.user_id, 'prize_redeemed', {
      prize_name: recordData.prize_name || '奖品',
    });

    return updated as LotteryRecord;
  }

  /** 查询兑换码状态（商家扫码后先查状态，再确认核销） */
  async checkRedemptionCode(redemptionCode: string): Promise<{
    record_id: string;
    prize_name: string;
    product_name: string;
    product_value: number | null;
    prize_type: string;
    user_id: string;
    redemption_code: string;
    refund_status: string;
    created_at: string;
    redeemed: boolean;
    expired: boolean;
    redemption_expiry_hours: number;
  }> {
    const { data: record, error } = await this.client
      .from('lottery_records')
      .select('id, prize_name, prize_id, user_id, order_id, redemption_code, refund_status, created_at')
      .eq('redemption_code', redemptionCode)
      .eq('is_winner', true)
      .maybeSingle();
    if (error) throw new Error(`查询兑换码失败: ${error.message}`);
    if (!record) throw new NotFoundException('兑换码无效');

    // 补充奖品商品信息（含单品有效期）：优先按 prize_id 匹配，回退按名称匹配
    let productName = '';
    let productValue: number | null = null;
    let prizeValidity: number | null = null;
    let prizeType = '';
    const r = record as any;
    if (r.prize_id || r.prize_name) {
      let prize: any = null;
      if (r.prize_id) {
        const { data: prizeById } = await this.client
          .from('prizes')
          .select('prize_type, product_name, product_value, validity_hours')
          .eq('id', r.prize_id)
          .maybeSingle();
        prize = prizeById;
      }
      if (!prize && r.prize_name) {
        const { data: prizeByName } = await this.client
          .from('prizes')
          .select('prize_type, product_name, product_value, validity_hours')
          .eq('name', r.prize_name)
          .maybeSingle();
        prize = prizeByName;
      }
      if (prize) {
        prizeType = (prize as any).prize_type || '';
        productName = (prize as any).product_name || '';
        productValue = (prize as any).product_value ?? null;
        const vh = (prize as any).validity_hours;
        prizeValidity = typeof vh === 'number' && vh > 0 ? vh : null;
      }
    }

    // 霸王餐奖品：商品名回退为订单套餐名（霸王餐商品即所购套餐）
    if (!productName && (prizeType === 'free_meal' || /霸王餐|免单/.test(r.prize_name || '')) && r.order_id) {
      const { data: order } = await this.client
        .from('orders')
        .select('package_name')
        .eq('id', r.order_id)
        .maybeSingle();
      productName = (order as any)?.package_name || '';
    }

    const expiryHours = prizeValidity ?? await this.getRedemptionExpiryHours();
    return {
      record_id: r.id,
      prize_name: r.prize_name || '',
      product_name: productName,
      product_value: productValue,
      prize_type: prizeType,
      user_id: r.user_id,
      redemption_code: r.redemption_code,
      refund_status: r.refund_status || '',
      created_at: r.created_at,
      redeemed: r.refund_status === 'redeemed',
      expired: this.isRedemptionExpired(r.created_at, expiryHours),
      redemption_expiry_hours: expiryHours,
    };
  }

  /** 检查核销是否已过期（优先使用奖品单品有效期） */
  private isRedemptionExpired(createdAt: string, expiryHoursOverride?: number | null): boolean {
    const expiryHours = expiryHoursOverride ?? (this.settingsCache as any)?.redemption_expiry_hours ?? 72;
    const created = new Date(createdAt).getTime();
    const expiresAt = created + expiryHours * 3600 * 1000;
    return Date.now() > expiresAt;
  }

  /** 通过 prize_id 获取奖品单品有效期（小时），未设置返回 null */
  private async getPrizeValidityHours(prizeId?: string | null): Promise<number | null> {
    if (!prizeId) return null;
    const { data } = await this.client
      .from('prizes')
      .select('validity_hours')
      .eq('id', prizeId)
      .maybeSingle();
    const hours = (data as any)?.validity_hours;
    return typeof hours === 'number' && hours > 0 ? hours : null;
  }

  /** 获取兑奖有效期（小时） */
  async getRedemptionExpiryHours(): Promise<number> {
    const { data } = await this.client
      .from('lottery_settings')
      .select('redemption_expiry_hours')
      .limit(1)
      .maybeSingle();
    return (data as any)?.redemption_expiry_hours ?? 72;
  }

  /** 生成核销二维码（上传到TOS，返回URL） */
  async generateRedemptionQRCode(recordId: string): Promise<{ qrcode: string; redemption_code: string; prize_name: string; expired: boolean; redemption_expiry_hours: number; expiry_date: string; expiry_hours: number; created_at: string }> {
    // 先查个人抽奖记录（lottery_records）；查不到则回退查组队抽奖成员记录（team_lottery_members）
    // 前端中奖记录页 team 记录（lottery_type='team'）的 id 是 team_lottery_members 主键，必须兼容，否则 404
    const { data: record, error } = await this.client
      .from('lottery_records')
      .select('id, redemption_code, prize_name, prize_id, is_winner, refund_status, created_at')
      .eq('id', recordId)
      .maybeSingle();
    if (error) throw new Error(`查询记录失败: ${error.message}`);

    let r: any = record;
    if (!r) {
      const { data: member, error: memberError } = await this.client
        .from('team_lottery_members')
        .select('id, group_id, redemption_code, prize_name, prize_id, prize_type, is_winner, refund_status, refunded_at, drew_at, created_at')
        .eq('id', recordId)
        .maybeSingle();
      if (memberError) throw new Error(`查询记录失败: ${memberError.message}`);
      if (member) {
        const m = member as any;
        const { data: group, error: groupError } = await this.client
          .from('team_lottery_groups')
          .select('leader_refunded')
          .eq('id', m.group_id)
          .maybeSingle();
        if (groupError) throw new Error(`查询队伍状态失败: ${groupError.message}`);
        r = { ...m, leader_refunded: !!(group as any)?.leader_refunded, created_at: m.created_at || m.drew_at };
      }
    }
    if (!r) throw new NotFoundException('抽奖记录不存在');

    if (r.leader_refunded) throw new BadRequestException('队长已发起返现，本队奖品均已失效');
    if (!r.is_winner) throw new BadRequestException('未中奖，无法生成核销码');
    if (!r.redemption_code) throw new BadRequestException('该奖品无核销码（仅商品类奖品支持核销）');
    if (r.refund_status === 'voided') throw new BadRequestException('该奖品已作废，无法查看核销码');
    if (r.refund_status === 'refunded' || r.refund_status === 'refund_failed') {
      throw new BadRequestException('该奖品对应订单已原路退款，无需核销');
    }

    // 生成 QR code PNG buffer
    const qrBuffer = await QRCode.toBuffer(r.redemption_code, {
      width: 400,
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' },
    });

    const fileName = `lottery-qrcode-${r.redemption_code}.png`;

    // 上传二维码图片：优先七牛（小程序已配置其 CDN 域名白名单），失败回退 TOS
    let qrcodeUrl: string;
    if (await this.qiniuService.isConfigured()) {
      try {
        const uploaded = await this.qiniuService.uploadBuffer(qrBuffer, fileName, 'image/png');
        qrcodeUrl = uploaded.url;
      } catch (e) {
        this.logger.warn(`[Lottery] 七牛上传二维码失败，回退平台对象存储: ${(e as Error)?.message || e}`);
        qrcodeUrl = await this.uploadQrcodeToTos(qrBuffer, fileName);
      }
    } else {
      qrcodeUrl = await this.uploadQrcodeToTos(qrBuffer, fileName);
    }

    const prizeValidity = await this.getPrizeValidityHours(r.prize_id);
    const expiryHours = prizeValidity ?? await this.getRedemptionExpiryHours();
    const createdAt = new Date(r.created_at).getTime();
    const expiresAt = new Date(createdAt + expiryHours * 3600 * 1000);

    return {
      qrcode: qrcodeUrl,
      redemption_code: r.redemption_code,
      prize_name: r.prize_name || '',
      expired: this.isRedemptionExpired(r.created_at, expiryHours),
      redemption_expiry_hours: expiryHours,
      expiry_date: expiresAt.toISOString(),
      expiry_hours: expiryHours,
      created_at: r.created_at,
    };
  }

  /** 二维码兜底上传到平台对象存储（TOS），返回签名 URL（有效期 30 天） */
  private async uploadQrcodeToTos(qrBuffer: Buffer, fileName: string): Promise<string> {
    const key = await this.storage.uploadFile({
      fileContent: qrBuffer,
      fileName,
      contentType: 'image/png',
    });
    return this.storage.generatePresignedUrl({
      key,
      expireTime: 315360000, // 10 年长期有效
    });
  }

  // ========== 查询接口 ==========

  async getRecordByOrderId(orderId: string): Promise<any | null> {
    const { data, error } = await this.client
      .from('lottery_records')
      .select('*')
      .eq('order_id', orderId)
      .maybeSingle();
    if (error) throw new Error(`查询抽奖记录失败: ${error.message}`);
    if (!data) return null;
    // 复用 getRecordById 的联表补充（prize_type / 有效期 / 过期状态等）
    return this.getRecordById((data as any).id);
  }

  /**
   * 查询订单的抽奖参与状态（普通抽奖与组队抽奖互斥的前置检查）
   * normal=已普通抽奖；team=已参与组队（团长或团员）；null=未参与任何抽奖
   */
  async getOrderLotteryStatus(orderId: string): Promise<{ participated: boolean; type: 'normal' | 'team' | null }> {
    if (!orderId) return { participated: false, type: null };
    const { data: rec, error: e1 } = await this.client
      .from('lottery_records')
      .select('id')
      .eq('order_id', orderId)
      .limit(1)
      .maybeSingle();
    if (e1) throw new Error(`查询订单抽奖状态失败: ${e1.message}`);
    if (rec) return { participated: true, type: 'normal' };
    const { data: asLeader } = await this.client
      .from('team_lottery_groups')
      .select('id')
      .eq('leader_order_id', orderId)
      .limit(1)
      .maybeSingle();
    if (asLeader) return { participated: true, type: 'team' };
    const { data: asMember } = await this.client
      .from('team_lottery_members')
      .select('id')
      .eq('order_id', orderId)
      .limit(1)
      .maybeSingle();
    if (asMember) return { participated: true, type: 'team' };
    return { participated: false, type: null };
  }

  async getRecordById(recordId: string): Promise<any> {
    const { data, error } = await this.client
      .from('lottery_records')
      .select('*')
      .eq('id', recordId)
      .maybeSingle();
    if (error) throw new Error(`查询抽奖记录失败: ${error.message}`);
    if (!data) return null;

    const record = data as any;

    // 联表补充奖品详情（含单品有效期）
    let prizeValidity: number | null = null;
    if (record.prize_id) {
      const { data: prize } = await this.client
        .from('prizes')
        .select('prize_type, product_name, product_value, coupon_amount, coupon_min_spend, discount_rate, discount_cap, validity_hours, image_url')
        .eq('id', record.prize_id)
        .maybeSingle();
      if (prize) {
        record.prize_type = (prize as any).prize_type;
        record.product_name = (prize as any).product_name;
        record.product_value = (prize as any).product_value;
        record.coupon_amount = (prize as any).coupon_amount;
        record.coupon_min_spend = (prize as any).coupon_min_spend;
        record.discount_rate = parseFloat((prize as any).discount_rate || '0');
        record.discount_cap = parseFloat((prize as any).discount_cap || '0');
        // 奖品图（win 分享封面用：有奖品图优先奖品图）
        if ((prize as any).image_url) {
          record.prize_image = (prize as any).image_url;
        }
        // 折扣券：重算是否触发封顶（理论优惠 > 实际返还）
        if ((prize as any).prize_type === 'coupon') {
          const { data: order } = await this.client
            .from('orders')
            .select('price, quantity')
            .eq('id', record.order_id)
            .maybeSingle();
          if (order) {
            const orderTotal = parseFloat((order as any).price || '0') * ((order as any).quantity || 1);
            const raw = Math.round((orderTotal * (10 - record.discount_rate) / 10) * 100) / 100;
            record.order_total = orderTotal;
            record.discount_capped = record.discount_cap > 0 && raw > parseFloat(record.refund_amount || '0');
          }
        }
        const vh = (prize as any).validity_hours;
        prizeValidity = typeof vh === 'number' && vh > 0 ? vh : null;
      }
    }

    // 补充订单套餐名：霸王餐奖品的"具体商品"即用户所购套餐（附商家信息）
    if (record.is_winner && record.order_id) {
      const { data: order } = await this.client
        .from('orders')
        .select('package_name, shop_name')
        .eq('id', record.order_id)
        .maybeSingle();
      const orderPackageName = (order as any)?.package_name || '';
      if (orderPackageName) {
        record.order_package_name = orderPackageName;
        const isFreeMealPrize = record.prize_type === 'free_meal' || /霸王餐|免单/.test(record.prize_name || '');
        if (isFreeMealPrize && !record.product_name) {
          record.product_name = orderPackageName;
        }
      }
      const shopName = (order as any)?.shop_name || '';
      if (shopName) {
        record.shop_name = shopName;
        // 联表补商家地址与位置（中奖时间久了能认出是哪家门店）
        const { data: shop } = await this.client
          .from('merchants')
          .select('address, latitude, longitude')
          .eq('name', shopName)
          .limit(1);
        if (shop && shop.length > 0) {
          const shopRow = shop[0] as any;
          const toNum = (v: unknown): number | null => {
            const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
            return Number.isFinite(n) ? n : null;
          };
          const latitude = toNum(shopRow.latitude);
          const longitude = toNum(shopRow.longitude);
          if (latitude !== null && longitude !== null) {
            record.shop_latitude = latitude;
            record.shop_longitude = longitude;
          }
          if (shopRow.address) record.shop_address = shopRow.address;
        }
      }
    }

    // 补充过期信息（优先奖品单品有效期）
    if (record.redemption_code) {
      const expiryHours = prizeValidity ?? await this.getRedemptionExpiryHours();
      record.expired = this.isRedemptionExpired(record.created_at, expiryHours);
      record.redemption_expiry_hours = expiryHours;
      // 计算过期时间
      const createdAt = new Date(record.created_at).getTime();
      const expiresAt = new Date(createdAt + expiryHours * 3600 * 1000);
      record.expiry_date = expiresAt.toISOString();
      record.expiry_hours = expiryHours;
    }

    return record;
  }

  /** 经纬度归一化（数据库中可能以 varchar 存储） */
  private toCoord(v: unknown): number | null {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  async getUserRecords(userId: string): Promise<any[]> {
    const { data, error } = await this.client
      .from('lottery_records')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new Error(`查询用户抽奖记录失败: ${error.message}`);
    const records = (data as LotteryRecord[]) || [];
    if (records.length === 0) return [];

    // 联表补充奖品详情（类型、优惠券金额、商品信息、单品有效期等）
    const prizeIds = [...new Set(records.map(r => r.prize_id).filter(Boolean))];
    const prizeMap = new Map<string, any>();
    if (prizeIds.length > 0) {
      const { data: prizes } = await this.client
        .from('prizes')
        .select('id, name, prize_type, coupon_amount, coupon_min_spend, discount_rate, discount_cap, product_name, product_value, image_url, validity_hours')
        .in('id', prizeIds);
      (prizes || []).forEach((p: any) => prizeMap.set(p.id, p));
    }

    // 对 id 匹配失败的记录（奖品被删除重建导致 prize_id 为孤儿引用），按奖品名称回退匹配
    const prizeNameMap = new Map<string, any>();
    const unmatchedNames = [
      ...new Set(
        records
          .filter(r => r.prize_id && !prizeMap.has(r.prize_id) && r.prize_name)
          .map(r => r.prize_name),
      ),
    ];
    if (unmatchedNames.length > 0) {
      const { data: namePrizes } = await this.client
        .from('prizes')
        .select('id, name, prize_type, coupon_amount, coupon_min_spend, discount_rate, discount_cap, product_name, product_value, image_url, validity_hours')
        .in('name', unmatchedNames);
      (namePrizes || []).forEach((p: any) => prizeNameMap.set(p.name, p));
    }

    const globalExpiryHours = await this.getRedemptionExpiryHours();

    // 批量补充订单套餐名：霸王餐奖品的"具体商品"即用户所购套餐（附商家信息）
    const orderIds = [...new Set(records.map(r => r.order_id).filter(Boolean))];
    const orderMap = new Map<string, any>();
    if (orderIds.length > 0) {
      const { data: orders } = await this.client
        .from('orders')
        .select('id, package_name, shop_name')
        .in('id', orderIds);
      (orders || []).forEach((o: any) => orderMap.set(o.id, o));
    }

    // 批量补商家地址与位置（中奖时间久了能认出是哪家门店）
    const shopNames = [...new Set([...orderMap.values()].map(o => o.shop_name).filter(Boolean))];
    const shopMap = new Map<string, { address: string; latitude: number | null; longitude: number | null }>();
    if (shopNames.length > 0) {
      const { data: shops } = await this.client
        .from('merchants')
        .select('name, address, latitude, longitude')
        .in('name', shopNames);
      (shops || []).forEach((s: any) => {
        // 独立坐标列（varchar 存储，需转数字）
        shopMap.set(s.name, {
          address: s.address || '',
          latitude: this.toCoord(s.latitude),
          longitude: this.toCoord(s.longitude),
        });
      });
    }

    // 消消乐游戏抽奖（mg_<sessionId>，与订单无关）：按对局关联门店补充门店信息
    const gameShopMap = new Map<
      string,
      { name: string; address: string; latitude: number | null; longitude: number | null }
    >();
    const gameSessionIds = records
      .map(r => String(r.id || ''))
      .filter(id => id.startsWith('mg_'))
      .map(id => id.slice(3))
      .filter(Boolean);
    if (gameSessionIds.length > 0) {
      const { data: gameSessions } = await this.client
        .from('match_game_sessions')
        .select('id, merchant_id')
        .in('id', gameSessionIds);
      const gameMerchantIds = [
        ...new Set(((gameSessions as any[]) || []).map(s => Number(s.merchant_id)).filter(Boolean)),
      ];
      const gameMerchantMap = new Map<number, any>();
      if (gameMerchantIds.length > 0) {
        const { data: gameMerchants } = await this.client
          .from('merchants')
          .select('id, name, address, latitude, longitude')
          .in('id', gameMerchantIds);
        ((gameMerchants as any[]) || []).forEach(m => gameMerchantMap.set(Number(m.id), m));
      }
      ((gameSessions as any[]) || []).forEach(s => {
        const m = gameMerchantMap.get(Number(s.merchant_id));
        if (!m) return;
        gameShopMap.set(`mg_${s.id}`, {
          name: m.name || '',
          address: m.address || '',
          latitude: this.toCoord(m.latitude),
          longitude: this.toCoord(m.longitude),
        });
      });
    }

    const normalMapped = records.map(r => {
      const prize = (r.prize_id ? prizeMap.get(r.prize_id) : null) || (r.prize_name ? prizeNameMap.get(r.prize_name) : null);
      const orderRow = r.order_id ? orderMap.get(r.order_id) : null;
      const orderPackageName = orderRow?.package_name || '';
      const orderShopName = orderRow?.shop_name || '';
      const orderShop = orderShopName ? shopMap.get(orderShopName) || null : null;
      // 消消乐等无订单来源的记录：门店信息来自对局关联门店
      const gameShop = String(r.id || '').startsWith('mg_') ? gameShopMap.get(String(r.id)) || null : null;
      const finalShopName = orderShopName || gameShop?.name || '';
      const isFreeMealPrize = prize?.prize_type === 'free_meal' || /霸王餐|免单/.test(r.prize_name || '');
      // 退款/核销状态归一化：refunded / refund_failed（已返现）与 redeemed（已核销）都要回传给前端
      const rawRefundStatus = (r as any).refund_status;
      const normalizedRefundStatus = ['refunded', 'refund_failed', 'redeemed'].includes(rawRefundStatus)
        ? rawRefundStatus
        : null;
      const isRefundedStatus = normalizedRefundStatus === 'refunded' || normalizedRefundStatus === 'refund_failed';
      // 霸王餐中奖已全额原路退款 → 无需再展示核销码（已核销仍保留核销码，便于查看核销记录）
      const hideRedemptionCode = isFreeMealPrize && isRefundedStatus;
      const result: any = {
        ...r,
        refund_status: normalizedRefundStatus,
        redemption_code: hideRedemptionCode ? null : r.redemption_code,
        lottery_type: 'normal',
        prize_type: prize?.prize_type || '',
        coupon_amount: prize?.coupon_amount ?? null,
        coupon_condition: prize?.coupon_min_spend ?? null,
        discount_rate: parseFloat(prize?.discount_rate || '0'),
        discount_cap: parseFloat(prize?.discount_cap || '0'),
        product_name: prize?.product_name || (isFreeMealPrize ? orderPackageName : ''),
        product_value: prize?.product_value ?? null,
        prize_image: prize?.image_url || '',
        order_package_name: orderPackageName,
        shop_name: finalShopName,
        shop_address: orderShop?.address || gameShop?.address || '',
        shop_latitude: orderShop?.latitude ?? gameShop?.latitude ?? null,
        shop_longitude: orderShop?.longitude ?? gameShop?.longitude ?? null,
      };
      // 补充过期信息（优先奖品单品有效期）
      if (result.redemption_code) {
        const prizeVh = prize?.validity_hours;
        const expiryHours = (typeof prizeVh === 'number' && prizeVh > 0 ? prizeVh : null) ?? globalExpiryHours;
        const createdAt = new Date(r.created_at).getTime();
        const expiresAt = new Date(createdAt + expiryHours * 3600 * 1000);
        result.expired = Date.now() > expiresAt.getTime();
        result.expiry_date = expiresAt.toISOString();
        result.expiry_hours = expiryHours;
      }
      return result;
    });

    // 合并组队抽奖记录（含实时队伍状态）
    const { data: teamRows } = await this.client
      .from('team_lottery_members')
      .select('*, team_lottery_groups!inner(id, invite_code, team_size, current_count, status, leader_user_id, leader_refunded, package_id, merchant_id, expires_at)')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    let teamMapped: any[] = [];
    if (teamRows && teamRows.length > 0) {
      const teamList = (teamRows as any[]).map(row => ({
        ...(row as any),
        team_lottery_groups: Array.isArray((row as any).team_lottery_groups) ? (row as any).team_lottery_groups[0] : (row as any).team_lottery_groups,
      }));
      const teamPkgIds = [...new Set(teamList.map(m => m.team_lottery_groups?.package_id).filter(Boolean))];
      const teamPkgMap = new Map<string, any>();
      if (teamPkgIds.length > 0) {
        const { data: pkgs } = await this.client
          .from('packages')
          .select('id, name, cover_image')
          .in('id', teamPkgIds);
        (pkgs || []).forEach((p: any) => teamPkgMap.set(p.id, p));
      }
      // 批量补门店名称 / 地址 / 坐标：组队抽奖记录也要能认出是哪家门店，并支持导航
      const teamMerchantIds = [...new Set(teamList.map(m => m.team_lottery_groups?.merchant_id).filter(Boolean))];
      const teamShopMap = new Map<any, { name: string; address: string; latitude: number | null; longitude: number | null }>();
      if (teamMerchantIds.length > 0) {
        const { data: teamShops } = await this.client
          .from('merchants')
          .select('id, name, address, latitude, longitude')
          .in('id', teamMerchantIds);
        (teamShops || []).forEach((s: any) => {
          teamShopMap.set(s.id, {
            name: s.name || '',
            address: s.address || '',
            latitude: this.toCoord(s.latitude),
            longitude: this.toCoord(s.longitude),
          });
        });
      }
      teamMapped = teamList.map(m => {
        const g = m.team_lottery_groups;
        const pkg = g?.package_id ? teamPkgMap.get(g.package_id) : null;
        const teamShop = g?.merchant_id ? teamShopMap.get(g.merchant_id) || null : null;
        const isLeader = g ? m.user_id === g.leader_user_id : false;
        // 组队霸王餐：已全额原路退款（仅团长场景）→ 不再展示核销码
        const memberPrizeType = m.prize_type || '';
        const memberIsFreeMeal = memberPrizeType === 'free_meal' || /霸王餐|免单/.test(m.prize_name || '');
        // 保留原始状态：refunded/refund_failed（已返现）与 redeemed（已核销）都要回传给前端
        const memberRawStatus = (m as any).refund_status;
        const memberRefundStatus = g?.leader_refunded
          ? 'voided'
          : (['refunded', 'refund_failed', 'redeemed'].includes(memberRawStatus) ? memberRawStatus : null);
        // 团长已发起返现：整队奖品（含团员）全部失效，不再展示核销码（已核销仍保留，便于查看核销记录）
        const memberIsRefunded = memberRefundStatus === 'refunded' || memberRefundStatus === 'refund_failed';
        const hideMemberRedemptionCode = !!g?.leader_refunded || (memberIsFreeMeal && memberIsRefunded);
        // 实时状态：组队中(active)但已过截止时间 → 视为组队失败(expired)，无需等后台定时清扫
        const groupNow = new Date().toISOString();
        const effectiveTeamStatus = g?.status === 'active' && g?.expires_at && g.expires_at <= groupNow
          ? 'expired'
          : (g?.status ?? null);
        let teamStatusText = '';
        if (g?.leader_refunded) teamStatusText = '团长已发起返现，本次活动已结束';
        else if (effectiveTeamStatus === 'active') teamStatusText = `组队中 ${g.current_count || 0}/${g.team_size || 0} 人`;
        else if (effectiveTeamStatus === 'full') teamStatusText = m.is_winner ? '已成团，已开奖' : '已成团';
        else if (effectiveTeamStatus === 'expired') teamStatusText = '本次活动已结束';
        return {
          id: m.id,
          order_id: m.order_id || null,
          user_id: m.user_id,
          prize_id: m.prize_id || null,
          prize_name: m.prize_name || (m.is_winner ? '奖品' : (g?.status === 'drawed' ? '谢谢参与' : '')),
          prize_type: m.prize_type || '',
          is_winner: !!m.is_winner,
          coupon_amount: m.coupon_amount ?? null,
          coupon_condition: m.coupon_min_spend ?? null,
          discount_rate: m.discount_rate ?? 0,
          discount_cap: m.discount_cap ?? 0,
          // 非霸王餐奖品：不要把所购套餐当成"具体商品"，避免误显示成套餐名
          product_name: m.product_name || (memberIsFreeMeal ? pkg?.name || '' : ''),
          product_value: null,
          prize_image: m.image_url || m.prize_image || '',
          redemption_code: hideMemberRedemptionCode ? null : (m.redemption_code || null),
          refund_amount: m.refund_amount ?? null,
          refund_status: memberRefundStatus,
          refunded_at: (m as any).refunded_at || null,
          created_at: m.created_at || m.drew_at,
          order_package_name: pkg?.name || '',
          shop_name: teamShop?.name || '',
          shop_address: teamShop?.address || '',
          shop_latitude: teamShop?.latitude ?? null,
          shop_longitude: teamShop?.longitude ?? null,
          lottery_type: 'team',
          team_group_id: m.group_id,
          team_invite_code: effectiveTeamStatus === 'active' ? (g?.invite_code || '') : '',
          merchant_id: g?.merchant_id ?? null,
          package_id: g?.package_id ?? null,
          team_role: isLeader ? 'leader' : 'member',
          team_size: g?.team_size ?? null,
          team_current_count: g?.current_count ?? null,
          team_status: effectiveTeamStatus,
          team_status_text: teamStatusText,
          leader_refunded: g?.leader_refunded ?? false,
        };
      });
    }

    const combined = [...normalMapped, ...teamMapped].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
    return combined;
  }

  /** 获取门店全部抽奖记录（商家看自己门店，管理员看全平台；包含普通 + 组队） */
  async getMerchantLotteryRecords(userId: string, type?: string): Promise<any[]> {
    // 确认用户身份
    const { data: user } = await this.client
      .from('users')
      .select('role, merchant_id')
      .eq('user_id', userId)
      .single();
    if (!user || (user.role !== 'merchant' && user.role !== 'admin')) {
      throw new Error('无权限查看门店抽奖记录');
    }

    // 商家用户：先拿到本门店订单 id 集合与套餐 id 集合，用于过滤两类抽奖记录
    let merchantOrderIds: Set<string> | null = null;
    let merchantPackageIds: string[] | null = null;
    if (user.role === 'merchant' && user.merchant_id) {
      const { data: packages } = await this.client
        .from('packages')
        .select('id')
        .eq('merchant_id', user.merchant_id);
      merchantPackageIds = (packages || []).map((p: any) => p.id);
      merchantOrderIds = new Set<string>();
      if (merchantPackageIds.length > 0) {
        const { data: orders } = await this.client
          .from('orders')
          .select('id')
          .in('package_id', merchantPackageIds);
        (orders || []).forEach((o: any) => merchantOrderIds!.add(o.id));
      }
    }

    const globalExpiryHours = await this.getRedemptionExpiryHours();
    const wantType = type || 'all';
    let normalRecords: any[] = [];
    let teamRecords: any[] = [];

    // 普通抽奖记录
    if (wantType === 'all' || wantType === 'normal') {
      const { data: rows, error } = await this.client
        .from('lottery_records')
        .select('*, prizes(prize_type, validity_hours)')
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) throw new Error(`查询门店抽奖记录失败: ${error.message}`);

      let records = (rows as any[]) || [];
      if (merchantOrderIds) {
        records = records.filter(r => r.order_id && merchantOrderIds.has(r.order_id));
      }
      normalRecords = records;
    }

    // 组队抽奖记录
    if (wantType === 'all' || wantType === 'team') {
      let teamQuery = this.client
        .from('team_lottery_members')
        .select('*, team_lottery_groups!inner(*)')
        .order('created_at', { ascending: false })
        .limit(300);
      if (user.role === 'merchant' && user.merchant_id) {
        teamQuery = teamQuery.eq('team_lottery_groups.merchant_id', user.merchant_id);
      }
      const { data: rows, error } = await teamQuery;
      if (error) throw new Error(`查询组队抽奖记录失败: ${error.message}`);
      teamRecords = (rows as any[]) || [];
    }

    // 合并两类记录的用户 id
    const recordUserIds = [...new Set([
      ...normalRecords.map(r => r.user_id).filter(Boolean),
      ...teamRecords.map(r => r.user_id).filter(Boolean),
    ])];

    // 补充中奖用户信息（昵称、手机号）
    const userMap = new Map<string, any>();
    if (recordUserIds.length > 0) {
      const { data: users } = await this.client
        .from('users')
        .select('user_id, nick_name, phone')
        .in('user_id', recordUserIds);
      (users || []).forEach((u: any) => userMap.set(u.user_id, u));
    }

    // 补充奖品对应的商家名称
    const prizeIds = [...new Set([
      ...normalRecords.map(r => r.prize_id).filter(Boolean),
      ...teamRecords.map(r => r.prize_id).filter(Boolean),
    ])];
    const prizeMap = new Map<string, any>();
    const merchantNameMap = new Map<number, string>();
    if (prizeIds.length > 0) {
      const { data: prizes } = await this.client
        .from('prizes')
        .select('id, merchant_id, prize_type, validity_hours')
        .in('id', prizeIds);
      (prizes || []).forEach((p: any) => prizeMap.set(p.id, p));
    }
    const merchantIds = [...new Set(Array.from(prizeMap.values()).map((p: any) => p.merchant_id).filter(Boolean))] as number[];
    if (merchantIds.length > 0) {
      const { data: merchants } = await this.client
        .from('merchants')
        .select('id, name')
        .in('id', merchantIds);
      (merchants || []).forEach((m: any) => merchantNameMap.set(m.id, m.name || ''));
    }

    // 映射普通抽奖记录
    const mappedNormal = normalRecords.map(r => {
      const prizeInfo = Array.isArray(r.prizes) ? r.prizes[0] : r.prizes;
      const prize = prizeInfo || prizeMap.get(r.prize_id);
      const prizeType = prize?.prize_type;
      const prizeVh = prize?.validity_hours;
      const expiryHours = (typeof prizeVh === 'number' && prizeVh > 0 ? prizeVh : null) ?? globalExpiryHours;
      const u = userMap.get(r.user_id);
      const merchantId = prize?.merchant_id ?? null;
      const rawRefundStatus = (r as any).refund_status;
      const normalizedRefundStatus = ['refunded', 'refund_failed', 'redeemed'].includes(rawRefundStatus)
        ? rawRefundStatus
        : null;
      const result: any = {
        ...r,
        refund_status: normalizedRefundStatus,
        prizes: undefined,
        prize_type: prizeType || '',
        user_nick_name: u?.nick_name || '',
        user_phone: u?.phone || '',
        merchant_name: merchantId ? merchantNameMap.get(merchantId) || '' : '',
        lottery_type: 'normal',
      };
      if (r.redemption_code) {
        const createdAt = new Date(r.created_at).getTime();
        const expiresAt = new Date(createdAt + expiryHours * 3600 * 1000);
        result.expired = Date.now() > expiresAt.getTime();
        result.expiry_date = expiresAt.toISOString();
        result.expiry_hours = expiryHours;
      }
      return result;
    });

    // 映射组队抽奖记录
    const mappedTeam = teamRecords.map(m => {
      const group = Array.isArray(m.team_lottery_groups) ? m.team_lottery_groups[0] : m.team_lottery_groups;
      const prize = prizeMap.get(m.prize_id);
      const prizeType = prize?.prize_type || m.prize_type;
      const u = userMap.get(m.user_id);
      const merchantId = prize?.merchant_id ?? null;
      const isLeader = m.user_id === group?.leader_user_id;
      return {
        id: m.id,
        order_id: m.order_id || null,
        user_id: m.user_id,
        user_nick_name: u?.nick_name || '',
        user_phone: u?.phone || '',
        prize_id: m.prize_id || null,
        prize_name: m.prize_name || (m.is_winner ? '未知奖品' : '未中奖'),
        prize_type: prizeType || '',
        is_winner: m.is_winner,
        redemption_code: m.redemption_code || null,
        refund_status: ['refunded', 'refund_failed', 'redeemed'].includes((m as any).refund_status) ? (m as any).refund_status : null,
        refund_amount: m.refund_amount || null,
        refunded_at: (m as any).refunded_at || null,
        redeemed_at: (m as any).redeemed_at || null,
        expired: false,
        expiry_date: null,
        created_at: m.created_at || m.drew_at,
        lottery_type: 'team',
        team_group_id: m.group_id || null,
        team_invite_code: group?.invite_code || null,
        team_role: isLeader ? 'leader' : 'member',
        team_size: group?.team_size || null,
        team_current_count: group?.current_count || null,
        team_status: group?.status || null,
        leader_refunded: group?.leader_refunded ?? false,
        merchant_name: merchantId ? merchantNameMap.get(merchantId) || '' : '',
      };
    });

    // 合并并按时间倒序
    const combined = [...mappedNormal, ...mappedTeam];
    combined.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    return combined.slice(0, 300);
  }

  /** 导出门店抽奖记录为 CSV 并上传到对象存储 */
  async exportMerchantRecords(userId: string, status?: string, type?: string): Promise<{ url: string }> {
    const records = await this.getMerchantLotteryRecords(userId, type);

    const getRecordStatus = (r: any): { key: string; label: string } => {
      if (!r.is_winner) return { key: 'loser', label: '未中奖' };
      if (r.refund_status === 'voided') return { key: 'voided', label: '已作废' };
      // 已返现：折扣券中奖即返现、霸王餐原路退款后、或明确标记 refunded
      if (
        r.refund_status === 'refunded' ||
        (r.prize_type === 'coupon' && r.refund_status === 'redeemed') ||
        (r.prize_type === 'free_meal' && r.refunded_at)
      ) {
        return { key: 'refunded', label: '已返现' };
      }
      if (r.refund_status === 'redeemed') return { key: 'redeemed', label: '已核销' };
      if (r.expired) return { key: 'expired', label: '已过期' };
      if (!r.refund_status) return { key: 'pending', label: '待核销' };
      return { key: 'unknown', label: '未知' };
    };

    const prizeTypeMap: Record<string, string> = {
      coupon: '优惠券',
      product: '商品',
      free_meal: '霸王餐',
    };

    const lotteryTypeMap: Record<string, string> = {
      normal: '普通抽奖',
      team: '组队抽奖',
    };

    let filtered = records;
    if (status && status !== 'all') {
      filtered = filtered.filter(r => getRecordStatus(r).key === status);
    }

    const headers = ['序号', '抽奖类型', '用户昵称', '手机号', '奖品名称', '奖品类型', '中奖状态', '奖品状态', '兑换码', '返还金额', '商家名称', '队伍角色', '队伍邀请码', '核销/过期时间', '抽奖时间'];
    const escapeCsv = (value: unknown) => {
      const str = String(value ?? '');
      if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
      return str;
    };
    const formatTime = (value: unknown) => {
      if (!value) return '';
      try {
        return new Date(String(value)).toLocaleString('zh-CN');
      } catch {
        return String(value);
      }
    };
    const rows = filtered.map((r, index) => {
      const statusInfo = getRecordStatus(r);
      let actionTime = '';
      if (statusInfo.key === 'refunded') {
        actionTime = formatTime(r.refunded_at || r.redeemed_at);
      } else if (statusInfo.key === 'redeemed') {
        actionTime = formatTime(r.redeemed_at);
      } else if (statusInfo.key === 'expired' || statusInfo.key === 'pending') {
        actionTime = formatTime(r.expiry_date);
      }
      return [
        index + 1,
        lotteryTypeMap[r.lottery_type] || r.lottery_type || '普通抽奖',
        r.user_nick_name || '匿名用户',
        r.user_phone || '',
        r.is_winner ? r.prize_name : '未中奖',
        prizeTypeMap[r.prize_type] || r.prize_type || '',
        r.is_winner ? '已中奖' : '未中奖',
        statusInfo.label,
        r.redemption_code || '',
        r.refund_amount || '',
        r.merchant_name || '',
        r.lottery_type === 'team' ? (r.team_role === 'leader' ? '团长' : '团员') : '',
        r.team_invite_code || '',
        actionTime,
        r.created_at ? new Date(r.created_at).toLocaleString('zh-CN') : '',
      ].map(escapeCsv).join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const fileName = `lottery-records-${Date.now()}.csv`;

    const key = await this.storage.uploadFile({
      fileContent: Buffer.from(csvContent, 'utf-8'),
      fileName,
      contentType: 'text/csv; charset=utf-8',
    });

    const url = await this.storage.generatePresignedUrl({
      key,
      expireTime: 315360000, // 10 年长期有效
    });

    return { url };
  }

  /** 获取往期中奖名单（中奖记录 + 用户昵称，按时间倒序，最多50条） */
  async getWinners(merchantId?: string): Promise<Array<{
    id: string;
    prize_name: string;
    user_id: string;
    nick_name: string;
    avatar_url: string | null;
    created_at: string;
  }>> {
    // 构建查询：如果有 merchantId，使用 inner join 关联 prizes 表过滤
    const selectFields = merchantId
      ? 'id, prize_name, user_id, created_at, prizes!inner(merchant_id)'
      : 'id, prize_name, user_id, created_at';

    let query = this.client
      .from('lottery_records')
      .select(selectFields)
      .eq('is_winner', true);

    // 商家维度：按奖品归属商家过滤（prizes.merchant_id）
    if (merchantId) {
      query = query.eq('prizes.merchant_id', merchantId);
    }

    query = query.order('created_at', { ascending: false }).limit(50);
    const { data: records, error } = await query;
    if (error) throw new Error(`查询中奖记录失败: ${error.message}`);

    // 类型断言：基础字段来自 lottery_records，prizes 字段可能存在
    const list = (records as unknown as Array<{ id: string; prize_name: string; user_id: string; created_at: string }>) || [];
    if (list.length === 0) return [];

    const userIds = [...new Set(list.map(r => r.user_id))];
    const { data: users } = await this.client
      .from('users')
      .select('user_id, nick_name, avatar_url')
      .in('user_id', userIds);
    const userMap = new Map<string, { nick_name: string; avatar_url: string | null }>();
    (users || []).forEach((u: any) => userMap.set(u.user_id, {
      nick_name: u.nick_name || u.user_id,
      avatar_url: u.avatar_url || null,
    }));

    return list.map(r => ({
      id: r.id,
      prize_name: r.prize_name || '未领取',
      user_id: r.user_id,
      nick_name: userMap.get(r.user_id)?.nick_name || r.user_id,
      avatar_url: userMap.get(r.user_id)?.avatar_url || null,
      created_at: r.created_at,
    }));
  }

  /**
   * 战绩排行榜：按「游戏通关次数」聚合（不统计中奖次数）
   * 通关来源：
   * 1) match_game_sessions.status = 'settled'（翻牌/消消乐类游戏通关并结算）
   * 2) orchard_users.harvested（果园收获，一次收获视为通关一局）
   */
  async getLeaderboard(userId?: string, limit = 20): Promise<{
    scope: 'all';
    list: Array<{
      rank: number;
      user_id: string;
      nick_name: string;
      avatar_url: string | null;
      clear_count: number;
    }>;
    me: {
      rank: number | null;
      clear_count: number;
      nick_name: string;
      avatar_url: string | null;
      on_list: boolean;
    } | null;
    total_players: number;
    total_clears: number;
  }> {
    const counter = new Map<string, number>();
    const addCount = (uid: string | null | undefined, value: number) => {
      if (!uid || !value) return;
      counter.set(uid, (counter.get(uid) || 0) + value);
    };

    // 1) 翻牌 / 消消乐类游戏：通关并结算的会话
    const { data: sessions, error: sessionError } = await this.client
      .from('match_game_sessions')
      .select('user_id')
      .eq('status', 'settled')
      .order('created_at', { ascending: false })
      .limit(5000);
    if (sessionError) throw new Error(`查询通关记录失败: ${sessionError.message}`);
    (sessions || []).forEach((row: { user_id?: string }) => addCount(row.user_id, 1));

    // 2) 果园：收获次数
    const { data: orchardRows, error: orchardError } = await this.client
      .from('orchard_users')
      .select('user_id, harvested')
      .gt('harvested', 0)
      .order('harvested', { ascending: false })
      .limit(2000);
    if (orchardError) throw new Error(`查询果园收获失败: ${orchardError.message}`);
    (orchardRows || []).forEach((row: { user_id?: string; harvested?: number }) =>
      addCount(row.user_id, Number(row.harvested || 0))
    );

    const sorted = Array.from(counter.entries())
      .map(([uid, clearCount]) => ({ user_id: uid, clear_count: clearCount }))
      .sort((a, b) => b.clear_count - a.clear_count);

    const top = sorted.slice(0, Math.max(1, Math.min(limit, 50)));
    const topIds = top.map((t) => t.user_id);
    const userMap = new Map<string, { nick_name: string; avatar_url: string | null }>();
    if (topIds.length > 0) {
      const { data: users } = await this.client
        .from('users')
        .select('user_id, nick_name, avatar_url')
        .in('user_id', topIds);
      (users || []).forEach((u: { user_id: string; nick_name?: string | null; avatar_url?: string | null }) =>
        userMap.set(u.user_id, {
          nick_name: u.nick_name || '神秘团友',
          avatar_url: u.avatar_url || null,
        })
      );
    }

    const list = top.map((item, index) => ({
      rank: index + 1,
      user_id: item.user_id,
      nick_name: userMap.get(item.user_id)?.nick_name || '神秘团友',
      avatar_url: userMap.get(item.user_id)?.avatar_url || null,
      clear_count: item.clear_count,
    }));

    let me: {
      rank: number | null;
      clear_count: number;
      nick_name: string;
      avatar_url: string | null;
      on_list: boolean;
    } | null = null;

    if (userId) {
      const clearCount = counter.get(userId) || 0;
      const { data: userInfo } = await this.client
        .from('users')
        .select('nick_name, avatar_url')
        .eq('user_id', userId)
        .maybeSingle();
      const nickName = (userInfo as { nick_name?: string | null } | null)?.nick_name || '我';
      const avatarUrl = (userInfo as { avatar_url?: string | null } | null)?.avatar_url || null;
      const ahead = sorted.filter((item) => item.clear_count > clearCount).length;
      const onList = list.some((item) => item.user_id === userId);
      me = {
        rank: clearCount > 0 ? ahead + 1 : null,
        clear_count: clearCount,
        nick_name: nickName,
        avatar_url: avatarUrl,
        on_list: onList,
      };
    }

    return {
      scope: 'all',
      list,
      me,
      total_players: sorted.length,
      total_clears: sorted.reduce((sum, item) => sum + item.clear_count, 0),
    };
  }

  /** 获取操作日志（管理后台） */
  async getLogs(limit: number = 100): Promise<any[]> {
    const { data, error } = await this.client
      .from('lottery_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(`查询操作日志失败: ${error.message}`);
    return data || [];
  }

  /**
   * 好友点开助力：被分享的好友实际打开落地页后，给发起人 +1 次助力
   * 合规要求（微信）：助力不得影响发奖概率——分享/助力对抽奖概率的全部加成已下线；
   * 助力改为确定性奖励：累计满 2 位好友助力后，给发起人发放门店 95 折消费券（每人活动周期限 1 张）
   * 同一好友每天对同一发起人仅可助力 1 次
   */
  async assistInviter(inviterId: string, helperId: string) {
    const inviter = String(inviterId || '').trim();
    const helper = String(helperId || '').trim();
    if (!inviter || !helper) throw new BadRequestException('参数不完整');
    if (inviter === helper) throw new BadRequestException('不能给自己助力');

    // 双方账号必须真实存在
    const { data: helperUser, error: helperErr } = await this.client
      .from('users')
      .select('user_id')
      .eq('user_id', helper)
      .maybeSingle();
    if (helperErr) throw new Error(`查询用户失败: ${helperErr.message}`);
    if (!helperUser) throw new BadRequestException('助力账号不存在');

    // 同一好友每天对同一发起人限 1 次（唯一索引兜底）
    const today = new Date().toISOString().slice(0, 10);
    const { data: existed } = await this.client
      .from('lottery_assists')
      .select('id')
      .eq('inviter_id', inviter)
      .eq('helper_id', helper)
      .eq('assist_date', today)
      .maybeSingle();
    if (existed) return { assisted: false, msg: '今天已助力过啦' };

    const { error: insertErr } = await this.client
      .from('lottery_assists')
      .insert({ inviter_id: inviter, helper_id: helper, assist_date: today });
    if (insertErr) {
      // 并发撞唯一索引：视为已助力
      if (String(insertErr.message || '').includes('duplicate')) return { assisted: false, msg: '今天已助力过啦' };
      throw new Error(`记录助力失败: ${insertErr.message}`);
    }

    // 助力总数（跨天累计，distinct 好友）；助力不再写入 share_count/权重，仅作为发券进度
    const { count: assistTotal, error: countErr } = await this.client
      .from('lottery_assists')
      .select('id', { count: 'exact', head: true })
      .eq('inviter_id', inviter);
    if (countErr) throw new Error(`统计助力失败: ${countErr.message}`);
    const assistCount = assistTotal || 0;

    // 确定性奖励：满 2 位好友助力发券（不涉及概率）；活动周期内每人限 1 张
    const ASSIST_COUPON_THRESHOLD = 2;
    let couponGranted = false;
    if (assistCount >= ASSIST_COUPON_THRESHOLD) {
      couponGranted = await this.grantAssistCoupon(inviter);
    }

    return { assisted: true, assist_count: assistCount, coupon_granted: couponGranted };
  }

  /**
   * 发放好友助力奖励券（确定性发放，与概率无关）
   * 券为门店消费券（先付后返 95 折），归属发起人最近一次参与活动的门店
   */
  private async grantAssistCoupon(inviterId: string): Promise<boolean> {
    // 已发过则跳过（source=lottery_assist 唯一）
    const { data: granted } = await this.client
      .from('discount_coupons')
      .select('id')
      .eq('user_id', inviterId)
      .eq('source', 'lottery_assist')
      .limit(1)
      .maybeSingle();
    if (granted) return false;

    // 发起人需参与过霸王餐活动：最近一条抽奖记录 → 订单 → 套餐 → 门店
    const { data: log } = await this.client
      .from('lottery_logs')
      .select('order_id')
      .eq('user_id', inviterId)
      .not('order_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!log?.order_id) return false;
    const { data: order } = await this.client
      .from('orders')
      .select('package_id')
      .eq('id', log.order_id)
      .maybeSingle();
    let merchantId: string | number | null = null;
    if ((order as any)?.package_id) {
      const { data: pkg } = await this.client
        .from('packages')
        .select('merchant_id')
        .eq('id', (order as any).package_id)
        .maybeSingle();
      merchantId = (pkg as any)?.merchant_id ?? null;
    }
    if (!merchantId) return false;

    const code = `AST${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const expireAt = new Date(Date.now() + 720 * 3600 * 1000).toISOString(); // 30 天
    const { error } = await this.client.from('discount_coupons').insert({
      code,
      user_id: inviterId,
      merchant_id: merchantId,
      package_id: null,
      title: '好友助力奖励券（95 折）',
      discount_rate: '9.5',
      discount_cap: '0',
      min_spend: '0',
      status: 'unused',
      source: 'lottery_assist',
      group_id: null,
      expire_at: expireAt,
    });
    if (error) {
      this.logger?.warn?.(`助力奖励券发放失败 user=${inviterId}: ${error.message}`);
      return false;
    }
    this.logger?.log?.(`助力奖励券已发放 user=${inviterId} code=${code}`);
    return true;
  }

  /** 更新用户分享次数 */
  async incrementShareCount(userId: string) {
    const { data: user } = await this.client
      .from('users')
      .select('share_count')
      .eq('user_id', userId)
      .maybeSingle();
    const current = (user as any)?.share_count || 0;
    const newCount = current + 1;
    await this.client
      .from('users')
      .update({ share_count: newCount })
      .eq('user_id', userId);

    // 通知11：分享成功提示
    await this.notificationService.notify(userId, 'share_success', {});

    return { share_count: newCount };
  }

  /** 更新用户社交媒体发布次数 */
  async incrementSocialPostCount(userId: string) {
    const { data: user } = await this.client
      .from('users')
      .select('social_post_count')
      .eq('user_id', userId)
      .maybeSingle();
    const current = (user as any)?.social_post_count || 0;
    const newCount = current + 1;
    await this.client
      .from('users')
      .update({ social_post_count: newCount })
      .eq('user_id', userId);
    return { social_post_count: newCount };
  }
}
