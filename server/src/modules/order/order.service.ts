import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { S3Storage } from 'coze-coding-dev-sdk';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import * as QRCode from 'qrcode';
import { NotificationService } from '../notification/notification.service';
import { SettlementService } from '../settlement/settlement.service';
import { DistributionService } from '../distribution/distribution.service';
import { CouponsService } from '../coupons/coupons.service';

export interface Order {
  id: string;
  user_id: string;
  nick_name: string | null;
  avatar_url: string | null;
  package_id: string | null;
  package_name: string;
  price: string;
  original_price: string | null;
  status: string;
  shared: boolean;
  quantity: number;
  verified_count: number;
  refunded_quantity?: number | null;
  refund_amount?: string | null;
  verification_code: string | null;
  verified_at: string | null;
  expire_at: string | null;
  shop_name: string | null;
  order_no: string | null;
  created_at: string;
  updated_at: string | null;
  coupon_record_id?: string | null;
  coupon_discount?: string | null;
  verified_by?: string | null;
  // 消费返积分：本单累计已发放积分（撤销核销时按份数扣回）
  points_awarded?: number | null;
  // 支付字段（Phase 0 支付骨架）
  original_amount?: string | null;
  discount_amount?: string | null;
  pay_amount?: string | null;
  paid_at?: string | null;
  pay_expire_at?: string | null;
  // 组装字段（非数据库列）：门店名称、核销人显示名
  merchant_name?: string | null;
  verifier_name?: string | null;
  buyer_phone?: string | null;
}

function generateVerificationCode(): string {
  // 生成12位数字核销码，每4位一组用-分隔
  const segments: string[] = [];
  for (let i = 0; i < 3; i++) {
    segments.push(String(Math.floor(1000 + Math.random() * 9000)));
  }
  return segments.join('');
}

// 使用本地时区生成 YYYY-MM-DD 日期字符串
function localDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// 使用本地时区生成 HH:MM 时间字符串
function localTimeStr(d: Date): string {
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

// 消费返积分比例：核销 1 元 = 10 积分（核销时按份数发放，撤销核销按同一口径扣回）
// 支持通过环境变量 CONSUME_POINTS_PER_YUAN 调整（须为正数），便于运营侧随时调整力度
const CONSUME_POINTS_RATE = (() => {
  const envRate = Number(process.env.CONSUME_POINTS_PER_YUAN);
  return Number.isFinite(envRate) && envRate > 0 ? envRate : 10;
})();

@Injectable()
export class OrderService {
  private client = getSupabaseClient();

  /** 对象存储：核销二维码生成后落地成 https 图片，避免真机加载 base64 失败 */
  private storage = new S3Storage({
    endpointUrl: process.env.COZE_BUCKET_ENDPOINT_URL,
    accessKey: '',
    secretKey: '',
    bucketName: process.env.COZE_BUCKET_NAME,
    region: 'cn-beijing',
  });

  constructor(
    private readonly notificationService: NotificationService,
    private readonly settlementService: SettlementService,
    private readonly distributionService: DistributionService,
    private readonly couponsService: CouponsService,
  ) {}

  /**
   * 本次核销对应的金额（与结算口径一致：实付金额均摊到每份，再 × 核销份数）。
   * 有 pay_amount 时按实付（消费者真正花掉的钱，优惠券让利部分不算消费额），
   * 老订单/未支付数据缺失时回退到套餐单价。
   */
  private calcVerifyAmount(order: Order, verifyCount: number): number {
    if (!Number.isFinite(verifyCount) || verifyCount <= 0) return 0;
    const totalQty = Math.max(Number(order.quantity) || 1, 1);
    const payAmount = Number(order.pay_amount);
    const price = Number(order.price) || 0;
    const unitAmount = Number.isFinite(payAmount) && payAmount > 0 ? payAmount / totalQty : price;
    if (!Number.isFinite(unitAmount) || unitAmount <= 0) return 0;
    return Math.round(unitAmount * verifyCount * 100) / 100;
  }

  /**
   * 消费返积分（容错，不影响核销主流程）：
   * 核销成功后按「本次核销金额 × 10」发放积分（核销 1 元 = 10 积分），
   * 积分写入 users.points（与果园打通），流水写入 orchard_records 供「水滴/积分明细」展示。
   */
  private async awardConsumePoints(order: Order, verifyCount: number): Promise<void> {
    try {
      const verifyAmount = this.calcVerifyAmount(order, verifyCount);
      const award = Math.round(verifyAmount * CONSUME_POINTS_RATE);
      if (!Number.isFinite(award) || award <= 0) return;

      const { data: user, error: userError } = await this.client
        .from('users')
        .select('points')
        .eq('user_id', order.user_id)
        .maybeSingle();
      if (userError) throw new Error(userError.message);

      const nextPoints = (Number(user?.points) || 0) + award;
      const { error: updateError } = await this.client
        .from('users')
        .update({ points: nextPoints, updated_at: new Date().toISOString() })
        .eq('user_id', order.user_id);
      if (updateError) throw new Error(updateError.message);

      // 记录本单累计已发积分（撤销时按份数扣回）
      await this.client
        .from('orders')
        .update({ points_awarded: (Number(order.points_awarded) || 0) + award, updated_at: new Date().toISOString() })
        .eq('id', order.id);

      // 积分流水：amount=0（无水滴变动），remark 带 "+X 积分" 供明细页解析
      await this.client.from('orchard_records').insert({
        user_id: order.user_id,
        amount: 0,
        reason: 'consume_rebate',
        remark: `消费返积分 +${award}积分（${order.package_name || '套餐'} ¥${verifyAmount.toFixed(2)}×${verifyCount}份）`,
      });

      console.log(`[OrderService] 消费返积分: 订单${order.id} 核销${verifyCount}份 金额¥${verifyAmount.toFixed(2)} 发放${award}积分`);
    } catch (e) {
      console.warn('[OrderService] 消费返积分发放失败（不影响核销）:', e);
    }
  }

  /**
   * 撤销核销扣回积分（容错，不影响撤销主流程）：
   * 按「本次撤销份数对应的实付金额 × 10」扣回；最多只扣回本单实际发过的积分
   * （历史上按 1 元 = 1 积分发过的订单不会被按新倍率多扣），积分余额不足时扣到 0 为止。
   */
  private async rollbackConsumePoints(order: Order, revokeQty: number): Promise<void> {
    try {
      const awarded = Number(order.points_awarded) || 0;
      if (awarded <= 0) return;

      const expectDeduct = Math.round(this.calcVerifyAmount(order, revokeQty) * CONSUME_POINTS_RATE);
      if (!Number.isFinite(expectDeduct) || expectDeduct <= 0) return;
      const deduct = Math.min(expectDeduct, awarded);

      const { data: user, error: userError } = await this.client
        .from('users')
        .select('points')
        .eq('user_id', order.user_id)
        .maybeSingle();
      if (userError) throw new Error(userError.message);

      const nextPoints = Math.max(0, (Number(user?.points) || 0) - deduct);
      const { error: updateError } = await this.client
        .from('users')
        .update({ points: nextPoints, updated_at: new Date().toISOString() })
        .eq('user_id', order.user_id);
      if (updateError) throw new Error(updateError.message);

      await this.client
        .from('orders')
        .update({ points_awarded: Math.max(0, awarded - deduct), updated_at: new Date().toISOString() })
        .eq('id', order.id);

      await this.client.from('orchard_records').insert({
        user_id: order.user_id,
        amount: 0,
        reason: 'consume_rebate_revoke',
        remark: `撤销核销，扣回 ${deduct} 积分（${order.package_name || '套餐'}×${revokeQty}份）`,
      });

      console.log(`[OrderService] 撤销核销扣回积分: 订单${order.id} 撤销${revokeQty}份 扣回${deduct}积分`);
    } catch (e) {
      console.warn('[OrderService] 撤销核销扣回积分失败（不影响撤销）:', e);
    }
  }

  async findByMerchant(merchantId: string, status?: string, startDate?: string, endDate?: string, verifiedBy?: string, keyword?: string): Promise<Order[]> {
    // 先查该商家的所有套餐ID
    const { data: packages, error: pkgError } = await this.client
      .from('packages')
      .select('id')
      .eq('merchant_id', merchantId);
    if (pkgError) throw new Error(`查询商家套餐失败: ${pkgError.message}`);
    const packageIds = (packages || []).map((p: any) => p.id);
    if (packageIds.length === 0) return [];

    let query = this.client
      .from('orders')
      .select('*')
      .in('package_id', packageIds)
      .order('created_at', { ascending: false });

    if (status && status !== 'all') {
      query = query.eq('status', status);
    }
    if (startDate) {
      // 业务日期按 UTC+8 分界，避免服务器时区导致早晚 8 小时订单错位
      query = query.gte('created_at', `${startDate}T00:00:00+08:00`);
    }
    if (endDate) {
      query = query.lte('created_at', `${endDate}T23:59:59.999+08:00`);
    }
    if (verifiedBy) {
      query = query.eq('verified_by', verifiedBy);
    }

    const { data, error } = await query;
    if (error) throw new Error(`查询商家订单失败: ${error.message}`);
    const orders = (data as Order[]) || [];
    await this.sweepExpiredPendingOrders(orders);
    await this.refundExpiredOrders(orders, merchantId);
    await this.decorateOrders(orders);
    return this.matchKeyword(orders, keyword);
  }

  async findAll(filters?: { status?: string; startDate?: string; endDate?: string; verifiedBy?: string; keyword?: string; merchantId?: string }): Promise<Order[]> {
    let query = this.client
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false });
    if (filters?.status && filters.status !== 'all') {
      query = query.eq('status', filters.status);
    }
    if (filters?.startDate) {
      query = query.gte('created_at', `${filters.startDate}T00:00:00+08:00`);
    }
    if (filters?.endDate) {
      query = query.lte('created_at', `${filters.endDate}T23:59:59.999+08:00`);
    }
    if (filters?.verifiedBy) {
      query = query.eq('verified_by', filters.verifiedBy);
    }
    const { data, error } = await query;
    if (error) throw new Error(`查询订单列表失败: ${error.message}`);
    const orders = (data as Order[]) || [];
    await this.sweepExpiredPendingOrders(orders);
    await this.refundExpiredOrders(orders, filters?.merchantId);
    await this.decorateOrders(orders);
    return this.matchKeyword(orders, filters?.keyword);
  }

  // 批量组装门店名称与核销人显示名（避免 N+1 查询）
  private async decorateOrders(orders: Order[]): Promise<void> {
    if (orders.length === 0) return;
    const packageIds = [...new Set(orders.map((o) => o.package_id).filter(Boolean))] as string[];
    const verifierIds = [...new Set(orders.map((o) => o.verified_by).filter(Boolean))] as string[];

    const merchantNameByPackage = new Map<string, string>();
    if (packageIds.length > 0) {
      const { data: packages } = await this.client
        .from('packages')
        .select('id, merchant_id')
        .in('id', packageIds);
      // packages.merchant_id 为 varchar，merchants.id 为 integer，Map 键统一转 String 比较
      const merchantIds = [...new Set((packages || []).map((p: any) => Number(p.merchant_id)).filter((v: number) => !Number.isNaN(v)))];
      const merchantNameById = new Map<string, string>();
      if (merchantIds.length > 0) {
        const { data: merchants } = await this.client
          .from('merchants')
          .select('id, name')
          .in('id', merchantIds);
        (merchants || []).forEach((m: any) => merchantNameById.set(String(m.id), m.name));
      }
      (packages || []).forEach((p: any) => {
        const name = merchantNameById.get(String(p.merchant_id));
        if (name) merchantNameByPackage.set(p.id, name);
      });
    }

    const verifierNameById = new Map<string, string>();
    const buyerPhoneById = new Map<string, string>();
    const buyerIds = [...new Set(orders.map((o) => o.user_id).filter(Boolean))] as string[];
    const allUserIds = [...new Set([...verifierIds, ...buyerIds])];
    if (allUserIds.length > 0) {
      const { data: users } = await this.client
        .from('users')
        .select('user_id, nick_name, phone')
        .in('user_id', allUserIds);
      (users || []).forEach((u: any) => {
        verifierNameById.set(u.user_id, u.nick_name || u.phone || u.user_id);
        if (u.phone) buyerPhoneById.set(u.user_id, u.phone);
      });
    }

    orders.forEach((o) => {
      o.merchant_name = (o.package_id && merchantNameByPackage.get(o.package_id)) || null;
      o.verifier_name = (o.verified_by && verifierNameById.get(o.verified_by)) || null;
      o.buyer_phone = (o.user_id && buyerPhoneById.get(o.user_id)) || null;
    });
  }

  // 关键词模糊匹配：订单号/套餐名/门店名/核销人/买家手机号/买家昵称
  private matchKeyword(orders: Order[], keyword?: string): Order[] {
    const kw = (keyword || '').trim().toLowerCase();
    if (!kw) return orders;
    return orders.filter((o) =>
      [o.order_no, o.package_name, o.merchant_name, o.verifier_name, o.buyer_phone, o.nick_name]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(kw)),
    );
  }

  // 核销账号列表（供筛选器下拉）：所有产生过核销行为的账号
  async findVerifiers(merchantId?: string): Promise<Array<{ user_id: string; name: string }>> {
    let query = this.client
      .from('orders')
      .select('verified_by')
      .not('verified_by', 'is', null);
    // 指定门店时，只统计该门店订单中出现过的核销账号（订单经套餐关联门店）
    if (merchantId) {
      const { data: packages, error: pkgError } = await this.client
        .from('packages')
        .select('id')
        .eq('merchant_id', merchantId);
      if (pkgError) throw new Error(`查询商家套餐失败: ${pkgError.message}`);
      const packageIds = (packages || []).map((p: any) => p.id);
      if (packageIds.length === 0) return [];
      query = query.in('package_id', packageIds);
    }
    const { data, error } = await query;
    if (error) throw new Error(`查询核销账号失败: ${error.message}`);
    const ids = [...new Set((data || []).map((r: any) => r.verified_by).filter(Boolean))] as string[];
    if (ids.length === 0) return [];
    const { data: users } = await this.client
      .from('users')
      .select('user_id, nick_name, phone')
      .in('user_id', ids);
    return (users || []).map((u: any) => ({
      user_id: u.user_id,
      name: u.nick_name || u.phone || u.user_id,
    }));
  }

  async findByUserId(userId: string): Promise<Order[]> {
    const { data, error } = await this.client
      .from('orders')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) throw new Error(`查询用户订单失败: ${error.message}`);
    const orders = (data as Order[]) || [];
    await this.sweepExpiredPendingOrders(orders);
    await this.refundExpiredOrders(orders);
    return orders;
  }

  /** 获取用户未参与抽奖的订单（有效状态且无抽奖记录），补充套餐封面与订单总额 */
  async findUnparticipatedByUserId(userId: string): Promise<any[]> {
    // 1. 获取用户已支付的订单（paid 待使用 / used 已核销，才可参与抽奖；created 待支付不配发抽奖机会）
    const { data: orders, error } = await this.client
      .from('orders')
      .select('*')
      .eq('user_id', userId)
      .in('status', ['paid', 'used'])
      .order('created_at', { ascending: false });
    if (error) throw new Error(`查询用户订单失败: ${error.message}`);
    const allOrders = (orders as Order[]) || [];
    if (allOrders.length === 0) return [];

    // 2. 获取这些订单中已有抽奖记录的 order_id
    const orderIds = allOrders.map(o => o.id);
    const { data: records } = await this.client
      .from('lottery_records')
      .select('order_id')
      .in('order_id', orderIds);
    const participatedIds = new Set((records || []).map((r: any) => r.order_id));

    // 2.5 排除已用于组队抽奖的订单（开团或团员加入），组队资格与普通抽奖互斥
    const { data: teamGroups } = await this.client
      .from('team_lottery_groups')
      .select('leader_order_id')
      .in('leader_order_id', orderIds);
    (teamGroups || []).forEach((r: any) => {
      if (r.leader_order_id) participatedIds.add(r.leader_order_id);
    });
    const { data: teamMembers } = await this.client
      .from('team_lottery_members')
      .select('order_id')
      .in('order_id', orderIds);
    (teamMembers || []).forEach((r: any) => {
      if (r.order_id) participatedIds.add(r.order_id);
    });

    // 3. 过滤出未参与抽奖的订单；
    //    组队摇券来源订单不参与系统抽盲盒：
    //    - 实物中奖单 source=team_coupon
    //    - 指定商品折扣券下单 coupon_record_id 前缀 tc_ 且该券绑定指定商品
    //      （现金券不绑定商品，仍可正常参与抽盲盒）
    const tcCouponIds = allOrders
      .map(o => o.coupon_record_id)
      .filter((v): v is string => !!v && typeof v === 'string' && v.startsWith('tc_'));
    const itemDiscountCouponIds = new Set<string>();
    if (tcCouponIds.length > 0) {
      const { data: discountCoupons } = await this.client
        .from('discount_coupons')
        .select('id, package_id')
        .in('id', tcCouponIds);
      (discountCoupons || []).forEach((c: any) => {
        if (c.package_id) itemDiscountCouponIds.add(c.id);
      });
    }
    const unparticipated = allOrders.filter(o => {
      if (participatedIds.has(o.id)) return false;
      if ((o as any).source === 'team_coupon') return false;
      if (o.coupon_record_id && itemDiscountCouponIds.has(o.coupon_record_id)) return false;
      return true;
    });
    if (unparticipated.length === 0) return [];

    // 4. 联表补充套餐封面图、商家 id，计算订单总额
    const packageIds = [...new Set(unparticipated.map(o => o.package_id).filter(Boolean))] as string[];
    const pkgMap = new Map<string, any>();
    if (packageIds.length > 0) {
      const { data: packages } = await this.client
        .from('packages')
        .select('id, cover_image, merchant_id')
        .in('id', packageIds);
      (packages || []).forEach((p: any) => pkgMap.set(p.id, p));
    }

    return unparticipated.map(o => ({
      ...o,
      package_cover: pkgMap.get(o.package_id || '')?.cover_image || '',
      merchant_id: pkgMap.get(o.package_id || '')?.merchant_id ?? null,
      total_amount: (parseFloat(o.price || '0') * (o.quantity || 1)).toFixed(2),
    }));
  }

  async findOne(id: string): Promise<Order & { package_image?: string | null; blind_box_excluded?: boolean }> {
    const { data, error } = await this.client
      .from('orders')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error(`查询订单失败: ${error.message}`);
    if (!data) throw new NotFoundException('订单不存在');
    const order = data as Order;
    // 懒触发：单条查询时也检查支付超时关单
    await this.sweepExpiredPendingOrders([order]);
    if (order.status === 'closed') {
      const { data: fresh } = await this.client
        .from('orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (fresh) return fresh as Order & { package_image?: string | null };
    }

    // 补充套餐封面图
    let package_image: string | null = null;
    if (order.package_id) {
      const { data: pkg } = await this.client
        .from('packages')
        .select('cover_image')
        .eq('id', order.package_id)
        .maybeSingle();
      package_image = pkg?.cover_image || null;
    }

    // 组队摇券来源订单不参与系统抽盲盒：
    //   实物中奖单 source=team_coupon；指定商品折扣券下单需联表确认绑定商品
    //   （现金券不绑定商品，仍可正常参与抽盲盒）
    let blind_box_excluded = (order as any).source === 'team_coupon';
    if (!blind_box_excluded && order.coupon_record_id?.startsWith('tc_')) {
      const { data: coupon } = await this.client
        .from('discount_coupons')
        .select('package_id')
        .eq('id', order.coupon_record_id)
        .maybeSingle();
      if (coupon && (coupon as any).package_id) blind_box_excluded = true;
    }

    return { ...order, package_image, blind_box_excluded };
  }

  async create(body: {
    user_id: string;
    nick_name?: string;
    avatar_url?: string;
    package_id?: string;
    package_name?: string;
    price?: string;
    original_price?: string;
    shop_name?: string;
    quantity?: number;
  }): Promise<Order> {
    if (!body.user_id) throw new BadRequestException('用户ID不能为空');

    const quantity = Math.max(1, Math.floor(body.quantity || 1));

    // 查询套餐：后端算价的唯一价格来源
    const { data: pkg, error: pkgError } = await this.client
      .from('packages')
      .select('id, name, price, merchant_id')
      .eq('id', body.package_id)
      .maybeSingle();
    if (pkgError || !pkg) {
      throw new NotFoundException('套餐不存在');
    }

    const verificationCode = generateVerificationCode();

    // 生成订单编号：6位随机数 + YYYYMMDD + 5位随机数，共19位
    const randDigits = (len: number): string => {
      let s = String(Math.floor(1 + Math.random() * 9));
      for (let i = 1; i < len; i++) s += String(Math.floor(Math.random() * 10));
      return s;
    };
    const today = new Date();
    const dateStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
    const orderNo = `${randDigits(6)}${dateStr}${randDigits(5)}`;

    // 后端算价：金额一律以数据库套餐价为准，不信任前端传入价格
    const pkgPrice = Number(pkg.price) || 0;
    if (pkgPrice <= 0) {
      throw new BadRequestException('套餐价格配置异常，无法下单');
    }
    const originalAmount = Math.round(pkgPrice * quantity * 100) / 100;
    const payExpireAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const { data, error } = await this.client
      .from('orders')
      .insert({
        user_id: body.user_id,
        nick_name: body.nick_name || null,
        avatar_url: body.avatar_url || null,
        package_id: body.package_id || null,
        package_name: pkg.name || body.package_name || '基础套餐',
        price: String(pkgPrice),
        original_price: String(pkgPrice),
        quantity,
        verification_code: verificationCode,
        shop_name: body.shop_name || null,
        order_no: orderNo,
        status: 'created',
        original_amount: originalAmount.toFixed(2),
        discount_amount: '0.00',
        pay_amount: originalAmount.toFixed(2),
        pay_expire_at: payExpireAt,
      })
      .select()
      .single();
    if (error) throw new Error(`创建订单失败: ${error.message}`);

    // 扣减库存
    if (body.package_id) {
      const { data: packageStock } = await this.client
        .from('packages')
        .select('stock')
        .eq('id', body.package_id)
        .maybeSingle();
      if (packageStock) {
        const currentStock = Number(packageStock.stock || 0);
        if (currentStock > 0) {
          const newStock = Math.max(0, currentStock - quantity);
          const { error: stockError } = await this.client
            .from('packages')
            .update({ stock: newStock, updated_at: new Date().toISOString() })
            .eq('id', body.package_id);
          if (stockError) console.error(`[订单] 扣减库存失败: ${stockError.message}`);
          else console.log(`[订单] 套餐 ${body.package_id} 库存 ${currentStock} -> ${newStock}（购买${quantity}份）`);
        }
      }
    }

    // 通知3：下单成功待抽奖通知
    await this.notificationService.notify(body.user_id, 'order_created', {
      package_name: pkg.name,
      amount: (data as Order)?.pay_amount ?? pkg.price,
      order_no: (data as Order)?.order_no || '',
      merchant_id: pkg.merchant_id,
    });

    return data as Order;
  }

  async checkPurchase(body: {
    user_id: string;
    package_id: string;
    quantity: number;
  }): Promise<{ can_buy: boolean; reason?: string; remaining?: number }> {
    if (!body.user_id) throw new BadRequestException('用户ID不能为空');
    if (!body.package_id) throw new BadRequestException('套餐ID不能为空');
    const quantity = Math.max(1, Math.floor(body.quantity || 1));

    // 查询套餐信息
    const { data: pkg, error: pkgError } = await this.client
      .from('packages')
      .select('*')
      .eq('id', body.package_id)
      .maybeSingle();
    if (pkgError) throw new Error(`查询套餐失败: ${pkgError.message}`);
    if (!pkg) throw new NotFoundException('套餐不存在');

    // 检查套餐状态
    if (pkg.is_active === false) {
      return { can_buy: false, reason: '该套餐已下架' };
    }

    // 检查库存
    const stock = Number(pkg.stock || 0);
    if (stock > 0 && quantity > stock) {
      return { can_buy: false, reason: `库存不足，仅剩${stock}份`, remaining: stock };
    }

    // 检查售卖日期
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    if (pkg.sale_start_date && today < pkg.sale_start_date) {
      return { can_buy: false, reason: `该套餐${pkg.sale_start_date}开始售卖` };
    }
    if (pkg.sale_end_date && !pkg.auto_renew && today > pkg.sale_end_date) {
      return { can_buy: false, reason: '该套餐已停止售卖' };
    }

    // 查询用户已购买该套餐的订单
    const { data: existingOrders, error: orderError } = await this.client
      .from('orders')
      .select('quantity, created_at')
      .eq('user_id', body.user_id)
      .eq('package_id', body.package_id)
      .in('status', ['created', 'paid', 'used']);
    if (orderError) throw new Error(`查询购买记录失败: ${orderError.message}`);

    const orders = existingOrders || [];

    // 不限购时跳过所有限购校验，直接返回库存
    if (pkg.purchase_limit_type !== 'limited') {
      const remaining = stock > 0 ? stock : 999;
      return { can_buy: true, remaining };
    }

    // 以下为限购模式（purchase_limit_type === 'limited'）
    // 检查总限购
    const purchaseLimit = Number(pkg.purchase_limit || 0);
    if (purchaseLimit > 0) {
      const totalBought = orders.reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
      if (totalBought + quantity > purchaseLimit) {
        const remaining = Math.max(0, purchaseLimit - totalBought);
        return { can_buy: false, reason: `每人限购${purchaseLimit}份，您已购买${totalBought}份`, remaining };
      }
    }

    // 检查每日限购
    const perDayLimit = Number(pkg.purchase_limit_per_day || 0);
    if (perDayLimit > 0) {
      const todayStart = `${today}T00:00:00`;
      const todayOrders = orders.filter(o => o.created_at >= todayStart);
      const todayBought = todayOrders.reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
      if (todayBought + quantity > perDayLimit) {
        const remaining = Math.max(0, perDayLimit - todayBought);
        return { can_buy: false, reason: `每人每天限购${perDayLimit}份，今天已购买${todayBought}份`, remaining };
      }
    }

    // 检查每月限购
    const perMonthLimit = Number(pkg.purchase_limit_per_month || 0);
    if (perMonthLimit > 0) {
      const monthStart = today.slice(0, 7) + '-01T00:00:00';
      const monthOrders = orders.filter(o => o.created_at >= monthStart);
      const monthBought = monthOrders.reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
      if (monthBought + quantity > perMonthLimit) {
        const remaining = Math.max(0, perMonthLimit - monthBought);
        return { can_buy: false, reason: `每人每月限购${perMonthLimit}份，本月已购买${monthBought}份`, remaining };
      }
    }

    // 计算剩余可购数量
    let remaining = stock > 0 ? stock : 999;
    if (purchaseLimit > 0) {
      const totalBought = orders.reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
      remaining = Math.min(remaining, Math.max(0, purchaseLimit - totalBought));
    }
    if (perDayLimit > 0) {
      const todayStart = `${today}T00:00:00`;
      const todayBought = orders.filter(o => o.created_at >= todayStart).reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
      remaining = Math.min(remaining, Math.max(0, perDayLimit - todayBought));
    }
    if (perMonthLimit > 0) {
      const monthStart = today.slice(0, 7) + '-01T00:00:00';
      const monthBought = orders.filter(o => o.created_at >= monthStart).reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
      remaining = Math.min(remaining, Math.max(0, perMonthLimit - monthBought));
    }

    return { can_buy: true, remaining };
  }

  async markShared(id: string): Promise<Order> {
    const order = await this.findOne(id);
    if (order.shared) throw new BadRequestException('该订单已分享过');

    const { data, error } = await this.client
      .from('orders')
      .update({ shared: true, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(`标记分享失败: ${error.message}`);
    return data as Order;
  }

  async generateQRCode(id: string): Promise<{ qrcode: string; verification_code: string }> {
    const order = await this.findOne(id);
    if (!order.verification_code) throw new BadRequestException('该订单无核销码');

    const qrOptions = {
      width: 400,
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' },
    } as const;

    // 优先上传对象存储返回 https 图片地址（真机 Image 对超长 base64 数据地址兼容性差，容易白屏）
    try {
      const buffer = await QRCode.toBuffer(order.verification_code, { ...qrOptions, type: 'png' });
      const key = await this.storage.uploadFile({
        fileContent: buffer,
        fileName: `order-qrcode-${id}-${Date.now()}.png`,
        contentType: 'image/png',
      });
      const url = await this.storage.generatePresignedUrl({ key, expireTime: 315360000 });
      if (url) {
        return { qrcode: url, verification_code: order.verification_code };
      }
    } catch (err: any) {
      console.warn('[OrderService] 上传核销二维码失败，回退 base64:', err?.message || err);
    }

    const qrDataUrl = await QRCode.toDataURL(order.verification_code, qrOptions);
    return { qrcode: qrDataUrl, verification_code: order.verification_code };
  }

  async verify(code: string, verifyCount = 1, merchantUserId?: string): Promise<Order> {
    if (!code) throw new BadRequestException('核销码不能为空');
    let packageName = '';

    const { data: order, error: findError } = await this.client
      .from('orders')
      .select('*')
      .eq('verification_code', code)
      .maybeSingle();

    if (findError) throw new Error(`查询订单失败: ${findError.message}`);
    if (!order) throw new NotFoundException('核销码无效，未找到对应订单');

    if (order.status === 'refunded') throw new BadRequestException('该订单已退款');
    if (order.status === 'expired') throw new BadRequestException('该订单已过期，无法核销');

    // 获取套餐信息进行核销规则校验
    if (order.package_id) {
      const { data: pkg, error: pkgError } = await this.client
        .from('packages')
        .select('*')
        .eq('id', order.package_id)
        .maybeSingle();

      if (!pkgError && pkg) {
        packageName = pkg.name || '';
        // 商家身份和门店关联验证（超级管理员可核销所有门店订单）
        if (merchantUserId) {
          const { data: merchantUser } = await this.client
            .from('users')
            .select('role, merchant_id')
            .eq('user_id', merchantUserId)
            .maybeSingle();

          if (!merchantUser || (merchantUser.role !== 'merchant' && merchantUser.role !== 'admin')) {
            throw new BadRequestException('您不是商家用户，无权核销');
          }

          if (merchantUser.role === 'merchant') {
            if (!merchantUser.merchant_id) {
              throw new BadRequestException('您的账号未绑定门店，无法核销');
            }
            if (Number(pkg.merchant_id) !== Number(merchantUser.merchant_id)) {
              const { data: merchant } = await this.client
                .from('merchants')
                .select('name')
                .eq('id', merchantUser.merchant_id)
                .maybeSingle();
              const merchantName = merchant?.name || `门店${merchantUser.merchant_id}`;
              throw new BadRequestException(`该订单属于其他门店，您只能核销「${merchantName}」的订单`);
            }
          }
        }

        const now = new Date();
        const todayStr = localDateStr(now); // YYYY-MM-DD 本地时区
        const currentTime = localTimeStr(now); // HH:MM 本地时区
        const currentWeekday = now.getDay(); // 0=Sunday, 1=Monday...

        // 1. 可用日期校验
        if (pkg.valid_date_type === 'days' && pkg.valid_days) {
          // 自购买日起N天有效
          const purchaseDate = new Date(order.created_at);
          const expireDate = new Date(purchaseDate);
          expireDate.setDate(expireDate.getDate() + pkg.valid_days);
          const expireStr = localDateStr(expireDate);
          if (todayStr > expireStr) {
            // 过期自动退款
            await this.autoRefundOrder(order);
            throw new BadRequestException(`该订单已于 ${expireStr} 过期，已自动发起退款`);
          }
        } else if (pkg.valid_date_type === 'range' && pkg.valid_date_start && pkg.valid_date_end) {
          // 指定日期范围
          if (todayStr < pkg.valid_date_start) {
            throw new BadRequestException(`该套餐 ${pkg.valid_date_start} 才可使用，当前日期不可核销`);
          }
          if (todayStr > pkg.valid_date_end) {
            // 过期自动退款
            await this.autoRefundOrder(order);
            throw new BadRequestException(`该套餐已于 ${pkg.valid_date_end} 过期，已自动发起退款`);
          }
        }

        // 2. 不可用日期校验
        if (pkg.unavailable_date_type === 'partial') {
          // 检查指定日期不可用
          if (Array.isArray(pkg.unavailable_dates) && pkg.unavailable_dates.length > 0) {
            if (pkg.unavailable_dates.includes(todayStr)) {
              throw new BadRequestException(`该套餐在 ${todayStr} 不可用，当前日期不可核销`);
            }
          }

          // 检查星期几不可用
          if (Array.isArray(pkg.unavailable_weekdays) && pkg.unavailable_weekdays.length > 0) {
            if (pkg.unavailable_weekdays.includes(currentWeekday)) {
              const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
              throw new BadRequestException(`该套餐每周${pkg.unavailable_weekdays.map(d => weekdayNames[d]).join('、')}不可用，今天不可核销`);
            }
          }

          // 检查节假日不可用
          if (Array.isArray(pkg.unavailable_holidays) && pkg.unavailable_holidays.length > 0) {
            const holidayDates = this.getHolidayDates();
            for (const holidayId of pkg.unavailable_holidays) {
              const dates = holidayDates[holidayId];
              if (dates && todayStr >= dates.start && todayStr <= dates.end) {
                throw new BadRequestException(`该套餐在${dates.name}期间不可用，当前日期不可核销`);
              }
            }
          }
        }

        // 3. 每日可用时段校验
        if (pkg.available_time_type === 'custom' && pkg.available_time_start && pkg.available_time_end) {
          if (currentTime < pkg.available_time_start || currentTime > pkg.available_time_end) {
            throw new BadRequestException(`该套餐每日可用时段为 ${pkg.available_time_start} ~ ${pkg.available_time_end}，当前时间不可核销`);
          }
        }

        // 4. 限制使用张数校验
        if (pkg.limit_usage_count && pkg.usage_count_limit) {
          if (verifyCount > pkg.usage_count_limit) {
            throw new BadRequestException(`该套餐每次最多核销${pkg.usage_count_limit}份，请减少核销份数`);
          }
        }
      }
    }

    const totalQty = order.quantity || 1;
    const currentVerified = order.verified_count || 0;
    const refundedQty = order.refunded_quantity || 0;
    // 可核销剩余需扣除已退款份数，与消费者订单详情口径一致
    const remaining = totalQty - currentVerified - refundedQty;

    if (remaining <= 0) {
      throw new BadRequestException(refundedQty > 0 ? '该订单无可核销份数（已全部核销或退款）' : '该订单已全部核销');
    }
    if (verifyCount > remaining) {
      throw new BadRequestException(`剩余可核销份数为 ${remaining}（共${totalQty}份，已核销${currentVerified}份，已退款${refundedQty}份），不能超过`);
    }

    const newVerifiedCount = currentVerified + verifyCount;
    // 已核销 + 已退款覆盖全部份数即视为整单核销完成
    const isAllVerified = newVerifiedCount + refundedQty >= totalQty;

    // 乐观锁：以读取到的 verified_count 为条件更新。
    // 并发扫码时后到请求的条件不成立（影响行数 0），避免同一份套餐被重复核销造成资金损失。
    let updateQuery = this.client
      .from('orders')
      .update({
        verified_count: newVerifiedCount,
        status: isAllVerified ? 'used' : 'paid',
        verified_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        // 记录本次核销操作账号（未传时保留原值）
        ...(merchantUserId ? { verified_by: merchantUserId } : {}),
      })
      .eq('id', order.id);
    // 首次核销（verified_count 为 0）也统一用等值条件：
    // verified_count 是非空列且默认 0，历史 IS NULL 分支在非空列上永远匹配不到行
    updateQuery = updateQuery.eq('verified_count', currentVerified);

    const { data, error } = await updateQuery
      .select()
      .maybeSingle();

    if (error) throw new Error(`核销失败: ${error.message}`);
    if (!data) {
      console.warn('[verify] 核销乐观锁未命中', { orderId: order.id, currentVerified, newVerifiedCount, totalQty, refundedQty });
      throw new BadRequestException('该订单核销状态已变更（可能被并发核销或退款），请刷新后重试');
    }

    // 组队摇券发放的商品券：整单核销完成后同步回写中奖凭证，
    // 否则「我的优惠券」里该商品券仍显示未使用，与订单状态不一致
    const sourceRefId = (order as { source_ref_id?: string | null }).source_ref_id;
    if (isAllVerified && sourceRefId) {
      await this.client
        .from('team_coupon_vouchers')
        .update({ status: 'used', used_at: new Date().toISOString() })
        .eq('id', sourceRefId);
    }

    // 通知7：订单核销成功通知
    let verifyMerchantId: number | null = null;
    try {
      if (order.package_id) {
        const { data: verifyPkg } = await this.client
          .from('packages')
          .select('merchant_id')
          .eq('id', order.package_id)
          .maybeSingle();
        verifyMerchantId = (verifyPkg as any)?.merchant_id ?? null;
      }
    } catch (e) {
      console.warn('[verify] 查询核销门店失败（忽略）:', (e as Error)?.message);
    }
    await this.notificationService.notify(order.user_id, 'order_verified', {
      package_name: packageName,
      verify_time: new Date().toISOString(),
      count: verifyCount,
      order_no: order.order_no || '',
      merchant_id: verifyMerchantId,
    });

    // 结算：按套餐结算配置生成结算记录并更新商家余额（容错，不影响核销主流程）
    await this.settlementService.settleOrder(data as Order, verifyCount);

    // 消费返积分：本次核销金额 × 10（核销 1 元 = 10 积分），积分可在果园兑换水滴（容错）
    await this.awardConsumePoints(order as Order, verifyCount);

    // 积分已异步落库，返回对象同步最新值供前端展示
    const { data: finalOrder } = await this.client
      .from('orders')
      .select()
      .eq('id', order.id)
      .single();
    return (finalOrder || data) as Order;
  }

  /** 根据奖品兑换码查询中奖记录及奖品信息 */
  private async findPrizeByRedemptionCode(code: string): Promise<{
    record_id: string;
    prize_id: string | null;
    prize_name: string;
    product_name: string;
    product_value: number | null;
    prize_type: string;
    nick_name: string;
    redemption_code: string;
    refund_status: string;
    redeemed: boolean;
    expired: boolean;
    created_at: string;
  } | null> {
    // 先查个人抽奖记录（lottery_records）；查不到再查组队抽奖成员记录（team_lottery_members）
    const { data: record, error } = await this.client
      .from('lottery_records')
      .select('id, prize_id, prize_name, user_id, order_id, redemption_code, refund_status, created_at')
      .eq('redemption_code', code)
      .eq('is_winner', true)
      .maybeSingle();
    if (error) throw new Error(`查询奖品兑换码失败: ${error.message}`);
    if (!record) return this.findTeamMemberPrizeByRedemptionCode(code);

    const r = record as any;

    // 补充奖品商品信息与单品有效期
    let productName = '';
    let productValue: number | null = null;
    let validityHours: number | null = null;
    let prizeType = '';
    if (r.prize_id) {
      const { data: prize } = await this.client
        .from('prizes')
        .select('prize_type, product_name, product_value, validity_hours')
        .eq('id', r.prize_id)
        .maybeSingle();
      if (prize) {
        prizeType = (prize as any).prize_type || '';
        productName = (prize as any).product_name || '';
        productValue = (prize as any).product_value ?? null;
        const vh = (prize as any).validity_hours;
        validityHours = typeof vh === 'number' && vh > 0 ? vh : null;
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

    // 中奖用户昵称
    let nickName = '';
    if (r.user_id) {
      const { data: user } = await this.client
        .from('users')
        .select('nick_name')
        .eq('user_id', r.user_id)
        .maybeSingle();
      nickName = (user as any)?.nick_name || '';
    }

    // 有效期：优先奖品单品有效期，其次全局设置，默认 72 小时
    let expiryHours = validityHours;
    if (!expiryHours) {
      const { data: settings } = await this.client
        .from('lottery_settings')
        .select('redemption_expiry_hours')
        .limit(1)
        .maybeSingle();
      expiryHours = (settings as any)?.redemption_expiry_hours ?? 72;
    }
    const expiresAt = new Date(r.created_at).getTime() + (expiryHours || 72) * 3600 * 1000;

    return {
      record_id: r.id,
      prize_id: r.prize_id || null,
      prize_name: r.prize_name || '',
      product_name: productName,
      product_value: productValue,
      prize_type: prizeType,
      nick_name: nickName,
      redemption_code: r.redemption_code,
      refund_status: r.refund_status || '',
      redeemed: r.refund_status === 'redeemed',
      expired: Date.now() > expiresAt,
      created_at: r.created_at,
    };
  }

  /**
   * 组队抽奖成员奖品核销码查询（team_lottery_members）
   * 队长归属订单退款后整队奖品作废：此时无论成员行状态如何，一律返回 voided，商家不可核销。
   */
  private async findTeamMemberPrizeByRedemptionCode(code: string): Promise<{
    record_id: string;
    prize_id: string | null;
    prize_name: string;
    product_name: string;
    product_value: number | null;
    prize_type: string;
    nick_name: string;
    redemption_code: string;
    refund_status: string;
    redeemed: boolean;
    expired: boolean;
    created_at: string;
  } | null> {
    const { data: member, error } = await this.client
      .from('team_lottery_members')
      .select('id, group_id, prize_id, prize_name, prize_type, user_id, redemption_code, refund_status, refunded_at, drew_at, created_at, is_winner')
      .eq('redemption_code', code)
      .eq('is_winner', true)
      .maybeSingle();
    if (error) throw new Error(`查询组队奖品兑换码失败: ${error.message}`);
    if (!member) return null;

    const m = member as any;

    // 队伍已因团长退款作废 → 整队奖品一律视为 voided
    let leaderRefunded = false;
    if (m.group_id) {
      const { data: group } = await this.client
        .from('team_lottery_groups')
        .select('leader_refunded')
        .eq('id', m.group_id)
        .maybeSingle();
      leaderRefunded = !!(group as any)?.leader_refunded;
    }
    if (leaderRefunded) {
      return {
        record_id: m.id,
        prize_id: m.prize_id || null,
        prize_name: m.prize_name || '',
        product_name: m.prize_name || '',
        product_value: null,
        prize_type: m.prize_type || '',
        nick_name: '',
        redemption_code: m.redemption_code,
        refund_status: 'voided',
        redeemed: false,
        expired: false,
        created_at: m.created_at || m.drew_at,
      };
    }

    let productName = m.prize_name || '';
    let productValue: number | null = null;
    let prizeType = m.prize_type || '';
    let validityHours: number | null = null;
    if (m.prize_id) {
      const { data: prize } = await this.client
        .from('prizes')
        .select('prize_type, product_name, product_value, validity_hours')
        .eq('id', m.prize_id)
        .maybeSingle();
      if (prize) {
        prizeType = (prize as any).prize_type || prizeType;
        productName = (prize as any).product_name || productName;
        productValue = (prize as any).product_value ?? null;
        const vh = (prize as any).validity_hours;
        validityHours = typeof vh === 'number' && vh > 0 ? vh : null;
      }
    }

    let nickName = '';
    if (m.user_id) {
      const { data: user } = await this.client
        .from('users')
        .select('nick_name')
        .eq('user_id', m.user_id)
        .maybeSingle();
      nickName = (user as any)?.nick_name || '';
    }

    let expiryHours = validityHours;
    if (!expiryHours) {
      const { data: settings } = await this.client
        .from('lottery_settings')
        .select('redemption_expiry_hours')
        .limit(1)
        .maybeSingle();
      expiryHours = (settings as any)?.redemption_expiry_hours ?? 72;
    }
    const createdAt = new Date(m.created_at || m.drew_at).getTime();
    const expiresAt = createdAt + (expiryHours || 72) * 3600 * 1000;

    return {
      record_id: m.id,
      prize_id: m.prize_id || null,
      prize_name: m.prize_name || '',
      product_name: productName,
      product_value: productValue,
      prize_type: prizeType,
      nick_name: nickName,
      redemption_code: m.redemption_code,
      refund_status: m.refund_status || '',
      redeemed: m.refund_status === 'redeemed',
      expired: Date.now() > expiresAt,
      created_at: m.created_at || m.drew_at,
    };
  }

  /** 撤销核销：核销后30分钟内可撤销；支持部分份数撤销，撤销的份数恢复待使用（可重新核销或退款） */
  async revokeVerify(orderId: string, merchantUserId?: string, revokeCount?: number): Promise<Order> {
    const { data: order, error: findError } = await this.client
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();

    if (findError) throw new Error(`查询订单失败: ${findError.message}`);
    if (!order) throw new NotFoundException('订单不存在');
    if (order.status === 'refunded') throw new BadRequestException('订单已退款，无法撤销核销');

    const verifiedCount = order.verified_count || 0;
    if (verifiedCount <= 0 || !order.verified_at) {
      throw new BadRequestException('订单未核销，无需撤销');
    }

    // 撤销份数：默认全部撤销；指定时必须为 1 ~ verifiedCount 的整数
    let revokeQty = verifiedCount;
    if (revokeCount !== undefined && revokeCount !== null) {
      const qty = Math.floor(Number(revokeCount));
      if (!Number.isFinite(qty) || qty < 1 || qty > verifiedCount) {
        throw new BadRequestException(`撤销份数无效，最多可撤销 ${verifiedCount} 份`);
      }
      revokeQty = qty;
    }

    // 仅允许撤销30分钟内的核销
    const elapsed = Date.now() - new Date(order.verified_at).getTime();
    if (elapsed > 30 * 60 * 1000) {
      throw new BadRequestException('核销已超过30分钟，无法撤销');
    }

    // 商家权限：仅允许撤销本店订单（与核销一致的校验规则）
    if (merchantUserId && order.package_id) {
      const { data: pkg } = await this.client
        .from('packages')
        .select('merchant_id')
        .eq('id', order.package_id)
        .maybeSingle();
      const { data: merchantUser } = await this.client
        .from('users')
        .select('role, merchant_id')
        .eq('user_id', merchantUserId)
        .maybeSingle();

      if (merchantUser && merchantUser.role === 'merchant' && pkg) {
        if (Number(pkg.merchant_id) !== Number(merchantUser.merchant_id)) {
          throw new BadRequestException('该订单属于其他门店，无权撤销');
        }
      }
    }

    // 撤销的份数恢复待使用；全部撤销时清空核销时间，仍有核销份数时保留（时限继续流逝）
    const newVerifiedCount = verifiedCount - revokeQty;
    const totalQty = order.quantity || 1;
    const updatePayload: Record<string, any> = {
      verified_count: newVerifiedCount,
      // 与 verify 流程口径一致：全部份数处于已核销状态才算 used，否则回到 paid（可继续核销/退款）
      status: newVerifiedCount >= totalQty ? 'used' : 'paid',
      updated_at: new Date().toISOString(),
    };
    if (newVerifiedCount === 0) {
      updatePayload.verified_at = null;
    }

    const { data, error } = await this.client
      .from('orders')
      .update(updatePayload)
      .eq('id', orderId)
      // 乐观锁：并发撤销或与核销冲突时影响行数为 0，避免份数被重复回滚
      .eq('verified_count', verifiedCount)
      .select()
      .maybeSingle();

    if (error) throw new Error(`撤销核销失败: ${error.message}`);
    if (!data) {
      throw new BadRequestException('该订单核销状态已变更（可能被并发操作），请刷新后重试');
    }

    // 组队摇券商品券订单：撤销核销时同步中奖凭证状态，避免"我的优惠券"一直显示已使用
    const sourceRefId = (order as any).source_ref_id;
    if (sourceRefId) {
      await this.client
        .from('team_coupon_vouchers')
        .update({
          status: newVerifiedCount > 0 ? 'used' : 'unused',
          used_at: newVerifiedCount > 0 ? (order as any).verified_at || new Date().toISOString() : null,
        })
        .eq('id', sourceRefId);
    }

    // 回滚该订单的结算记录与商家余额（全部撤销：记录作废全额回滚；部分撤销：按份数比例回滚；容错，不影响撤销主流程）
    // 同时写入撤销流水（撤销时间/操作人/份数/扣回金额），供结算明细页红字行与导出对账
    await this.settlementService.rollbackOrderSettlement(orderId, revokeQty, verifiedCount, merchantUserId);

    // 消费返积分扣回：按撤销份数对应的金额扣回（核销 1 元 = 10 积分，最多扣回本单已发积分）
    await this.rollbackConsumePoints(order as Order, revokeQty);

    // 通知用户核销已被撤销（容错，不影响主流程）
    try {
      if (order.user_id) {
        await this.notificationService.notify(order.user_id, 'order_verify_revoked', {
          package_name: order.package_name || '',
          revoke_time: new Date().toISOString(),
        });
      }
    } catch (e) {
      console.warn('核销撤销通知发送失败:', e);
    }

    // 积分扣回已异步落库，返回对象同步最新值供前端展示
    const { data: finalOrder } = await this.client
      .from('orders')
      .select()
      .eq('id', orderId)
      .single();
    return (finalOrder || data) as Order;
  }

  /** 订单列表（按用户身份强制过滤：管理员看全平台，商户仅本店，其他角色拒绝） */
  async findAllForUser(
    userId: string,
    filters: { merchantId?: string; status?: string; startDate?: string; endDate?: string; verifiedBy?: string; keyword?: string },
  ): Promise<Order[]> {
    if (!userId) throw new ForbiddenException('请先登录');
    const { data: user } = await this.client
      .from('users')
      .select('role, merchant_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (!user) throw new ForbiddenException('用户不存在');
    const { merchantId, status, startDate, endDate, verifiedBy, keyword } = filters;
    if (user.role === 'admin') {
      if (merchantId) return this.findByMerchant(merchantId, status, startDate, endDate, verifiedBy, keyword);
      return this.findAll({ status, startDate, endDate, verifiedBy, keyword });
    }
    if (user.role === 'merchant') {
      if (!user.merchant_id) throw new ForbiddenException('账号未绑定门店');
      // 强制本店，忽略前端传入的 merchant_id
      return this.findByMerchant(String(user.merchant_id), status, startDate, endDate, verifiedBy, keyword);
    }
    throw new ForbiddenException('无权查看订单列表');
  }

  /** 统一核销查询：自动识别团购订单码或奖品兑换码（商户账号仅可查询本店订单/奖品） */
  async unifiedLookup(code: string, merchantUserId?: string): Promise<
    | { type: 'order'; order: Order }
    | { type: 'prize'; prize: NonNullable<Awaited<ReturnType<OrderService['findPrizeByRedemptionCode']>>> }
    | null
  > {
    let order: Order | null = null;
    try {
      order = await this.findByVerificationCode(code);
    } catch {
      order = null;
    }
    if (order) {
      await this.assertMerchantOwnsOrder(order, merchantUserId);
      return { type: 'order', order };
    }

    const prize = await this.findPrizeByRedemptionCode(code);
    if (prize) {
      await this.assertMerchantOwnsPrize(prize, merchantUserId);
      return { type: 'prize', prize };
    }

    return null;
  }

  /** 商户归属校验：商户角色仅可查询本店订单，管理员及其他角色不拦截 */
  private async assertMerchantOwnsOrder(order: Order, merchantUserId?: string): Promise<void> {
    if (!merchantUserId) return;
    const { data: user } = await this.client
      .from('users')
      .select('role, merchant_id')
      .eq('user_id', merchantUserId)
      .maybeSingle();
    if (!user || user.role !== 'merchant') return;
    if (!order.package_id) return;
    const { data: pkg } = await this.client
      .from('packages')
      .select('merchant_id')
      .eq('id', order.package_id)
      .maybeSingle();
    if (pkg && Number(pkg.merchant_id) !== Number(user.merchant_id)) {
      throw new BadRequestException('该订单属于其他门店，您只能查询本店订单');
    }
  }

  /** 商户归属校验：商户角色仅可查询本店奖品，管理员及其他角色不拦截 */
  private async assertMerchantOwnsPrize(
    prize: NonNullable<Awaited<ReturnType<OrderService['findPrizeByRedemptionCode']>>>,
    merchantUserId?: string,
  ): Promise<void> {
    if (!merchantUserId) return;
    const { data: user } = await this.client
      .from('users')
      .select('role, merchant_id')
      .eq('user_id', merchantUserId)
      .maybeSingle();
    if (!user || user.role !== 'merchant') return;
    if (!prize.prize_id) return;
    const { data: prizeRow } = await this.client
      .from('prizes')
      .select('merchant_id')
      .eq('id', prize.prize_id)
      .maybeSingle();
    if (prizeRow?.merchant_id && Number(prizeRow.merchant_id) !== Number(user.merchant_id)) {
      throw new BadRequestException('该奖品属于其他门店，您只能查询本店奖品');
    }
  }

  /** 统一核销：自动识别团购订单码或奖品兑换码并执行核销 */
  async unifiedVerify(code: string, verifyCount: number = 1, merchantUserId?: string): Promise<{ type: 'order' | 'prize'; data: any }> {
    // 1. 优先按团购订单码核销
    let order: Order | null = null;
    try {
      order = await this.findByVerificationCode(code);
    } catch {
      order = null;
    }
    if (order) {
      const verified = await this.verify(code, verifyCount, merchantUserId);
      return { type: 'order', data: verified };
    }

    // 2. 按抽奖奖品兑换码核销
    const prize = await this.findPrizeByRedemptionCode(code);
    if (!prize) throw new NotFoundException('未找到该核销码对应的订单或奖品');

    // 商家权限校验：admin 可核销所有；商家只能核销本店奖品
    if (merchantUserId) {
      const { data: merchantUser } = await this.client
        .from('users')
        .select('role, merchant_id')
        .eq('user_id', merchantUserId)
        .maybeSingle();
      const isAdmin = (merchantUser as any)?.role === 'admin';
      if (!isAdmin) {
        if (!merchantUser || (merchantUser as any).role !== 'merchant' || !(merchantUser as any).merchant_id) {
          throw new BadRequestException('您不是商家用户，无权核销');
        }
        if (prize.prize_id) {
          const { data: prizeRow } = await this.client
            .from('prizes')
            .select('merchant_id')
            .eq('id', prize.prize_id)
            .maybeSingle();
          const prizeMerchantId = (prizeRow as any)?.merchant_id;
          if (prizeMerchantId && prizeMerchantId !== (merchantUser as any).merchant_id) {
            throw new BadRequestException('该奖品属于其他门店，您只能核销本店奖品');
          }
        }
      }
    }

    if ((prize as any).refund_status === 'voided') throw new BadRequestException('关联订单已返现/退款，该奖品已作废');
    if ((prize as any).refund_status === 'refunded' || (prize as any).refund_status === 'refund_failed') {
      throw new BadRequestException('该奖品对应订单已原路退款，无需核销');
    }
    if (prize.redeemed) throw new BadRequestException('该奖品已核销过');
    if (prize.expired) throw new BadRequestException('该奖品兑换已过期，无法核销');

    const { data: updated, error } = await this.client
      .from('lottery_records')
      .update({
        refund_status: 'redeemed',
        redeemed_at: new Date().toISOString(),
        redeemed_by: merchantUserId || null,
      })
      .eq('id', prize.record_id)
      .select()
      .maybeSingle();
    if (error) throw new Error(`奖品核销失败: ${error.message}`);

    // 组队奖品：记录可能位于 team_lottery_members（lottery_records 未命中时回写为空），做一次兜底更新
    if (!updated) {
      const { error: memberErr } = await this.client
        .from('team_lottery_members')
        .update({
          refund_status: 'redeemed',
          redeemed_at: new Date().toISOString(),
          redeemed_by: merchantUserId || null,
        })
        .eq('id', prize.record_id);
      if (memberErr) throw new Error(`奖品核销失败: ${memberErr.message}`);
    }

    return { type: 'prize', data: { ...prize, redeemed: true, redeemed_at: new Date().toISOString() } };
  }

  // 节假日日期映射表
  private getHolidayDates(): Record<string, { name: string; start: string; end: string }> {
    return {
      qixi: { name: '七夕节', start: '2026-08-19', end: '2026-08-19' },
      zhongqiu: { name: '中秋节', start: '2026-09-25', end: '2026-09-27' },
      guoqing: { name: '国庆节', start: '2026-10-01', end: '2026-10-07' },
      shengdan: { name: '圣诞节', start: '2026-12-25', end: '2026-12-25' },
      yuandan: { name: '元旦', start: '2027-01-01', end: '2027-01-01' },
      chunjie: { name: '春节', start: '2027-01-28', end: '2027-02-03' },
    };
  }

  // 过期订单自动退款（折扣券规则：退款金额 = 支付金额 - 折扣券已返还金额，折扣权益作废）
  private async autoRefundOrder(order: Order): Promise<void> {
    if (order.status === 'refunded' || order.status === 'expired') return;

    const orderTotal = parseFloat(String(order.price || '0')) * (order.quantity || 1);
    const { data: lotteryRecords } = await this.client
      .from('lottery_records')
      .select('id, refund_amount')
      .eq('order_id', order.id)
      .in('refund_status', ['redeemed', 'locked', 'pending'])
      .gt('refund_amount', 0);
    const discountReturned = (lotteryRecords || []).reduce(
      (sum: number, r: { refund_amount: string | null }) => sum + parseFloat(r.refund_amount || '0'),
      0
    );
    const actualRefund = Math.max(0, Math.round((orderTotal - discountReturned) * 100) / 100);

    await this.client
      .from('orders')
      .update({
        status: 'refunded',
        refund_amount: actualRefund,
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id);

    // 折扣权益作废，不再返还
    if (lotteryRecords && lotteryRecords.length > 0) {
      await this.client
        .from('lottery_records')
        .update({ refund_status: 'voided' })
        .in('id', lotteryRecords.map((r: { id: string }) => r.id));
    }

    // 同时作废该订单所有未交付的奖品/权益（商品奖品、霸王餐等），避免退款后仍可核销
    // 已核销（redeemed）的记录不动：权益已交付，保留核销事实
    await this.client
      .from('lottery_records')
      .update({ refund_status: 'voided' })
      .eq('order_id', order.id)
      .in('refund_status', ['locked', 'pending']);

    // 组队抽奖联动：团长归属订单退款 → 队伍结束，整队已中奖奖品（含所有队员的任何奖品）全部作废。
    // 与手动退款路径（payment.service.refund）保持同一口径，队友奖品不再可核销/查看二维码。
    try {
      const { data: groups, error: groupsError } = await this.client
        .from('team_lottery_groups')
        .select('id')
        .eq('leader_order_id', order.id);
      if (groupsError) throw groupsError;
      const groupIds = (groups || []).map((group: any) => group.id);
      if (groupIds.length) {
        const { error: membersError } = await this.client
          .from('team_lottery_members')
          .update({ refund_status: 'voided', redemption_code: null })
          .in('group_id', groupIds)
          .eq('is_winner', true);
        if (membersError) throw membersError;
      }
      await this.client
        .from('team_lottery_groups')
        .update({ status: 'expired', leader_refunded: true, updated_at: new Date().toISOString() })
        .eq('leader_order_id', order.id)
        .eq('leader_refunded', false);
    } catch (e) {
      console.error(`[autoRefundOrder] 组队抽奖联动失败 order=${order.id}:`, e);
    }

    // 分销联动：订单退款后回收该订单未结算佣金，避免「已退款订单仍发佣金/可提现」的财务漏损
    if (order.order_no) {
      try {
        await this.distributionService.revokeByOrder(order.order_no, '订单过期自动退款回收');
      } catch (e) {
        console.error(`[autoRefundOrder] 分销佣金回收失败 order=${order.id}:`, e);
      }
    }
  }

  // 批量检测超时未支付订单并自动关单：回补库存 + 作废本单抽奖折扣券
  private async sweepExpiredPendingOrders(orders: Order[]): Promise<void> {
    const now = new Date();
    const expiredCreated = orders.filter(
      o =>
        o.status === 'created' &&
        o.pay_expire_at &&
        now > new Date(o.pay_expire_at),
    );
    for (const order of expiredCreated) {
      try {
        await this.closeOrder(order);
      } catch (e) {
        console.error(`[sweepExpiredPendingOrders] 关单失败 order=${order.id}:`, e);
      }
    }
  }

  // 超时关单（可被懒触发或定时任务复用）
  private async closeOrder(order: Order): Promise<void> {
    // 条件更新：仅当仍为待支付时才关单，避免与「刚支付成功」并发时误退库存/券
    const { data: closedRow } = await this.client
      .from('orders')
      .update({ status: 'closed', updated_at: new Date().toISOString() })
      .eq('id', order.id)
      .eq('status', 'created')
      .select('id')
      .maybeSingle();
    if (!closedRow) return;

    // 回补套餐库存
    if (order.package_id) {
      const quantity = parseInt(String(order.quantity || '1'), 10) || 1;
      const { data: pkg } = await this.client
        .from('packages')
        .select('stock')
        .eq('id', order.package_id)
        .single();
      if (pkg) {
        await this.client
          .from('packages')
          .update({ stock: (parseInt(pkg.stock, 10) || 0) + quantity })
          .eq('id', order.package_id);
      }
    }

    // 作废该订单锁定的抽奖折扣券（未支付不兑现）
    // 注意：lottery_records 无 prize_type 列，locked 状态仅存在于折扣券/霸王餐
    await this.client
      .from('lottery_records')
      .update({ refund_status: 'voided' })
      .eq('order_id', order.id)
      .eq('refund_status', 'locked');

    // 作废未完成的支付单
    await this.client
      .from('payments')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('order_id', order.id)
      .eq('status', 'prepay');

    // 解锁该订单占用的果园满减券（未支付，券退回券池）
    await this.client
      .from('orchard_coupons')
      .update({ status: 'unused', verify_order_id: null })
      .eq('verify_order_id', order.id)
      .eq('status', 'locked');

    // 解锁该订单占用的组队抽奖优惠券（未支付，券退回券池供下次下单使用）
    try {
      await this.couponsService.unlockCouponsByOrder(order.id);
    } catch (e) {
      console.error(`[closeOrder] 解锁组队优惠券失败 order=${order.id}:`, e);
    }
  }

  /**
   * 主动扫描全量「待支付且已超时」订单并关单（供定时任务/手动补偿端点调用）。
   * 关单会回补套餐库存、作废抽奖折扣券与支付单，并释放订单占用的优惠券（组队券 / 果园券）。
   * 不依赖用户打开订单页，保证「长时间未支付 → 自动关单 → 优惠券回流」。
   */
  async sweepExpiredCreatedOrders(limit = 200): Promise<{ scanned: number; closed: number }> {
    const { data, error } = await this.client
      .from('orders')
      .select('*')
      .eq('status', 'created')
      .not('pay_expire_at', 'is', null)
      .order('pay_expire_at', { ascending: true })
      .limit(limit);
    if (error) throw new Error(`查询待支付订单失败: ${error.message}`);

    const now = Date.now();
    const expired = ((data || []) as any[]).filter(
      (o) => o.pay_expire_at && new Date(o.pay_expire_at).getTime() < now,
    );

    let closed = 0;
    for (const order of expired) {
      try {
        await this.closeOrder(order as Order);
        closed += 1;
      } catch (e) {
        console.error(`[sweepExpiredCreatedOrders] 关单失败 order=${order.id}:`, e);
      }
    }
    return { scanned: (data || []).length, closed };
  }

  // 批量检测过期订单并自动退款
  /**
   * 主动扫描全量「已支付未核销」订单并执行过期自动退款（供定时任务/手动补偿端点调用）。
   * 复用列表查询与核销同款判定（套餐 valid_days / valid_date_end），幂等可重复执行。
   */
  async sweepExpiredPaidOrdersForRefund(): Promise<{ scanned: number; refunded: number }> {
    const { data: paidOrders, error } = await this.client
      .from('orders')
      .select('*')
      .eq('status', 'paid')
      .not('package_id', 'is', null);
    if (error) {
      console.error('[OrderExpireRefund] 拉取已支付订单失败:', error.message);
      return { scanned: 0, refunded: 0 };
    }
    const orders = (paidOrders || []) as Order[];
    let refunded = 0;
    for (const order of orders) {
      if (order.status !== 'paid' || !order.package_id) continue;
      // refundExpiredOrders 按订单逐一判定并退款，这里按单批次复用（不传 merchantId 即全量）
      const before: string = order.status;
      await this.refundExpiredOrders([order]);
      if (before === 'paid' && (order.status as string) === 'refunded') refunded += 1;
    }
    return { scanned: orders.length, refunded };
  }

  private async refundExpiredOrders(orders: Order[], merchantId?: string): Promise<void> {
    let pendingOrders = orders.filter(o => o.status === 'paid' && o.package_id);
    if (pendingOrders.length === 0) return;

    // 获取所有相关套餐的可用日期配置
    const packageIds = [...new Set(pendingOrders.map(o => o.package_id!))];
    let packagesQuery = this.client
      .from('packages')
      .select('id, merchant_id, valid_date_type, valid_days, valid_date_start, valid_date_end')
      .in('id', packageIds);
    if (merchantId) {
      packagesQuery = packagesQuery.eq('merchant_id', merchantId);
    }
    const { data: packages } = await packagesQuery;

    if (!packages) return;
    const pkgMap = new Map(packages.map(p => [p.id, p]));
    if (merchantId) {
      pendingOrders = pendingOrders.filter(o => pkgMap.has(o.package_id!));
      if (pendingOrders.length === 0) return;
    }
    const todayStr = localDateStr(new Date());

    for (const order of pendingOrders) {
      const pkg = pkgMap.get(order.package_id!);
      if (!pkg) continue;

      let expired = false;
      if (pkg.valid_date_type === 'days' && pkg.valid_days) {
        const purchaseDate = new Date(order.created_at);
        const expireDate = new Date(purchaseDate);
        expireDate.setDate(expireDate.getDate() + pkg.valid_days);
        if (todayStr > localDateStr(expireDate)) {
          expired = true;
        }
      } else if (pkg.valid_date_type === 'range' && pkg.valid_date_end) {
        if (todayStr > pkg.valid_date_end) {
          expired = true;
        }
      }

      if (expired) {
        await this.autoRefundOrder(order);
        order.status = 'refunded';
      }
    }
  }

  async findByVerificationCode(code: string): Promise<Order & { verify_warning?: string }> {
    const { data, error } = await this.client
      .from('orders')
      .select('*')
      .eq('verification_code', code)
      .maybeSingle();
    if (error) throw new Error(`查询订单失败: ${error.message}`);
    if (!data) throw new NotFoundException('核销码无效');

    const order = data as Order & { verify_warning?: string };

    // 如果订单是已支付待核销状态，检查核销规则并返回提示信息
    if (order.status === 'paid' && order.package_id) {
      const { data: pkg } = await this.client
        .from('packages')
        .select('*')
        .eq('id', order.package_id)
        .maybeSingle();

      if (pkg) {
        const now = new Date();
        const todayStr = localDateStr(now);
        const currentTime = localTimeStr(now);
        const currentWeekday = now.getDay();
        const warnings: string[] = [];

        // 可用日期
        if (pkg.valid_date_type === 'days' && pkg.valid_days) {
          const purchaseDate = new Date(order.created_at);
          const expireDate = new Date(purchaseDate);
          expireDate.setDate(expireDate.getDate() + pkg.valid_days);
          const expireStr = localDateStr(expireDate);
          if (todayStr > expireStr) {
            warnings.push(`已于${expireStr}过期`);
          }
        } else if (pkg.valid_date_type === 'range' && pkg.valid_date_start && pkg.valid_date_end) {
          if (todayStr < pkg.valid_date_start) {
            warnings.push(`${pkg.valid_date_start}起可用`);
          } else if (todayStr > pkg.valid_date_end) {
            warnings.push(`已于${pkg.valid_date_end}过期`);
          }
        }

        // 不可用日期
        if (pkg.unavailable_date_type === 'partial') {
          if (Array.isArray(pkg.unavailable_dates) && pkg.unavailable_dates.includes(todayStr)) {
            warnings.push(`${todayStr}不可用`);
          }
          if (Array.isArray(pkg.unavailable_weekdays) && pkg.unavailable_weekdays.includes(currentWeekday)) {
            const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
            warnings.push(`每周${pkg.unavailable_weekdays.map((d: number) => weekdayNames[d]).join('、')}不可用`);
          }
          if (Array.isArray(pkg.unavailable_holidays) && pkg.unavailable_holidays.length > 0) {
            const holidayDates = this.getHolidayDates();
            for (const hid of pkg.unavailable_holidays) {
              const dates = holidayDates[hid];
              if (dates && todayStr >= dates.start && todayStr <= dates.end) {
                warnings.push(`${dates.name}期间不可用`);
              }
            }
          }
        }

        // 可用时段
        if (pkg.available_time_type === 'custom' && pkg.available_time_start && pkg.available_time_end) {
          if (currentTime < pkg.available_time_start || currentTime > pkg.available_time_end) {
            warnings.push(`可用时段${pkg.available_time_start}~${pkg.available_time_end}`);
          }
        }

        if (warnings.length > 0) {
          order.verify_warning = warnings.join('；');
        }
      }
    }

    return order;
  }
}
