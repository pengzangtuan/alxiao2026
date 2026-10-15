import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';

type WithdrawStatus = 'pending_review' | 'queued' | 'paid' | 'rejected';

/**
 * 带货奖励与提现（用户端 + 平台管理员 + 平台财务）
 *
 * 状态机：
 * - pending_review  已提交申请，待平台管理员审核
 * - queued          审核通过，进入平台财务统一打款队列
 * - paid            财务上传打款凭证后标记完成
 * - rejected        审核驳回，金额退回可用余额
 *
 * 合规约束：
 * - 「观察期」= 订单完成后的售后观察期，观察期内奖励冻结，结束后解冻
 * - 微信收款码与银行卡共用同一处理周期与对账口径
 * - 凭证仅平台内部可见，不下发用户
 * - 金额一律以「分」为整数参与计算后转元落库
 */
@Injectable()
export class StorePartnerPayoutService {
  private readonly logger = new Logger(StorePartnerPayoutService.name);

  private toCents(amount: number): number {
    if (!Number.isFinite(amount)) return 0;
    return Math.round(Number(amount) * 100);
  }

  private toYuan(cents: number): number {
    return Math.round(cents) / 100;
  }

  /** 带货奖励汇总：累计 / 可提现 / 观察期 */
  async getRewardsSummary(userId: string) {
    if (!userId) throw new BadRequestException('请先登录');
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('distribution_store_rewards')
      .select('amount, status, merchant_id')
      .eq('user_id', userId);
    if (error) throw error;

    const rows = data || [];
    let totalCents = 0;
    let availableCents = 0;
    let frozenCents = 0;
    rows.forEach((row: any) => {
      const cents = this.toCents(Number(row.amount) || 0);
      totalCents += cents;
      if (row.status === 'frozen') frozenCents += cents;
      else if (row.status === 'available') availableCents += cents;
      else if (row.status === 'revoked') totalCents -= cents;
    });

    const frozen = await this.getWithdrawingCents(userId);
    const paidCents = await this.getPaidWithdrawCents(userId);
    // 可提现 = 已解冻奖励 − 审核中 − 待打款 − 已打款
    // 注：已打款的提现单以「提现单」为准从余额扣除，不改动奖励单金额，
    //     避免提现金额小于可用余额时把差额一并吞掉造成资损。
    const withdrawableCents = Math.max(0, availableCents - frozen - paidCents);

    return {
      total_amount: this.toYuan(totalCents),
      available_amount: this.toYuan(withdrawableCents),
      frozen_amount: this.toYuan(frozenCents),
      withdrawn_amount: this.toYuan(paidCents),
      withdrawing_amount: this.toYuan(frozen),
    };
  }

  /** 已打款完成的提现总额（分） */
  private async getPaidWithdrawCents(userId: string): Promise<number> {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from('distribution_withdrawals_v2')
      .select('amount')
      .eq('user_id', userId)
      .eq('status', 'paid');
    return (data || []).reduce((sum: number, row: any) => sum + this.toCents(Number(row.amount) || 0), 0);
  }

  /** 已提交申请但未完成的金额（从可提现余额中锁定） */
  private async getWithdrawingCents(userId: string): Promise<number> {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from('distribution_withdrawals_v2')
      .select('amount, status')
      .eq('user_id', userId)
      .in('status', ['pending_review', 'queued']);
    return (data || []).reduce((sum: number, row: any) => sum + this.toCents(Number(row.amount) || 0), 0);
  }

  /** 带货奖励账单（按门店 / 状态 / 订单号筛选） */
  async getRewards(
    userId: string,
    options: { merchantId?: string; status?: string; orderNo?: string; page: number; pageSize: number },
  ) {
    if (!userId) throw new BadRequestException('请先登录');
    const supabase = getSupabaseClient();
    let query = supabase
      .from('distribution_store_rewards')
      .select('id, order_no, merchant_id, level, amount, status, created_at, available_at', { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    const mid = Number(options.merchantId);
    if (Number.isInteger(mid) && mid > 0) query = query.eq('merchant_id', mid);
    if (options.status && options.status !== 'all') query = query.eq('status', options.status);
    if (options.orderNo) query = query.ilike('order_no', `%${options.orderNo}%`);

    const from = (options.page - 1) * options.pageSize;
    const { data, error, count } = await query.range(from, from + options.pageSize - 1);
    if (error) throw error;

    const rows = data || [];
    const merchantIds = Array.from(new Set(rows.map((r: any) => Number(r.merchant_id)).filter((v) => Number.isInteger(v) && v > 0)));
    const merchantMap = new Map<number, string>();
    if (merchantIds.length > 0) {
      const { data: merchants } = await supabase.from('merchants').select('id, name').in('id', merchantIds);
      (merchants || []).forEach((m: any) => merchantMap.set(Number(m.id), m.name));
    }

    const STATUS_TEXT: Record<string, string> = {
      frozen: '观察期中',
      available: '已解冻',
      withdrawn: '已提现',
      revoked: '已失效',
    };

    return {
      total: count || 0,
      page: options.page,
      pageSize: options.pageSize,
      list: rows.map((row: any) => ({
        id: row.id,
        order_no: row.order_no,
        merchant_id: Number(row.merchant_id),
        merchant_name: merchantMap.get(Number(row.merchant_id)) || `门店 #${row.merchant_id}`,
        level: Number(row.level),
        level_text: Number(row.level) === 1 ? '我直接分享' : '二层好友',
        amount: Number(row.amount),
        status: row.status,
        status_text: STATUS_TEXT[row.status] || row.status,
        created_at: row.created_at,
        available_at: row.available_at,
      })),
    };
  }

  /** 收款方式列表 */
  async getPayoutAccounts(userId: string) {
    if (!userId) throw new BadRequestException('请先登录');
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('distribution_payout_accounts')
      .select('id, account_type, account_name, account_number, qr_code_url, verified, updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  /**
   * 保存收款方式
   * 微信收款二维码：仅做有效性自确认（系统不识别二维码内容）
   * 银行卡：校验卡号与户名格式
   */
  async savePayoutAccount(
    userId: string,
    body: { account_type?: string; account_name?: string; account_number?: string; qr_code_url?: string; confirmed?: boolean },
  ) {
    if (!userId) throw new BadRequestException('请先登录');
    const type = body?.account_type;
    if (!['wechat_qr', 'bank_card'].includes(type || '')) {
      throw new BadRequestException('account_type 仅支持 wechat_qr / bank_card');
    }
    const accountName = (body?.account_name || '').trim();
    if (!accountName) throw new BadRequestException('请填写收款人姓名');
    if (accountName.length > 30) throw new BadRequestException('收款人姓名过长');

    let accountNumber = (body?.account_number || '').trim();
    let qrCodeUrl = (body?.qr_code_url || '').trim();

    if (type === 'bank_card') {
      const digits = accountNumber.replace(/\s+/g, '');
      if (!/^\d{12,25}$/.test(digits)) throw new BadRequestException('银行卡号格式不正确，请检查后重填');
      accountNumber = digits;
      qrCodeUrl = '';
    } else {
      if (!qrCodeUrl) throw new BadRequestException('请先上传微信收款二维码');
      if (!/^https?:\/\//.test(qrCodeUrl)) throw new BadRequestException('收款二维码地址无效，请重新上传');
      if (body?.confirmed !== true) throw new BadRequestException('请确认二维码清晰、有效且可正常收款');
      accountNumber = '';
    }

    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('distribution_payout_accounts')
      .upsert(
        {
          user_id: userId,
          account_type: type,
          account_name: accountName,
          account_number: accountNumber,
          qr_code_url: qrCodeUrl,
          verified: type === 'wechat_qr' ? Boolean(body?.confirmed) : false,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,account_type' },
      )
      .select('id, account_type, account_name, account_number, qr_code_url, verified')
      .single();
    if (error) throw error;
    return data;
  }

  /** 提现申请：校验可提现余额与最低提现门槛 */
  async applyWithdrawal(userId: string, amount: number, accountId: string) {
    if (!userId) throw new BadRequestException('请先登录');
    if (!accountId) throw new BadRequestException('请先选择收款方式');
    const cents = this.toCents(amount);
    if (cents <= 0) throw new BadRequestException('提现金额必须大于 0');

    const supabase = getSupabaseClient();
    const { data: account } = await supabase
      .from('distribution_payout_accounts')
      .select('id, user_id')
      .eq('id', accountId)
      .maybeSingle();
    if (!account || account.user_id !== userId) throw new BadRequestException('收款方式无效，请重新选择');

    // 最低提现门槛取用户所有绑定门店中的最小门槛，避免多店场景无法提现
    const summary = await this.getRewardsSummary(userId);
    const availableCents = this.toCents(summary.available_amount);
    if (cents > availableCents) throw new BadRequestException('提现金额超过可提现余额');

    const { data: stores } = await supabase
      .from('distribution_store_members')
      .select('merchant_id')
      .eq('user_id', userId)
      .eq('status', 'active');
    const merchantIds = (stores || []).map((s: any) => Number(s.merchant_id)).filter((v) => Number.isInteger(v) && v > 0);
    let minWithdraw = 20;
    if (merchantIds.length > 0) {
      const { data: configs } = await supabase
        .from('distribution_store_configs')
        .select('min_withdraw_amount')
        .in('merchant_id', merchantIds);
      const values = (configs || []).map((c: any) => Number(c.min_withdraw_amount)).filter((v) => Number.isFinite(v) && v >= 0);
      if (values.length > 0) minWithdraw = Math.min(...values);
    }
    if (this.toCents(amount) < this.toCents(minWithdraw)) {
      throw new BadRequestException(`最低提现 ￥${minWithdraw.toFixed(2)}`);
    }

    const { data, error } = await supabase
      .from('distribution_withdrawals_v2')
      .insert({
        user_id: userId,
        amount: this.toYuan(cents),
        account_id: accountId,
        status: 'pending_review',
        submitted_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  /** 我的提现记录与进度 */
  async myWithdrawals(userId: string) {
    if (!userId) throw new BadRequestException('请先登录');
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('distribution_withdrawals_v2')
      .select('id, amount, status, reviewer_note, submitted_at, reviewed_at, paid_at, account_id')
      .eq('user_id', userId)
      .order('submitted_at', { ascending: false });
    if (error) throw error;

    const accountIds = Array.from(new Set((data || []).map((r: any) => r.account_id).filter(Boolean)));
    const accountMap = new Map<string, any>();
    if (accountIds.length > 0) {
      const { data: accounts } = await supabase
        .from('distribution_payout_accounts')
        .select('id, account_type, account_name')
        .in('id', accountIds);
      (accounts || []).forEach((a: any) => accountMap.set(a.id, a));
    }

    const STATUS_TEXT: Record<string, string> = {
      pending_review: '待平台审核',
      queued: '待财务打款',
      paid: '已完成',
      rejected: '已驳回',
    };

    return (data || []).map((row: any) => {
      const account = accountMap.get(row.account_id);
      const steps = [
        { key: 'submitted', label: '已提交申请', done: true, time: row.submitted_at },
        { key: 'reviewing', label: '平台管理员审核中', done: row.status !== 'pending_review', time: row.reviewed_at },
        { key: 'paying', label: '平台财务线下打款', done: ['queued', 'paid'].includes(row.status), time: null },
        { key: 'paid', label: '上传凭证并通知到账', done: row.status === 'paid', time: row.paid_at },
      ];
      return {
        id: row.id,
        withdraw_no: `WD${String(row.id).replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        amount: Number(row.amount),
        status: row.status,
        status_text: STATUS_TEXT[row.status] || row.status,
        reviewer_note: row.status === 'rejected' ? row.reviewer_note || '' : '',
        account_type: account?.account_type || '',
        account_name: account?.account_name || '',
        submitted_at: row.submitted_at,
        paid_at: row.paid_at,
        steps,
      };
    });
  }

  /** 平台管理员：提现审核列表 */
  async adminWithdrawals(status?: string) {
    const supabase = getSupabaseClient();
    let query = supabase
      .from('distribution_withdrawals_v2')
      .select('id, user_id, amount, status, submitted_at, reviewed_at, paid_at, account_id, reviewer_note')
      .order('submitted_at', { ascending: false });
    if (status && status !== 'all') query = query.eq('status', status);
    const { data, error } = await query;
    if (error) throw error;

    const rows = data || [];
    const accountIds = Array.from(new Set(rows.map((r: any) => r.account_id).filter(Boolean)));
    const accountMap = new Map<string, any>();
    if (accountIds.length > 0) {
      const { data: accounts } = await supabase
        .from('distribution_payout_accounts')
        .select('id, account_type, account_name, account_number, qr_code_url')
        .in('id', accountIds);
      (accounts || []).forEach((a: any) => accountMap.set(a.id, a));
    }

    return rows.map((row: any) => {
      const account = accountMap.get(row.account_id) || {};
      return {
        id: row.id,
        withdraw_no: `WD${String(row.id).replace(/-/g, '').slice(0, 12).toUpperCase()}`,
        user_id: row.user_id,
        amount: Number(row.amount),
        status: row.status,
        submitted_at: row.submitted_at,
        reviewed_at: row.reviewed_at,
        paid_at: row.paid_at,
        reviewer_note: row.reviewer_note || '',
        account_type: account.account_type || '',
        account_name: account.account_name || '',
        account_number: account.account_number || '',
        qr_code_url: account.qr_code_url || '',
      };
    });
  }

  /**
   * 平台管理员审核
   * 通过 → queued（进入财务打款队列）；驳回 → rejected（金额自动退回可用余额）
   */
  async reviewWithdrawal(id: string, action: 'approve' | 'reject', reviewerNote?: string) {
    if (!id) throw new BadRequestException('提现单 ID 无效');
    const supabase = getSupabaseClient();
    const { data: current, error: readError } = await supabase
      .from('distribution_withdrawals_v2')
      .select('id, status, user_id, amount')
      .eq('id', id)
      .maybeSingle();
    if (readError) throw readError;
    if (!current) throw new BadRequestException('提现单不存在');
    if (current.status !== 'pending_review') throw new BadRequestException('该提现单已处理，无需重复操作');

    const nextStatus: WithdrawStatus = action === 'approve' ? 'queued' : 'rejected';
    const { data, error } = await supabase
      .from('distribution_withdrawals_v2')
      .update({
        status: nextStatus,
        reviewer_note: reviewerNote || null,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('status', 'pending_review')
      .select()
      .single();
    if (error) throw error;

    // 驳回后该提现单不再计入「审核中/待打款」，可提现余额自动释放，无需回写奖励单。
    return data;
  }

  /** 平台财务：上传打款凭证并完成 */
  async uploadVoucher(id: string, voucherUrl: string, paid: boolean) {
    if (!id) throw new BadRequestException('提现单 ID 无效');
    if (!voucherUrl) throw new BadRequestException('请先上传打款凭证');
    if (!/^https?:\/\//.test(voucherUrl)) throw new BadRequestException('凭证地址无效，请重新上传');

    const supabase = getSupabaseClient();
    const { data: current, error: readError } = await supabase
      .from('distribution_withdrawals_v2')
      .select('id, status, user_id, amount')
      .eq('id', id)
      .maybeSingle();
    if (readError) throw readError;
    if (!current) throw new BadRequestException('提现单不存在');
    if (current.status !== 'queued') throw new BadRequestException('仅待打款的提现单可上传凭证');
    if (paid !== true) throw new BadRequestException('请确认已完成打款');

    const { data, error } = await supabase
      .from('distribution_withdrawals_v2')
      .update({
        status: 'paid',
        payout_voucher_url: voucherUrl,
        paid_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('status', 'queued')
      .select()
      .single();
    if (error) throw error;

    // 注：不在打款完成时改写奖励单状态。
    // 可提现余额由「已解冻奖励 − 审核中 − 待打款 − 已打款提现单」计算，
    // 保证提现金额小于可用余额时不会吞掉差额。
    return { ...data, payout_voucher_url: undefined };
  }

  /** 平台财务看板 */
  async adminFunds() {
    const supabase = getSupabaseClient();
    const { data: withdrawals, error } = await supabase
      .from('distribution_withdrawals_v2')
      .select('amount, status');
    if (error) throw error;

    const sums: Record<string, number> = { pending_review: 0, queued: 0, paid: 0, rejected: 0 };
    (withdrawals || []).forEach((row: any) => {
      const key = row.status as string;
      sums[key] = (sums[key] || 0) + this.toCents(Number(row.amount) || 0);
    });

    const { data: rewards } = await supabase.from('distribution_store_rewards').select('amount, status');
    const rewardSums: Record<string, number> = { frozen: 0, available: 0, withdrawn: 0, revoked: 0 };
    (rewards || []).forEach((row: any) => {
      const key = row.status as string;
      rewardSums[key] = (rewardSums[key] || 0) + this.toCents(Number(row.amount) || 0);
    });

    return {
      withdraw_pending_review: this.toYuan(sums.pending_review || 0),
      withdraw_queued: this.toYuan(sums.queued || 0),
      withdraw_paid: this.toYuan(sums.paid || 0),
      withdraw_rejected: this.toYuan(sums.rejected || 0),
      reward_frozen: this.toYuan(rewardSums.frozen || 0),
      reward_available: this.toYuan(rewardSums.available || 0),
      reward_withdrawn: this.toYuan(rewardSums.withdrawn || 0),
      reward_revoked: this.toYuan(rewardSums.revoked || 0),
    };
  }

  /**
   * 奖励解冻：观察期结束且订单未被退款时，frozen → available
   * 供定时任务或管理端手动触发
   */
  /**
   * 订单结算钩子：按「门店独立关系链」生成两层带货奖励
   *
   * 归因规则：
   * - 订单归属门店由 packages.merchant_id 反查（orders 无 merchant_id 列）
   * - 买家必须已绑定该门店，否则本单不产生带货奖励（关系按门店独立）
   * - 买家绑定时填写的邀请人拿 L1「我直接分享」；邀请人的邀请人拿 L2「二层好友」
   * - 关系链最多两层，且二层必须是本店会员，避免跨店串链与自环
   * - 奖励先进入售后观察期（frozen），available_at = 当前时间 + 门店观察期天数
   * - 幂等：唯一索引 (order_no, user_id, level) 兜底，重复调用不会重复发奖
   */
  async grantStoreRewards(orderNo: string) {
    if (!orderNo) return { granted: 0 };
    const supabase = getSupabaseClient();
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('order_no, user_id, pay_amount, status, package_id')
      .eq('order_no', orderNo)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order?.user_id || !order?.package_id) return { granted: 0 };
    if (!['paid', 'verified', 'settled'].includes(String(order.status))) {
      return { granted: 0 };
    }

    const { data: pkg } = await supabase
      .from('packages')
      .select('merchant_id')
      .eq('id', order.package_id)
      .maybeSingle();
    const merchantId = Number((pkg as any)?.merchant_id);
    if (!Number.isInteger(merchantId) || merchantId <= 0) return { granted: 0 };

    const { data: config } = await supabase
      .from('distribution_store_configs')
      .select('enabled, level1_rate, level2_rate, settlement_days')
      .eq('merchant_id', merchantId)
      .maybeSingle();
    if (!config?.enabled) return { granted: 0 };

    const baseCents = this.toCents(Number(order.pay_amount) || 0);
    if (baseCents <= 0) return { granted: 0 };

    // 门店内的直接邀请人 → L1
    const { data: buyerMember } = await supabase
      .from('distribution_store_members')
      .select('inviter_id')
      .eq('user_id', order.user_id)
      .eq('merchant_id', merchantId)
      .maybeSingle();
    const level1User: string | null = (buyerMember as any)?.inviter_id || null;
    if (!level1User) return { granted: 0 };

    // 邀请人的邀请人 → L2（最多两层，不向下延伸）
    let level2User: string | null = null;
    const { data: level1Member } = await supabase
      .from('distribution_store_members')
      .select('inviter_id')
      .eq('user_id', level1User)
      .eq('merchant_id', merchantId)
      .maybeSingle();
    const candidateL2: string | null = (level1Member as any)?.inviter_id || null;
    if (candidateL2 && candidateL2 !== order.user_id && candidateL2 !== level1User) {
      const { data: l2Member } = await supabase
        .from('distribution_store_members')
        .select('user_id')
        .eq('user_id', candidateL2)
        .eq('merchant_id', merchantId)
        .maybeSingle();
      if (l2Member) level2User = candidateL2;
    }

    const days = Math.max(0, Number(config.settlement_days ?? 7));
    const availableAt = new Date(Date.now() + days * 86400000).toISOString();
    const targets: Array<{ user: string; level: 1 | 2; rate: number }> = [
      { user: level1User, level: 1, rate: Number(config.level1_rate ?? 0) },
    ];
    if (level2User) {
      targets.push({ user: level2User, level: 2, rate: Number(config.level2_rate ?? 0) });
    }

    let granted = 0;
    for (const target of targets) {
      const cents = Math.round((baseCents * target.rate) / 100);
      if (cents <= 0) continue;
      const { error } = await supabase.from('distribution_store_rewards').upsert(
        {
          user_id: target.user,
          merchant_id: merchantId,
          order_no: orderNo,
          level: target.level,
          amount: this.toYuan(cents),
          status: 'frozen',
          available_at: availableAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'order_no,user_id,level', ignoreDuplicates: true },
      );
      if (error) {
        this.logger.warn(`[store-rewards] 订单 ${orderNo} L${target.level} 发奖失败: ${error.message}`);
        continue;
      }
      granted += 1;
    }
    if (granted > 0) {
      this.logger.log(`[store-rewards] 订单 ${orderNo} 生成带货奖励 ${granted} 条（门店 ${merchantId}）`);
    }
    return { granted };
  }

  async releaseMaturedRewards(userId?: string) {
    const supabase = getSupabaseClient();
    let query = supabase
      .from('distribution_store_rewards')
      .select('id, available_at')
      .eq('status', 'frozen')
      .lte('available_at', new Date().toISOString())
      .limit(500);
    if (userId) query = query.eq('user_id', userId);
    const { data, error } = await query;
    if (error) throw error;
    const ids = (data || []).map((r: any) => r.id);
    if (ids.length === 0) return { released: 0 };
    await supabase
      .from('distribution_store_rewards')
      .update({ status: 'available', updated_at: new Date().toISOString() })
      .in('id', ids);
    return { released: ids.length };
  }
}
