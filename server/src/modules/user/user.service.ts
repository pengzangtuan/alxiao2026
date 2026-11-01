import { Injectable, NotFoundException, ForbiddenException, InternalServerErrorException, BadRequestException, Logger } from '@nestjs/common';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import { getWechatCredentials, saveWechatCredentials, getWechatConfigForAdmin, saveWechatPayCredentials, WechatPayConfigInput } from './wechat-config';
import { hashPassword, verifyPassword } from '@/auth/password.util';

// 角色编码：0=普通消费者，1=商家用户，2=系统管理员
export const ROLE_CONSUMER = 0;
export const ROLE_MERCHANT = 1;
export const ROLE_ADMIN = 2;

export function roleToCode(role: string): number {
  if (role === 'merchant') return ROLE_MERCHANT;
  if (role === 'admin') return ROLE_ADMIN;
  return ROLE_CONSUMER;
}

/** 对外返回用户数据前去掉密码字段，避免任何接口回传明文密码 */
export function sanitizeUser<T extends Record<string, any> | null | undefined>(user: T): T {
  if (!user || typeof user !== 'object') return user;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { password, ...rest } = user as Record<string, any>;
  return rest as T;
}

export interface UserPermissions {
  role_code: number;
  role: string;
  merchant_id: number | null;
  can_access_admin: boolean;      // 是否可访问管理后台（商家或管理员）
  can_view_all_merchants: boolean; // 是否可查看全平台数据（仅管理员）
  can_manage_own_store: boolean;   // 是否可管理本店（仅商家）
}

export interface User {
  id: string;
  user_id: string;
  nick_name: string | null;
  avatar_url: string | null;
  phone: string | null;
  password: string | null;
  login_type: string;
  open_id: string | null;
  gender: string;
  birthday: string | null;
  member_level: string;
  points: number;
  total_orders: number;
  total_spent: string;
  is_active: boolean;
  role: 'consumer' | 'merchant' | 'admin';
  merchant_id: number | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MerchantInfo {
  id: number;
  name: string;
  address: string | null;
  phone: string | null;
  logo: string | null;
  merchant_code: string | null;
  marketing_features?: Record<string, boolean> | null;
}

export interface UserStats {
  total_orders: number;
  unpaid_orders: number;
  pending_orders: number;
  used_orders: number;
  refunded_orders: number;
  total_spent: string;
  total_saved: string;
}

export interface UpdateUserBody {
  nick_name?: string;
  avatar_url?: string;
  phone?: string;
  gender?: string;
  birthday?: string;
}

@Injectable()
export class UserService {
  /** 用户列表（管理后台用，分页 + 关键词搜索） */
  async listUsers(page = 1, pageSize = 20, keyword?: string) {
    const supabase = getSupabaseClient();
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    let query = supabase
      .from('users')
      .select('user_id, nick_name, phone, avatar_url, role, merchant_id, created_at, last_login_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (keyword) {
      // 清洗 ilike 通配符与 or 语法分隔符，防止查询语法被破坏
      const kw = keyword.replace(/[%_,]/g, '');
      if (kw) {
        query = query.or(`nick_name.ilike.%${kw}%,phone.ilike.%${kw}%`);
      }
    }

    const { data, error, count } = await query;
    if (error) {
      console.error('获取用户列表失败:', error);
      throw new InternalServerErrorException('获取用户列表失败');
    }

    return {
      code: 200,
      msg: 'success',
      data: {
        list: data || [],
        total: count || 0,
        page,
        page_size: pageSize,
      },
    };
  }

  /** 系统/微信占位昵称：既不能代表用户真实资料，也不允许覆盖已设置的真实昵称 */
  private isPlaceholderNick(name?: string | null): boolean {
    const n = String(name || '').trim();
    if (!n) return true;
    return /^微信用户/.test(n) || /^邻居/.test(n) || /^匿名用户/.test(n) || n === '用户';
  }

  /**
   * 计算可写入的昵称：新值为空或占位时忽略；已有真实昵称时不覆盖。
   * 保证「首次授权填一次，之后登录自动沿用」。
   */
  private pickNickName(incoming?: string | null, current?: string | null): string | undefined {
    const next = String(incoming || '').trim();
    if (!next || this.isPlaceholderNick(next)) return undefined;
    if (current && !this.isPlaceholderNick(current)) return undefined;
    return next.slice(0, 20);
  }

  /** 计算可写入的头像：仅接受 http(s) 地址，已有头像时不覆盖 */
  private pickAvatarUrl(incoming?: string | null, current?: string | null): string | undefined {
    const next = String(incoming || '').trim();
    if (!/^https?:\/\//i.test(next)) return undefined;
    if (current) return undefined;
    return next.slice(0, 500);
  }

  /** 获取或创建用户 */
  async getOrCreate(userId: string, nickName?: string, avatarUrl?: string): Promise<User> {
    const supabase = getSupabaseClient();
    const { data: existing } = await supabase
      .from('users')
      .select('*')
      .eq('user_id', userId)
      .single();

    if (existing) {
      // 已存在用户仅更新最后登录时间；昵称/头像以数据库为准，
      // 避免前端 storage 旧缓存通过登录接口回写覆盖最新资料
      const { data: updated, error } = await supabase
        .from('users')
        .update({ last_login_at: new Date().toISOString() })
        .eq('user_id', userId)
        .select()
        .single();
      if (error) throw error;
      return updated as User;
    }

    const { data: created, error } = await supabase
      .from('users')
      .insert({
        user_id: userId,
        nick_name: nickName || null,
        avatar_url: avatarUrl || null,
        last_login_at: new Date().toISOString()
      })
      .select()
      .single();
    if (error) throw error;
    return created as User;
  }

  /** 手机号+密码登录（有记录直接登录，无记录自动注册） */
  /** 同一手机号存在多个账号时，按角色优先级选择：admin > merchant > consumer，同级取最近登录 */
  private pickAccountByPriority(users: User[]): User | undefined {
    const priority = (u: User) => (u.role === 'admin' ? 0 : u.role === 'merchant' ? 1 : 2);
    return [...users].sort((a, b) => {
      const diff = priority(a) - priority(b);
      if (diff !== 0) return diff;
      return new Date(b.last_login_at || 0).getTime() - new Date(a.last_login_at || 0).getTime();
    })[0];
  }

  async loginByPassword(phone: string, password: string, nickName?: string): Promise<User> {
    const supabase = getSupabaseClient();
    const { data: existingList } = await supabase
      .from('users')
      .select('*')
      .eq('phone', phone);
    const existing = this.pickAccountByPriority((existingList || []) as User[]);

    if (existing) {
      // 已有账号未设置密码（如微信注册/绑定手机号）时，禁止用本次传入的密码直接"认领"账号，防止凭手机号接管
      if (!existing.password) {
        throw new BadRequestException('该手机号账号未设置密码，请使用微信授权登录');
      }
      const verify = await verifyPassword(password, existing.password);
      if (!verify.valid) {
        throw new NotFoundException('密码错误');
      }
      const updateData: Record<string, unknown> = {
        last_login_at: new Date().toISOString()
      };
      // 历史明文密码：校验通过后立即改写为 bcrypt 哈希（渐进迁移）
      if (verify.needsRehash) {
        updateData.password = await hashPassword(password);
      }
      const nick = this.pickNickName(nickName, existing.nick_name);
      if (nick) {
        updateData.nick_name = nick;
      }
      const { data: updated, error } = await supabase
        .from('users')
        .update(updateData)
        .eq('user_id', existing.user_id)
        .select()
        .single();
      if (error) throw error;
      return updated as User;
    }

    const userId = `user_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const { data: created, error } = await supabase
      .from('users')
      .insert({
        user_id: userId,
        phone: phone,
        password: await hashPassword(password),
        nick_name: nickName || null,
        login_type: 'password',
        last_login_at: new Date().toISOString()
      })
      .select()
      .single();
    if (error) throw error;
    return created as User;
  }

  /** 手机验证码登录（有记录直接登录，无记录自动注册） */
  async loginBySms(phone: string, code: string, nickName?: string): Promise<User> {
    // 尚未接入短信服务：原逻辑任意 4-6 位数字即可登录任意手机号账号（含管理员）。
    // 现仅在显式开启 SMS_LOGIN_DEV_ENABLED=true 的开发环境下允许固定测试码 8888。
    const devEnabled = String(process.env.SMS_LOGIN_DEV_ENABLED || '').trim().toLowerCase() === 'true';
    if (!devEnabled) {
      throw new BadRequestException('短信验证码登录暂未开放，请使用微信授权或密码登录');
    }
    if (String(code || '') !== '8888') {
      throw new NotFoundException('验证码不正确');
    }

    const supabase = getSupabaseClient();
    const { data: existingList } = await supabase
      .from('users')
      .select('*')
      .eq('phone', phone);
    const existing = this.pickAccountByPriority((existingList || []) as User[]);

    if (existing) {
      const updateData: Record<string, unknown> = {
        last_login_at: new Date().toISOString()
      };
      const nick = this.pickNickName(nickName, existing.nick_name);
      if (nick) {
        updateData.nick_name = nick;
      }
      const { data: updated, error } = await supabase
        .from('users')
        .update(updateData)
        .eq('user_id', existing.user_id)
        .select()
        .single();
      if (error) throw error;
      return updated as User;
    }

    const userId = `user_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const { data: created, error } = await supabase
      .from('users')
      .insert({
        user_id: userId,
        phone: phone,
        nick_name: nickName || null,
        login_type: 'sms',
        last_login_at: new Date().toISOString()
      })
      .select()
      .single();
    if (error) throw error;
    return created as User;
  }

  /**
   * 微信登录凭证校验：小程序端 Taro.login() 获取的 code → 换取 openid
   * https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/user-login/code2Session.html
   * 需在 server/.env 配置 WECHAT_APPID / WECHAT_SECRET
   */
  /** 超管权限校验 */
  async assertAdminUser(adminUserId: string) {
    if (!adminUserId) throw new BadRequestException('缺少管理员身份');
    const supabase = getSupabaseClient();
    const { data: adminUser } = await supabase
      .from('users')
      .select('role')
      .eq('user_id', adminUserId)
      .maybeSingle();
    if (!adminUser || String((adminUser as any)?.role || '').toLowerCase() !== 'admin') {
      throw new BadRequestException('仅平台管理员可执行此操作');
    }
  }

  /** 管理后台：查看微信配置（secret 打码） */
  async getWechatConfig(adminUserId: string) {
    await this.assertAdminUser(adminUserId);
    return getWechatConfigForAdmin();
  }

  /** 管理后台：保存微信配置（AppID/AppSecret 入库，作为环境变量的兜底；secret 留空则保留已有值） */
  async updateWechatConfig(adminUserId: string, appid: string, secret: string) {
    await this.assertAdminUser(adminUserId);
    if (!appid?.trim()) throw new BadRequestException('请填写 AppID');
    let finalSecret = secret?.trim() || '';
    if (!finalSecret) {
      // 未填 secret：保留数据库已有值
      const supabase = getSupabaseClient();
      const { data } = await supabase
        .from('wechat_config')
        .select('secret')
        .eq('id', 1)
        .maybeSingle();
      finalSecret = (data as any)?.secret || '';
      if (!finalSecret) throw new BadRequestException('首次配置请填写 AppSecret');
    }
    await saveWechatCredentials(appid, finalSecret);
    return getWechatConfigForAdmin();
  }

  /** 管理后台：保存微信支付商户配置（私钥留空则保留已有值） */
  async updateWechatPayConfig(adminUserId: string, input: WechatPayConfigInput) {
    await this.assertAdminUser(adminUserId);
    if (!input.mch_id?.trim()) throw new BadRequestException('请填写商户号（mch_id）');
    if (!input.mch_serial_no?.trim()) throw new BadRequestException('请填写商户证书序列号');
    if (!input.api_v3_key?.trim()) throw new BadRequestException('请填写 APIv3 密钥');

    // 私钥/公钥留空 → 保留数据库已有值（避免每次保存重填）
    const supabase = getSupabaseClient();
    const { data: existing } = await supabase
      .from('wechat_config')
      .select('private_key, pay_public_key')
      .eq('id', 1)
      .maybeSingle();
    const privateKey = input.private_key?.trim() || (existing as any)?.private_key || '';
    if (!privateKey) throw new BadRequestException('首次配置请填写商户 API 证书私钥');
    const payPublicKey = input.pay_public_key?.trim() || (existing as any)?.pay_public_key || '';

    await saveWechatPayCredentials({
      ...input,
      private_key: privateKey,
      pay_public_key: payPublicKey,
    });
    return getWechatConfigForAdmin();
  }

  async code2Session(code: string): Promise<{ openid: string; unionid?: string }> {
    const logger = new Logger('UserService.code2Session');
    if (!code) throw new BadRequestException('缺少微信登录 code');
    const { appid, secret, source } = await getWechatCredentials();
    if (!appid || !secret) {
      logger.error('code2session: 未找到微信配置（环境变量与数据库 wechat_config 均为空）');
      throw new BadRequestException('微信登录未配置，请联系管理员在后台配置微信 AppID/AppSecret');
    }
    logger.log(`code2session 配置来源: ${source}`);
    const url =
      `https://api.weixin.qq.com/sns/jscode2session?appid=${appid}` +
      `&secret=${secret}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`;
    const res = await fetch(url);
    const data: any = await res.json();
    if (!data?.openid) {
      logger.warn(`code2session 失败: ${JSON.stringify(data)}`);
      throw new BadRequestException(
        `微信登录失败: ${data?.errmsg || '凭证无效'}（errcode=${data?.errcode ?? 'unknown'}）`,
      );
    }
    return { openid: data.openid, unionid: data.unionid };
  }

  /** 微信接口调用凭证缓存 */
  private wxAccessTokenCache: { token: string; expiresAt: number } | null = null;

  /** 获取微信接口调用凭证（内存缓存，提前 5 分钟刷新） */
  private async getWxAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.wxAccessTokenCache && this.wxAccessTokenCache.expiresAt > now) {
      return this.wxAccessTokenCache.token;
    }
    const { appid, secret } = await getWechatCredentials();
    if (!appid || !secret) throw new BadRequestException('微信登录未配置，请联系管理员在后台配置微信 AppID/AppSecret');
    const res = await fetch(
      `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${appid}&secret=${secret}`
    );
    const data = await res.json();
    if (!data.access_token) {
      console.error('[UserService] getWxAccessToken 失败:', data);
      throw new BadRequestException(data.errmsg || '获取微信凭证失败');
    }
    this.wxAccessTokenCache = {
      token: data.access_token,
      expiresAt: now + (Number(data.expires_in || 7200) - 300) * 1000
    };
    return data.access_token;
  }

  /** 手机号快速验证：phoneCode 换手机号（失败返回 null，不阻塞登录） */
  async getPhoneNumberByCode(phoneCode: string): Promise<string | null> {
    try {
      const token = await this.getWxAccessToken();
      const res = await fetch(
        `https://api.weixin.qq.com/wxa/business/getuserphonenumber?access_token=${token}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: phoneCode })
        }
      );
      const data = await res.json();
      if (data.errcode !== 0) {
        console.warn('[UserService] getuserphonenumber 返回错误:', data);
        return null;
      }
      return data.phone_info?.purePhoneNumber || data.phone_info?.phoneNumber || null;
    } catch (e) {
      console.warn('[UserService] getPhoneNumberByCode 异常:', e);
      return null;
    }
  }

  /** 判断是否为手机号唯一约束冲突 */
  private isPhoneUniqueViolation(error: unknown): boolean {
    const e = error as { message?: string; details?: string };
    const msg = `${e?.message || ''} ${e?.details || ''}`;
    return msg.includes('users_phone_unique') || msg.includes('duplicate key');
  }

  /** 将微信 openId 绑定到已有手机号账号（账号合并）：返回 null 表示无该手机号账号 */
  private async bindWechatToPhoneAccount(
    openId: string,
    phone: string,
    nickName?: string,
    avatarUrl?: string
  ): Promise<User | null> {
    const supabase = getSupabaseClient();
    const { data: list } = await supabase.from('users').select('*').eq('phone', phone);
    const target = this.pickAccountByPriority((list || []) as User[]);
    if (!target) return null;

    const updateData: Record<string, unknown> = {
      open_id: openId,
      last_login_at: new Date().toISOString()
    };
    // 昵称/头像仅在已有账号缺失时补充，不覆盖用户已设置的资料
    const nick = this.pickNickName(nickName, target.nick_name);
    if (nick) updateData.nick_name = nick;
    const avatar = this.pickAvatarUrl(avatarUrl, target.avatar_url);
    if (avatar) updateData.avatar_url = avatar;

    const { data: bound, error } = await supabase
      .from('users')
      .update(updateData)
      .eq('user_id', target.user_id)
      .select()
      .single();
    if (error) throw error;
    console.log('[UserService] 微信账号已绑定到已有手机号账号:', target.user_id);
    return bound as User;
  }

  /** 微信授权登录（有记录直接登录，无记录自动注册；手机号已注册时自动绑定合并账号） */
  async loginByWechat(openId: string, nickName?: string, avatarUrl?: string, phone?: string): Promise<User> {
    const supabase = getSupabaseClient();
    const now = new Date().toISOString();
    const { data: existing } = await supabase
      .from('users')
      .select('*')
      .eq('open_id', openId)
      .single();

    if (existing) {
      const updateData: Record<string, unknown> = { last_login_at: now };
      // 已经是真实资料的账号，登录不再回写昵称头像，避免占位数据（微信用户/游客头像）覆盖
      const nick = this.pickNickName(nickName, existing.nick_name);
      if (nick) updateData.nick_name = nick;
      const avatar = this.pickAvatarUrl(avatarUrl, existing.avatar_url);
      if (avatar) updateData.avatar_url = avatar;
      if (phone) updateData.phone = phone;
      let { data: updated, error } = await supabase
        .from('users')
        .update(updateData)
        .eq('user_id', existing.user_id)
        .select()
        .single();
      if (error && phone && this.isPhoneUniqueViolation(error)) {
        // 授权手机号已被其他账号占用：忽略手机号更新，不阻塞登录
        console.warn('[UserService] 手机号已被其他账号占用，跳过手机号更新:', phone);
        delete updateData.phone;
        const retry = await supabase
          .from('users')
          .update(updateData)
          .eq('user_id', existing.user_id)
          .select()
          .single();
        updated = retry.data;
        error = retry.error;
      }
      if (error) throw error;
      return updated as User;
    }

    // open_id 未命中但手机号已注册：绑定微信到已有账号，避免手机号唯一约束冲突
    if (phone) {
      const bound = await this.bindWechatToPhoneAccount(openId, phone, nickName, avatarUrl);
      if (bound) return bound;
    }

    const userId = `user_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const { data: created, error } = await supabase
      .from('users')
      .insert({
        user_id: userId,
        open_id: openId,
        nick_name: nickName || null,
        avatar_url: avatarUrl || null,
        phone: phone || null,
        login_type: 'wechat',
        last_login_at: now
      })
      .select()
      .single();
    if (error && phone && this.isPhoneUniqueViolation(error)) {
      // 并发/数据原因导致注册时手机号冲突：降级为绑定已有账号
      const bound = await this.bindWechatToPhoneAccount(openId, phone, nickName, avatarUrl);
      if (bound) return bound;
    }
    if (error) throw error;
    return created as User;
  }

  /** 根据 user_id 获取用户 */
  async findByUserId(userId: string): Promise<User> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('user_id', userId)
      .single();
    if (error || !data) throw new NotFoundException('用户不存在');
    return data as User;
  }

  /**
   * 校验登录态是否有效（供各营销模块统一登录守卫调用）
   * 判定：user_id 存在 + 后端 users 表能查到该用户
   */
  async checkSession(userId?: string): Promise<{
    valid: boolean;
    reason?: string;
    user?: {
      user_id: string;
      nick_name: string | null;
      avatar_url: string | null;
      role: string | null;
      merchant_id: number | null;
      has_openid: boolean;
      last_login_at: string | null;
    };
  }> {
    if (!userId) return { valid: false, reason: 'missing_user_id' };
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('users')
      .select('user_id, nick_name, avatar_url, role, merchant_id, open_id, last_login_at, login_type')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) {
      console.error('[UserService] checkSession 查询失败:', error);
      throw error;
    }
    if (!data) return { valid: false, reason: 'user_not_found' };
    return {
      valid: true,
      user: {
        user_id: data.user_id,
        nick_name: data.nick_name,
        avatar_url: data.avatar_url,
        role: data.role,
        merchant_id: data.merchant_id,
        has_openid: Boolean(data.open_id),
        last_login_at: data.last_login_at,
      },
    };
  }

  /**
   * 已登录账号绑定微信 open_id（支付场景就地绑定）
   * 用于商户/超管/手机号注册账号在小程序内自助绑定当前微信号
   */
  async bindWechatToUser(userId: string, code: string): Promise<User> {
    const session = await this.code2Session(code);
    const openId = session?.openid ? String(session.openid) : '';
    if (!openId) throw new BadRequestException('微信授权失败，请重试');
    const supabase = getSupabaseClient();
    const { data: existing } = await supabase
      .from('users')
      .select('user_id')
      .eq('open_id', openId)
      .maybeSingle();
    if (existing && existing.user_id !== userId) {
      throw new BadRequestException('该微信已绑定其他账号，请直接使用微信授权登录');
    }
    const { data, error } = await supabase
      .from('users')
      .update({ open_id: openId, last_login_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select()
      .single();
    if (error || !data) throw new NotFoundException('用户不存在');
    new Logger('UserService.bindWechat').log(`账号 ${userId} 已绑定微信 open_id`);
    return data as User;
  }

  /** 更新用户资料 */
  async update(userId: string, body: UpdateUserBody): Promise<User> {
    const supabase = getSupabaseClient();
    const updateData: Record<string, unknown> = {
      updated_at: new Date().toISOString()
    };
    // 昵称/头像净化：占位昵称不写入；头像仅接受 http(s) 地址，避免脏数据进库
    if (body.nick_name !== undefined) {
      const nick = String(body.nick_name || '').trim().slice(0, 20);
      if (nick && !this.isPlaceholderNick(nick)) updateData.nick_name = nick;
    }
    if (body.avatar_url !== undefined) {
      const avatar = String(body.avatar_url || '').trim();
      updateData.avatar_url = /^https?:\/\//i.test(avatar) ? avatar.slice(0, 500) : null;
    }
    if (body.phone !== undefined) updateData.phone = body.phone;
    if (body.gender !== undefined) updateData.gender = body.gender;
    if (body.birthday !== undefined) updateData.birthday = body.birthday;

    const { data, error } = await supabase
      .from('users')
      .update(updateData)
      .eq('user_id', userId)
      .select()
      .single();
    if (error || !data) throw new NotFoundException('用户不存在');
    return data as User;
  }

  /** 绑定门店（商家用户） */
  async bindMerchant(userId: string, merchantId: number): Promise<User> {
    const supabase = getSupabaseClient();
    // 验证门店存在
    const { data: merchant } = await supabase
      .from('merchants')
      .select('id, name')
      .eq('id', merchantId)
      .single();
    if (!merchant) throw new NotFoundException('门店不存在');

    const { data, error } = await supabase
      .from('users')
      .update({
        role: 'merchant',
        merchant_id: merchantId,
        updated_at: new Date().toISOString()
      })
      .eq('user_id', userId)
      .select()
      .single();
    if (error || !data) throw new NotFoundException('用户不存在');
    return data as User;
  }

  /** 解绑门店（变回消费者） */
  async unbindMerchant(userId: string): Promise<User> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('users')
      .update({
        role: 'consumer',
        merchant_id: null,
        updated_at: new Date().toISOString()
      })
      .eq('user_id', userId)
      .select()
      .single();
    if (error || !data) throw new NotFoundException('用户不存在');
    return data as User;
  }

  /** 获取用户关联的门店信息 */
  async getMerchantInfo(userId: string): Promise<MerchantInfo | null> {
    const supabase = getSupabaseClient();
    const { data: user } = await supabase
      .from('users')
      .select('merchant_id, role')
      .eq('user_id', userId)
      .single();
    if (!user || user.role !== 'merchant' || !user.merchant_id) return null;

    const { data: merchant } = await supabase
      .from('merchants')
      .select('id, name, address, phone, logo, merchant_code, marketing_features')
      .eq('id', user.merchant_id)
      .single();
    return merchant as MerchantInfo | null;
  }

  /** 获取所有门店列表 */
  async getMerchantList(): Promise<MerchantInfo[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('merchants')
      .select('id, name, address, phone, logo, merchant_code, marketing_features')
      .order('id');
    if (error) throw error;
    return (data || []) as MerchantInfo[];
  }

  /** 获取用户权限信息（前端仅做显示/隐藏控制） */
  async getUserPermissions(userId: string): Promise<UserPermissions> {
    const supabase = getSupabaseClient();
    const { data: user } = await supabase
      .from('users')
      .select('role, merchant_id')
      .eq('user_id', userId)
      .single();

    const role = user?.role || 'consumer';
    const merchantId = user?.merchant_id || null;
    const roleCode = roleToCode(role);

    return {
      role_code: roleCode,
      role,
      merchant_id: merchantId,
      can_access_admin: roleCode === ROLE_MERCHANT || roleCode === ROLE_ADMIN,
      can_view_all_merchants: roleCode === ROLE_ADMIN,
      can_manage_own_store: roleCode === ROLE_MERCHANT && merchantId !== null,
    };
  }

  /** 获取商家统计数据 */
  async getMerchantStats(userId: string, rangeQuery?: { start_date?: string; end_date?: string }): Promise<{
    totalSales: number;
    totalOrders: number;
    totalRevenue: string;
    verifiedAmount: string;
    verifiedCount: number;
    prizeCount: number;
    todaySales: number;
    todayOrders: number;
    todayRevenue: string;
    todayVerifiedAmount: string;
    todayVerifiedCount: number;
    todayLotteryUsers: number;
    todayRefundAmount: string;
    todayRefundedQty: number;
    todayFreeMealWinners: number;
    totalRefundedQty: number;
    totalRefundAmount: string;
    todayCommissionAmount: string;
    totalCommissionAmount: string;
    rangeSales: number;
    rangeOrders: number;
    rangeRevenue: string;
    rangeVerifiedCount: number;
    rangeVerifiedAmount: string;
    rangeLotteryUsers: number;
    rangeRefundAmount: string;
    rangeRefundedQty: number;
    rangeFreeMealWinners: number;
  }> {
    const supabase = getSupabaseClient();

    // 获取用户关联的 merchant_id
    const { data: user } = await supabase
      .from('users')
      .select('merchant_id, role')
      .eq('user_id', userId)
      .single();

    let orders: any[] = [];
    let merchantOrderIds: Set<string> | null = null;
    let statsMerchantId: number | null = null;

    if (user && user.role === 'merchant' && user.merchant_id) {
      // 商家用户：只统计关联门店的数据
      const merchantId = user.merchant_id;
      statsMerchantId = merchantId;
      const { data: packages } = await supabase
        .from('packages')
        .select('id')
        .eq('merchant_id', merchantId);
      const packageIds = (packages || []).map(p => p.id);

      if (packageIds.length > 0) {
        const { data: allOrders } = await supabase
          .from('orders')
          .select('id, status, price, quantity, verified_count, refunded_quantity, refund_amount, verified_at, created_at')
          .in('package_id', packageIds);
        orders = allOrders || [];
        merchantOrderIds = new Set(orders.map(o => o.id));
      } else {
        merchantOrderIds = new Set();
      }
    } else if (user && user.role === 'admin') {
      // 系统管理员：返回全平台统计数据
      const { data: allOrders } = await supabase
        .from('orders')
        .select('status, price, quantity, verified_count, refunded_quantity, refund_amount, verified_at, created_at');
      orders = allOrders || [];
    } else {
      // 普通消费者：无权限查看商家统计，返回空数据
      orders = [];
    }

    // 财务口径工具：
    // - 有效份数 = 购买份数 − 退款份数（退款的份数不计入流水/营收）
    // - 核销金额 = 单价 × 实际核销份数（核销一份记一份，部分核销也计入；已撤销的核销 verified_count 已回减，天然不计入）
    const effQty = (o: any) => Math.max((Number(o.quantity) || 0) - (Number(o.refunded_quantity) || 0), 0);
    const verAmt = (o: any) => Number(o.price || 0) * (Number(o.verified_count) || 0);
    // 退款金额口径：orders.refund_amount 为消费者退款的真实打款金额
    // （主动退款与过期退款均按「实付 − 中奖返现 − 已退」写入，霸王餐/折扣券返现已扣除），
    // 直接取该权威值，避免与下方「中奖返现合计」叠加造成同一笔钱双重统计；
    // 仅历史数据缺该字段时按 份数×单价 估算
    const refAmt = (o: any) => {
      const qty = Number(o.refunded_quantity) || 0;
      if (qty <= 0) return 0;
      if (o.refund_amount !== undefined && o.refund_amount !== null) {
        return Number(o.refund_amount) || 0;
      }
      return Number(o.price || 0) * qty;
    };
    // 已核销口径：已核销份数的金额永远计入——已核销份数不可退款，与订单后续状态无关。
    // 「部分核销 + 剩余份数退款」的订单状态会变为 refunded，若按状态排除会把已核销金额整单消减（BUG），
    // cancelled 订单未支付不可能有核销份数，verified_count>0 天然将其排除。
    const isVerifiedActive = (o: any) => (Number(o.verified_count) || 0) > 0;

    // 总售卖数据（金额 = 单价 × 份数）
    const totalOrders = orders.length;
    const totalSales = orders.reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
    // 总流水：扣除已退款份数（净成交口径）
    const totalRevenue = orders
      .reduce((sum, o) => sum + Number(o.price || 0) * effQty(o), 0)
      .toFixed(2);
    // 消费者退款金额（按退款份数 × 单价；中奖返现在下方统一合并为累计退款金额）
    const totalConsumerRefundAmount = orders.reduce((sum, o) => sum + refAmt(o), 0);
    const totalRefundedQty = orders.reduce((sum, o) => sum + (Number(o.refunded_quantity) || 0), 0);

    // 核销数据（核销金额 = 单价 × 实际核销份数，含部分核销的订单）
    const verifiedCount = orders.reduce((sum, o) => sum + (Number(o.verified_count) || 0), 0);
    const verifiedAmount = orders
      .filter(isVerifiedActive)
      .reduce((sum, o) => sum + verAmt(o), 0)
      .toFixed(2);

    // 奖品发放数量（从 orders 中统计 shared=true 的）
    const prizeOrders = orders.filter(o => (o as any).shared === true);
    const prizeCount = prizeOrders.length;

    // 业务日期统一按 UTC+8（中国时区）分界，与服务器部署时区无关
    const CN_OFFSET_MS = 8 * 60 * 60 * 1000;
    // 今日数据（UTC+8 口径）
    const todayStr = new Date(Date.now() + CN_OFFSET_MS).toISOString().split('T')[0];
    const toCnDateStr = (iso?: string | null) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      return new Date(d.getTime() + CN_OFFSET_MS).toISOString().split('T')[0];
    };
    const todayOrdersList = orders.filter(o => toCnDateStr(o.created_at) === todayStr);
    const todayOrders = todayOrdersList.length;
    const todaySales = todayOrdersList.reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
    const todayRevenue = todayOrdersList
      .reduce((sum, o) => sum + Number(o.price || 0) * effQty(o), 0)
      .toFixed(2);
    // 今日退款（消费者申请退款份数 × 单价）
    const todayRefundOrdersList = orders.filter(o => (Number(o.refunded_quantity) || 0) > 0 && toCnDateStr(o.created_at) === todayStr);
    const todayConsumerRefund = todayRefundOrdersList.reduce((sum, o) => sum + refAmt(o), 0);
    const todayRefundedQty = todayRefundOrdersList.reduce((sum, o) => sum + (Number(o.refunded_quantity) || 0), 0);
    // 今日核销：按「核销发生时间」统计（而非下单时间），昨天买今天核销的也计入今日
    const todayVerifiedOrders = orders.filter(
      o => (Number(o.verified_count) || 0) > 0 && toCnDateStr(o.verified_at || o.created_at) === todayStr,
    );
    const todayVerifiedCount = todayVerifiedOrders.reduce((sum, o) => sum + (Number(o.verified_count) || 0), 0);
    const todayVerifiedAmount = todayVerifiedOrders
      .filter(isVerifiedActive)
      .reduce((sum, o) => sum + verAmt(o), 0)
      .toFixed(2);

    // 经营概况时间范围（默认今日；单传 start_date 时结束日期默认为今天，兼容"近7天/近30天"只传起点的场景）
    const rangeStart = rangeQuery?.start_date || todayStr;
    const rangeEnd = rangeQuery?.end_date || (rangeQuery?.start_date ? todayStr : rangeStart);
    const inRange = (iso?: string | null) => {
      const ds = toCnDateStr(iso);
      return !!ds && ds >= rangeStart && ds <= rangeEnd;
    };
    // 范围销售数据（按下单时间）
    const rangeOrdersList = orders.filter(o => inRange(o.created_at));
    const rangeOrders = rangeOrdersList.length;
    const rangeSales = rangeOrdersList.reduce((sum, o) => sum + (Number(o.quantity) || 1), 0);
    const rangeRevenue = rangeOrdersList
      .reduce((sum, o) => sum + Number(o.price || 0) * effQty(o), 0)
      .toFixed(2);
    // 范围退款（消费者申请退款份数 × 单价）
    const rangeConsumerRefund = rangeOrdersList.reduce((sum, o) => sum + refAmt(o), 0);
    const rangeRefundedQty = rangeOrdersList.reduce((sum, o) => sum + (Number(o.refunded_quantity) || 0), 0);
    // 范围核销数据（按核销发生时间）
    const rangeVerifiedOrders = orders.filter(
      o => (Number(o.verified_count) || 0) > 0 && inRange(o.verified_at || o.created_at),
    );
    const rangeVerifiedCount = rangeVerifiedOrders.reduce((sum, o) => sum + (Number(o.verified_count) || 0), 0);
    const rangeVerifiedAmount = rangeVerifiedOrders
      .filter(isVerifiedActive)
      .reduce((sum, o) => sum + verAmt(o), 0)
      .toFixed(2);

    // 抽奖统计（查询窗口取今日起点与范围起点中较早者，同时支撑今日与范围口径；日期边界显式按 UTC+8）
    const todayStart = new Date(`${todayStr}T00:00:00+08:00`);
    const rangeStartDate = new Date(`${rangeStart}T00:00:00+08:00`);
    const rangeEndDate = new Date(`${rangeEnd}T23:59:59.999+08:00`);
    const windowStart = new Date(Math.min(todayStart.getTime(), rangeStartDate.getTime()));
    const { data: todayLotteryRows } = await supabase
      .from('lottery_records')
      .select('order_id, user_id, refund_amount, is_winner, refund_status, refunded_at, created_at, prizes(prize_type)')
      .gte('created_at', windowStart.toISOString())
      .lte('created_at', rangeEndDate.toISOString());
    const scopeLotteryRecords = (todayLotteryRows || []).filter((r: any) => {
      // 商家用户只统计自己门店订单产生的抽奖记录
      if (merchantOrderIds && !merchantOrderIds.has(r.order_id)) return false;
      return true;
    });
    const todayLotteryRecords = scopeLotteryRecords.filter((r: any) => toCnDateStr(r.created_at) === todayStr);
    const rangeLotteryRecords = scopeLotteryRecords.filter((r: any) => inRange(r.created_at));
    const todayLotteryUsers = new Set(todayLotteryRecords.map((r: any) => r.user_id)).size;
    const getPrizeType = (r: any) => (Array.isArray(r.prizes) ? r.prizes[0]?.prize_type : r.prizes?.prize_type);
    const isFreeMeal = (r: any) => getPrizeType(r) === 'free_meal';
    // 中奖返现记录（霸王餐免单返现 + 折扣券差额返现，均为即时退回消费者的钱）
    const isCashBack = (r: any) => ['free_meal', 'coupon'].includes(getPrizeType(r));
    const todayFreeMealRecords = todayLotteryRecords.filter((r: any) => r.is_winner && isFreeMeal(r));
    // 中奖人数按去重用户统计（同一用户多次中奖只算 1 人）
    const todayFreeMealWinners = new Set(todayFreeMealRecords.map((r: any) => r.user_id)).size;
    // 退款金额 = 消费者申请退款金额（真实打款，已扣返现） + 已到账中奖返现（霸王餐免单 + 折扣券差额）。
    // 返现仅统计 refunded_at 非空的记录（微信/mock 返现受理成功后回写）：未打款的 pending 与
    // 过期退款时作废未打款的记录不计入，避免「钱未退但统计先算」；refunded_at 非空的 voided 记录
    // 表示返现已真实到账后权益作废，仍应计入（与 payment.service 退款扣减返现的判定口径一致）
    const isCashBackSettled = (r: any) => !!r.refunded_at;
    const todayRefundAmount = (
      todayLotteryRecords.filter((r: any) => r.is_winner && isCashBack(r) && isCashBackSettled(r)).reduce((sum: number, r: any) => sum + Number(r.refund_amount || 0), 0) + todayConsumerRefund
    ).toFixed(2);
    // 范围抽奖统计（与今日口径相同的计算逻辑）
    const rangeLotteryUsers = new Set(rangeLotteryRecords.map((r: any) => r.user_id)).size;
    const rangeFreeMealRecords = rangeLotteryRecords.filter((r: any) => r.is_winner && isFreeMeal(r));
    const rangeFreeMealWinners = new Set(rangeFreeMealRecords.map((r: any) => r.user_id)).size;
    const rangeRefundAmount = (
      rangeLotteryRecords.filter((r: any) => r.is_winner && isCashBack(r) && isCashBackSettled(r)).reduce((sum: number, r: any) => sum + Number(r.refund_amount || 0), 0) + rangeConsumerRefund
    ).toFixed(2);
    // 累计中奖返现（无时间窗：商家按门店订单过滤，平台管理员统计全平台）。
    // 只统计已到账返现（refunded_at 非空，与今日/范围口径一致）：未打款的 pending 与
    // 过期退款作废未打款的不计；返现到账后才作废（voided 但 refunded_at 非空）的仍计入
    let totalCashBackRows: any[] = [];
    if (merchantOrderIds) {
      if (merchantOrderIds.size > 0) {
        const { data } = await supabase
          .from('lottery_records')
          .select('refund_amount')
          .in('order_id', Array.from(merchantOrderIds))
          .eq('is_winner', true)
          .gt('refund_amount', 0)
          .not('refunded_at', 'is', null);
        totalCashBackRows = data || [];
      }
    } else {
      const { data } = await supabase
        .from('lottery_records')
        .select('refund_amount')
        .eq('is_winner', true)
        .gt('refund_amount', 0)
        .not('refunded_at', 'is', null);
      totalCashBackRows = data || [];
    }
    // 累计退款金额 = 消费者退款（orders.refund_amount 真实打款，已扣中奖返现）+ 已到账中奖返现（霸王餐 + 折扣券）
    const totalRefundAmount = (
      totalConsumerRefundAmount + totalCashBackRows.reduce((sum: number, r: any) => sum + Number(r.refund_amount || 0), 0)
    ).toFixed(2);

    // 平台佣金（管理员后台顶部展示）：按结算记录佣金汇总，排除已撤销记录；
    // 今日按记录最近结算时间（updated_at，团购订单多为一次核销完，与逐次核销口径基本一致）
    let commissionQuery = supabase
      .from('settlement_records')
      .select('commission_amount, settled_at, created_at')
      .neq('status', 'revoked');
    if (statsMerchantId) {
      commissionQuery = commissionQuery.eq('merchant_id', statsMerchantId);
    }
    const { data: commissionRows, error: commissionError } = await commissionQuery;
    if (commissionError) {
      console.error('[getMerchantStats] 佣金统计查询失败:', commissionError.message);
    }
    const validCommissionRows = commissionRows || [];
    const todayStartStr = todayStart.toISOString();
    const todayCommissionAmount = validCommissionRows
      .filter((r: any) => {
        const settledAt = r.settled_at || r.created_at;
        return settledAt && settledAt >= todayStartStr;
      })
      .reduce((s: number, r: any) => s + (Number(r.commission_amount) || 0), 0)
      .toFixed(2);
    const totalCommissionAmount = validCommissionRows
      .reduce((s: number, r: any) => s + (Number(r.commission_amount) || 0), 0)
      .toFixed(2);

    return {
      totalSales,
      totalOrders,
      totalRevenue,
      totalRefundedQty,
      totalRefundAmount,
      todayCommissionAmount,
      totalCommissionAmount,
      verifiedAmount,
      verifiedCount,
      prizeCount,
      todaySales,
      todayOrders,
      todayRevenue,
      todayVerifiedAmount,
      todayVerifiedCount,
      todayLotteryUsers,
      todayRefundAmount,
      todayRefundedQty,
      todayFreeMealWinners,
      rangeSales,
      rangeOrders,
      rangeRevenue,
      rangeVerifiedCount,
      rangeVerifiedAmount,
      rangeLotteryUsers,
      rangeRefundAmount,
      rangeRefundedQty,
      rangeFreeMealWinners
    };
  }

  /** 获取用户订单统计 */
  async getStats(userId: string): Promise<UserStats> {
    const supabase = getSupabaseClient();
    const { data: orders, error } = await supabase
      .from('orders')
      .select('status, price, original_price, pay_amount')
      .eq('user_id', userId);
    if (error) throw error;

    const orderList = orders || [];
    let totalSpent = 0;
    let totalSaved = 0;
    let unpaid = 0;
    let pending = 0;
    let used = 0;
    let refunded = 0;

    for (const order of orderList) {
      switch (order.status) {
        case 'created': unpaid++; break;
        case 'pending':
        case 'paid': pending++; break;
        case 'used': used++; break;
        case 'refunded': refunded++; break;
      }

      // 仅统计已支付订单（paid/used/refunded），未支付订单不计入消费额
      if (['pending', 'paid', 'used', 'refunded'].includes(order.status)) {
        const paidAmount = parseFloat(order.pay_amount || '0') || parseFloat(order.price) || 0;
        const originalPrice = parseFloat(order.original_price || '0') || 0;
        totalSpent += paidAmount;
        totalSaved += Math.max(0, originalPrice - paidAmount);
      }
    }

    return {
      total_orders: orderList.length,
      unpaid_orders: unpaid,
      pending_orders: pending,
      used_orders: used,
      refunded_orders: refunded,
      total_spent: totalSpent.toFixed(2),
      total_saved: totalSaved.toFixed(2)
    };
  }

  /**
   * 获取综合统计数据（支持时间筛选）
   */
  async getOverviewStats(query: { start_date?: string; end_date?: string; user_id?: string }): Promise<{
    total_users: number;
    consumers: number;
    merchants: number;
    packages_count: number;
    prizes_count: number;
    merchants_count: number;
  }> {
    const { start_date, end_date, user_id } = query;

    // 平台统计数据仅系统管理员可见
    if (!user_id) throw new ForbiddenException('请先登录');
    const { data: requester } = await getSupabaseClient()
      .from('users')
      .select('role')
      .eq('user_id', user_id)
      .single();
    if (!requester || requester.role !== 'admin') {
      throw new ForbiddenException('仅系统管理员可查看平台统计数据');
    }

    // 业务日期统一按 UTC+8（中国时区）分界
    const rangeStartIso = start_date ? `${start_date}T00:00:00+08:00` : '1970-01-01T00:00:00+08:00';
    const rangeEndIso = end_date ? `${end_date}T23:59:59.999+08:00` : '2099-12-31T23:59:59+08:00';

    // 统计用户
    let usersQuery = getSupabaseClient().from('users').select('id, role');
    if (start_date || end_date) {
      usersQuery = usersQuery.gte('created_at', rangeStartIso).lte('created_at', rangeEndIso);
    }
    const { data: users } = await usersQuery;
    const userList = users || [];
    const total_users = userList.length;
    const consumers = userList.filter((u: any) => u.role === 'consumer').length;
    const merchants = userList.filter((u: any) => u.role === 'merchant').length;

    // 统计套餐
    let packagesQuery = getSupabaseClient().from('packages').select('id');
    if (start_date || end_date) {
      packagesQuery = packagesQuery.gte('created_at', rangeStartIso).lte('created_at', rangeEndIso);
    }
    const { data: packages } = await packagesQuery;
    const packages_count = (packages || []).length;

    // 统计奖品
    let prizesQuery = getSupabaseClient().from('prizes').select('id');
    if (start_date || end_date) {
      prizesQuery = prizesQuery.gte('created_at', rangeStartIso).lte('created_at', rangeEndIso);
    }
    const { data: prizes } = await prizesQuery;
    const prizes_count = (prizes || []).length;

    // 统计门店
    let merchantsQuery = getSupabaseClient().from('merchants').select('id');
    if (start_date || end_date) {
      merchantsQuery = merchantsQuery.gte('created_at', rangeStartIso).lte('created_at', rangeEndIso);
    }
    const { data: merchantsList } = await merchantsQuery;
    const merchants_count = (merchantsList || []).length;

    return {
      total_users,
      consumers,
      merchants,
      packages_count,
      prizes_count,
      merchants_count,
    };
  }
}
