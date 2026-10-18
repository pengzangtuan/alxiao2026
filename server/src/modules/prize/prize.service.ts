import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';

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
  discount_rate: string;
  discount_cap: string;
  product_name: string;
  product_value: string;
  merchant_id: number | null;
  validity_hours: number | null;
  daily_quota: number | null;
  is_fallback: boolean;
  /** 库存自动补充：每周期补 stock_replenish_qty 份 */
  stock_auto_replenish: boolean;
  stock_replenish_cycle: 'weekly' | 'monthly' | null;
  stock_replenish_qty: number;
  created_at: string;
  updated_at: string | null;
}

@Injectable()
export class PrizeService {
  private client = getSupabaseClient();

  /** 补库存周期只允许 weekly / monthly，其它值一律按"未设置" */
  private normalizeCycle(cycle: unknown): 'weekly' | 'monthly' | null {
    return cycle === 'weekly' || cycle === 'monthly' ? cycle : null;
  }

  async findAll(merchantId?: string): Promise<Prize[]> {
    let query = this.client
      .from('prizes')
      .select('*');
    if (merchantId) {
      query = query.eq('merchant_id', Number(merchantId));
    }
    const { data, error } = await query.order('created_at', { ascending: true });
    if (error) throw new Error(`查询奖品列表失败: ${error.message}`);
    return (data as Prize[]) || [];
  }

  async findActive(merchantId?: string | number | null): Promise<Prize[]> {
    // C 端展示接口：兜底奖不在前端展示（仅后台参与候补抽奖），常规奖需有库存才展示
    let query = this.client
      .from('prizes')
      .select('*')
      .eq('is_active', true)
      .eq('is_fallback', false)
      .gt('stock', 0);
    if (merchantId !== undefined && merchantId !== null && `${merchantId}` !== '') {
      query = query.eq('merchant_id', Number(merchantId));
    }
    const { data, error } = await query.order('created_at', { ascending: true });
    if (error) throw new Error(`查询活动奖品失败: ${error.message}`);
    return (data as Prize[]) || [];
  }

  /** 通过订单解析所属商家（订单 → 套餐 → 商家），用于按商家隔离奖池 */
  async resolveMerchantIdByOrderId(orderId: string): Promise<string | number | null> {
    const { data: order } = await this.client
      .from('orders')
      .select('package_id')
      .eq('id', orderId)
      .maybeSingle();
    const packageId = (order as any)?.package_id;
    if (!packageId) return null;
    const { data: pkg } = await this.client
      .from('packages')
      .select('merchant_id')
      .eq('id', packageId)
      .maybeSingle();
    return (pkg as any)?.merchant_id ?? null;
  }

  async findOne(id: string): Promise<Prize> {
    const { data, error } = await this.client
      .from('prizes')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error(`查询奖品失败: ${error.message}`);
    if (!data) throw new NotFoundException('奖品不存在');
    return data as Prize;
  }

  /**
   * 校验同一商家奖池的启用奖品概率合计不得超过 100%。
   * 概率语义为“百分比”，合计超过 100% 会使后台配置值与实际中奖率不一致，
   * 并可能造成霸王餐等高价值奖品超发，属于财务风险，因此在保存时强校验。
   */
  private async assertProbabilityTotal(
    merchantId: number | null | undefined,
    incoming: { probability?: string | number | null },
    excludeId?: string,
  ): Promise<void> {
    let query = this.client
      .from('prizes')
      .select('id, probability, is_active')
      .eq('is_active', true);
    if (merchantId === null || merchantId === undefined) {
      query = query.is('merchant_id', null);
    } else {
      query = query.eq('merchant_id', Number(merchantId));
    }
    const { data, error } = await query;
    if (error) throw new Error(`校验奖品概率失败: ${error.message}`);

    const rows = (data as Array<{ id: string; probability: string | number | null }>) || [];

    // 先扣除被更新记录的旧概率，再叠加本次新值
    let total = 0;
    for (const row of rows) {
      if (excludeId && row.id === excludeId) continue;
      const value = Number(row.probability ?? 0);
      if (Number.isFinite(value)) total += value;
    }

    const nextValue = Number(incoming.probability ?? 0);
    if (incoming.probability !== undefined && Number.isFinite(nextValue)) {
      total += nextValue;
    }

    // 浮点容差：允许 100.0001 以内的误差
    if (total > 100.0001) {
      throw new BadRequestException(
        `奖品概率合计为 ${total.toFixed(2)}%，超过 100% 上限，请调整后再保存`,
      );
    }
  }

  async create(body: {
    name: string;
    description?: string;
    probability?: string;
    image_url?: string;
    stock?: number;
    prize_type?: PrizeType;
    coupon_amount?: number;
    coupon_min_spend?: number;
    discount_rate?: number;
    discount_cap?: number;
    product_name?: string;
    product_value?: number;
    merchant_id?: number | null;
    validity_hours?: number | null;
    daily_quota?: number | null;
    is_fallback?: boolean;
    stock_auto_replenish?: boolean;
    stock_replenish_cycle?: 'weekly' | 'monthly' | null;
    stock_replenish_qty?: number;
  }): Promise<Prize> {
    if (!body.name) throw new BadRequestException('奖品名称不能为空');
    if ((body.prize_type || 'coupon') === 'coupon') {
      const rate = body.discount_rate ?? 0;
      if (!(rate >= 1 && rate <= 9.9)) {
        throw new BadRequestException('优惠券的折扣比例必须在 1.0 ~ 9.9 折之间');
      }
    }

    // 概率上下限与合计校验（兜底奖同样占用概率，需一并计价）
    if (body.probability !== undefined) {
      const prob = Number(body.probability);
      if (!Number.isFinite(prob) || prob < 0 || prob > 100) {
        throw new BadRequestException('奖品概率必须在 0 ~ 100 之间');
      }
    }
    await this.assertProbabilityTotal(body.merchant_id ?? null, {
      probability: body.probability ?? '0',
    });

    const { data, error } = await this.client
      .from('prizes')
      .insert({
        name: body.name,
        description: body.description || null,
        probability: body.probability || '0',
        image_url: body.image_url || null,
        stock: body.stock ?? 0,
        merchant_id: body.merchant_id ?? null,
        prize_type: body.prize_type || 'coupon',
        coupon_amount: body.coupon_amount ?? 0,
        coupon_min_spend: Math.max(Number(body.coupon_min_spend) || 0, 0),
        discount_rate: body.discount_rate ?? 0,
        discount_cap: body.discount_cap ?? 0,
        product_name: body.product_name || '',
        product_value: body.product_value ?? 0,
        validity_hours: body.validity_hours ?? null,
        daily_quota: body.daily_quota ?? null,
        is_fallback: body.is_fallback ?? false,
        stock_auto_replenish: body.stock_auto_replenish ?? false,
        stock_replenish_cycle: this.normalizeCycle(body.stock_replenish_cycle),
        stock_replenish_qty: Math.max(Math.floor(Number(body.stock_replenish_qty) || 0), 0),
      })
      .select()
      .single();
    if (error) throw new Error(`创建奖品失败: ${error.message}`);
    return data as Prize;
  }

  async update(id: string, body: Partial<{
    name: string;
    description: string;
    probability: string;
    image_url: string;
    stock: number;
    is_active: boolean;
    prize_type: PrizeType;
    coupon_amount: number;
    coupon_min_spend: number;
    discount_rate: number;
    discount_cap: number;
    product_name: string;
    product_value: number;
    merchant_id: number | null;
    validity_hours: number | null;
    daily_quota: number | null;
    is_fallback: boolean;
    stock_auto_replenish: boolean;
    stock_replenish_cycle: 'weekly' | 'monthly' | null;
    stock_replenish_qty: number;
  }>): Promise<Prize> {
    const existing = await this.findOne(id);

    // 优惠券校验：折扣比例必须在 1.0 ~ 9.9 折之间
    const targetType = body.prize_type ?? existing.prize_type;
    const targetRate = body.discount_rate ?? parseFloat(String((existing as Prize & { discount_rate?: string }).discount_rate || '0'));
    if (targetType === 'coupon' && !(targetRate >= 1 && targetRate <= 9.9)) {
      throw new BadRequestException('优惠券的折扣比例必须在 1.0 ~ 9.9 折之间');
    }

    // 概率上下限与同门店合计校验，避免合计超过 100% 导致实际中奖率与配置不符
    if (body.probability !== undefined) {
      const prob = Number(body.probability);
      if (!Number.isFinite(prob) || prob < 0 || prob > 100) {
        throw new BadRequestException('奖品概率必须在 0 ~ 100 之间');
      }
    }
    const targetMerchantId =
      body.merchant_id !== undefined ? body.merchant_id : (existing.merchant_id ?? null);
    const targetActive = body.is_active !== undefined ? body.is_active : existing.is_active;
    if (targetActive) {
      await this.assertProbabilityTotal(
        targetMerchantId,
        {
          probability:
            body.probability !== undefined ? body.probability : existing.probability,
        },
        id,
      );
    }

    const updateData: Record<string, any> = {};
    if (body.name !== undefined) updateData.name = body.name;
    if (body.description !== undefined) updateData.description = body.description;
    if (body.probability !== undefined) updateData.probability = body.probability;
    if (body.image_url !== undefined) updateData.image_url = body.image_url;
    if (body.stock !== undefined) updateData.stock = body.stock;
    if (body.is_active !== undefined) updateData.is_active = body.is_active;
    if (body.prize_type !== undefined) updateData.prize_type = body.prize_type;
    if (body.coupon_amount !== undefined) updateData.coupon_amount = body.coupon_amount;
    if (body.coupon_min_spend !== undefined) {
      updateData.coupon_min_spend = Math.max(Number(body.coupon_min_spend) || 0, 0);
    }
    if (body.discount_rate !== undefined) updateData.discount_rate = body.discount_rate;
    if (body.discount_cap !== undefined) updateData.discount_cap = body.discount_cap;
    if (body.product_name !== undefined) updateData.product_name = body.product_name;
    if (body.product_value !== undefined) updateData.product_value = body.product_value;
    if (body.merchant_id !== undefined) updateData.merchant_id = body.merchant_id;
    if (body.validity_hours !== undefined) updateData.validity_hours = body.validity_hours;
    if (body.daily_quota !== undefined) updateData.daily_quota = body.daily_quota;
    if (body.is_fallback !== undefined) updateData.is_fallback = body.is_fallback;
    if (body.stock_auto_replenish !== undefined) updateData.stock_auto_replenish = body.stock_auto_replenish;
    if (body.stock_replenish_cycle !== undefined) {
      updateData.stock_replenish_cycle = this.normalizeCycle(body.stock_replenish_cycle);
    }
    if (body.stock_replenish_qty !== undefined) {
      updateData.stock_replenish_qty = Math.max(Math.floor(Number(body.stock_replenish_qty) || 0), 0);
    }
    updateData.updated_at = new Date().toISOString();

    const { data, error } = await this.client
      .from('prizes')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(`更新奖品失败: ${error.message}`);
    return data as Prize;
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);

    const { error } = await this.client
      .from('prizes')
      .delete()
      .eq('id', id);
    if (error) throw new Error(`删除奖品失败: ${error.message}`);
  }
}
