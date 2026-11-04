import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { RequestUser } from '@/auth/decorators';

export interface MatchGameAdInput {
  title?: string;
  subtitle?: string;
  image_url?: string | null;
  target_url?: string;
  accent_color?: string;
  sort_order?: number;
  is_active?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
}

@Injectable()
export class MatchGameAdsService {
  private readonly supabase = getSupabaseClient();

  /**
   * 结果页广告位数据源：
   * - merchant：当前门店在售团购套餐（点击跳套餐详情，无需商家维护广告）
   * - platform：平台自定义广告（match_game_ads 中 owner_type=platform）
   */
  async listPublic(merchantId: number) {
    const now = new Date().toISOString();

    // 平台广告：沿用原自定义广告逻辑
    const { data: adRows, error: adError } = await this.supabase
      .from('match_game_ads')
      .select('id, owner_type, merchant_id, title, subtitle, image_url, target_url, accent_color, sort_order')
      .eq('is_active', true)
      .eq('owner_type', 'platform')
      .or(`starts_at.is.null,starts_at.lte.${now}`)
      .or(`ends_at.is.null,ends_at.gt.${now}`)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(12);
    if (adError) throw new BadRequestException(`广告加载失败：${adError.message}`);

    // 商家团购套餐：当前门店在售套餐（未下架）
    const { data: pkgRows, error: pkgError } = await this.supabase
      .from('packages')
      .select('id, name, price, original_price, cover_image')
      .eq('merchant_id', String(merchantId))
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(8);
    if (pkgError) throw new BadRequestException(`团购套餐加载失败：${pkgError.message}`);

    // 批量计算实时销量：累计成功支付份数（已支付/已核销/已退款均计入，与套餐列表口径一致）
    const pkgIds = ((pkgRows || []) as any[]).map((p) => p.id);
    const salesMap = new Map<string, number>();
    if (pkgIds.length > 0) {
      const { data: orderRows } = await this.supabase
        .from('orders')
        .select('package_id, quantity')
        .in('package_id', pkgIds)
        .in('status', ['paid', 'used', 'refunded']);
      (orderRows || []).forEach((o: { package_id: string | number; quantity: number }) => {
        const key = String(o.package_id);
        salesMap.set(key, (salesMap.get(key) || 0) + (Number(o.quantity) || 1));
      });
    }

    const formatYuan = (n: number) => (n % 1 === 0 ? `${n}` : n.toFixed(2));
    const merchant = ((pkgRows || []) as any[]).map((pkg) => {
      const price = Number(pkg.price) || 0;
      const originalPrice = Number(pkg.original_price) || 0;
      const salesCount = salesMap.get(String(pkg.id)) || 0;
      const priceYuan = price > 0 ? `¥${formatYuan(price)}` : '';
      const subtitleParts: string[] = [];
      if (priceYuan) subtitleParts.push(priceYuan);
      if (originalPrice > price && price > 0) subtitleParts.push(`¥${formatYuan(originalPrice)}`);
      return {
        id: `pkg_${pkg.id}`,
        package_id: pkg.id,
        title: pkg.name,
        subtitle: subtitleParts.length > 0 ? subtitleParts.join(' ') : '查看团购详情',
        price: priceYuan,
        original_price: originalPrice > price ? `¥${formatYuan(originalPrice)}` : '',
        sales_count: salesCount,
        image_url: pkg.cover_image || null,
        target_url: `/pages/package-detail/index?id=${pkg.id}`,
        accent_color: '#FF5A65',
      };
    });

    return {
      merchant,
      platform: (adRows || []) as any[],
    };
  }

  async listManage(user: RequestUser, merchantId?: number) {
    const ownerType = user.role === 'merchant' ? 'merchant' : 'platform';
    let query = this.supabase.from('match_game_ads').select('*').eq('owner_type', ownerType);
    if (ownerType === 'merchant') query = query.eq('merchant_id', this.assertMerchantScope(user, merchantId));
    const { data, error } = await query.order('sort_order', { ascending: true }).order('created_at', { ascending: false }).limit(100);
    if (error) throw new BadRequestException(`广告列表加载失败：${error.message}`);
    return data || [];
  }

  async create(user: RequestUser, body: MatchGameAdInput & { merchant_id?: number }) {
    const isMerchant = user.role === 'merchant';
    const payload = {
      owner_type: isMerchant ? 'merchant' : 'platform',
      merchant_id: isMerchant ? this.assertMerchantScope(user, body.merchant_id) : null,
      ...this.normalize(body),
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await this.supabase.from('match_game_ads').insert(payload).select().single();
    if (error) throw new BadRequestException(`广告创建失败：${error.message}`);
    return data;
  }

  async update(user: RequestUser, id: string, body: MatchGameAdInput) {
    await this.assertAdScope(user, id);
    const { data, error } = await this.supabase.from('match_game_ads').update({ ...this.normalize(body), updated_at: new Date().toISOString() }).eq('id', id).select().single();
    if (error) throw new BadRequestException(`广告保存失败：${error.message}`);
    return data;
  }

  async remove(user: RequestUser, id: string) {
    await this.assertAdScope(user, id);
    const { data, error } = await this.supabase.from('match_game_ads').delete().eq('id', id).select('id');
    if (error) throw new BadRequestException(`广告删除失败：${error.message}`);
    if (!data?.length) throw new BadRequestException('广告不存在或已删除');
    return { id };
  }

  private normalize(body: MatchGameAdInput) {
    const title = String(body.title || '').trim();
    if (!title || title.length > 80) throw new BadRequestException('广告标题必填，且不能超过 80 个字');
    const targetUrl = String(body.target_url || '').trim();
    if (targetUrl && !/^\/pages\//.test(targetUrl) && !/^https:\/\//.test(targetUrl)) {
      throw new BadRequestException('跳转仅支持站内 /pages/ 路径或 https 链接');
    }
    const imageUrl = String(body.image_url || '').trim();
    if (imageUrl && !/^https:\/\//.test(imageUrl)) throw new BadRequestException('广告图片必须使用 https 地址');
    const startsAt = body.starts_at ? new Date(body.starts_at).toISOString() : null;
    const endsAt = body.ends_at ? new Date(body.ends_at).toISOString() : null;
    if (startsAt && endsAt && startsAt >= endsAt) throw new BadRequestException('结束时间必须晚于开始时间');
    return {
      title,
      subtitle: String(body.subtitle || '').trim().slice(0, 160),
      image_url: imageUrl || null,
      target_url: targetUrl,
      accent_color: /^#[0-9a-fA-F]{6}$/.test(body.accent_color || '') ? body.accent_color : '#6D5CFF',
      sort_order: Math.max(0, Math.floor(Number(body.sort_order) || 0)),
      is_active: body.is_active !== false,
      starts_at: startsAt,
      ends_at: endsAt,
    };
  }

  private assertMerchantScope(user: RequestUser, requestedId?: number) {
    const merchantId = Number(user.merchantId);
    if (!merchantId || (requestedId && Number(requestedId) !== merchantId)) {
      throw new ForbiddenException('只能管理当前门店的广告');
    }
    return merchantId;
  }

  private async assertAdScope(user: RequestUser, id: string) {
    const { data, error } = await this.supabase.from('match_game_ads').select('id, owner_type, merchant_id').eq('id', id).maybeSingle();
    if (error) throw new BadRequestException(`广告校验失败：${error.message}`);
    if (!data) throw new BadRequestException('广告不存在');
    if (user.role === 'merchant') this.assertMerchantScope(user, Number((data as any).merchant_id));
    else if ((data as any).owner_type !== 'platform') throw new ForbiddenException('平台管理员只能管理平台广告');
  }
}
