import { getSupabaseClient } from '@/storage/database/supabase-client';

/**
 * 七牛云对象存储配置统一读取（服务端中转上传 / 客户端直传凭证均走这里）：
 * 优先级：环境变量 QINIU_* > 数据库 qiniu_config 表（逐项兜底）
 *
 * 为什么要有数据库兜底：生产部署没有注入 QINIU_* 环境变量时，上传接口会因
 * 配置缺失全部退回平台对象存储（历史上表现为正式版传图异常）。管理员在后台
 * 保存一次七牛密钥，写入 qiniu_config 表后即可全站生效，无需重新部署。
 *
 * 注意：密钥只存服务端，前端接口一律不返回明文（仅返回是否已配置 + 域名/空间名）。
 */

export interface QiniuConfig {
  accessKey: string;
  secretKey: string;
  bucket: string;
  domain: string;
  region: string;
  /** 配置来源：env（环境变量）/ db（数据库）/ mixed（两者拼合）/ none（均缺） */
  source: 'env' | 'db' | 'mixed' | 'none';
  /** 缺失的配置项名称，为空表示配置完整 */
  missing: string[];
}

const CACHE_TTL_MS = 60 * 1000;

let cache: { value: QiniuConfig; at: number } | null = null;

/** 域名规范化：自动补 https:// 前缀并去掉末尾斜杠（小程序端必须 https 才能加载图片） */
export function normalizeQiniuDomain(raw: string): string {
  const value = (raw || '').trim();
  if (!value) return '';
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  return withScheme.replace(/\/+$/, '');
}

function pick(...values: (string | undefined | null)[]): string {
  for (const value of values) {
    const text = (value ?? '').toString().trim();
    if (text) return text;
  }
  return '';
}

/** 读取数据库配置行（表不存在或异常时按空处理，不阻塞上传） */
async function readDbRow(): Promise<Record<string, string>> {
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('qiniu_config')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) {
      console.warn('[qiniu-config] 读取 qiniu_config 表失败:', error.message);
      return {};
    }
    return ((data as Record<string, string>) || {}) as Record<string, string>;
  } catch (e) {
    console.warn('[qiniu-config] 读取 qiniu_config 异常:', (e as Error)?.message);
    return {};
  }
}

/** 读取七牛配置（env 优先、DB 兜底，60s 缓存；保存配置后立即失效） */
export async function getQiniuConfig(): Promise<QiniuConfig> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.value;

  const row = await readDbRow();

  const envAccessKey = (process.env.QINIU_ACCESS_KEY || '').trim();
  const envSecretKey = (process.env.QINIU_SECRET_KEY || '').trim();
  const envBucket = (process.env.QINIU_BUCKET || '').trim();
  const envDomain = (process.env.QINIU_DOMAIN || '').trim();
  const envRegion = (process.env.QINIU_REGION || '').trim();

  const accessKey = pick(envAccessKey, row.access_key);
  const secretKey = pick(envSecretKey, row.secret_key);
  const bucket = pick(envBucket, row.bucket);
  const domain = normalizeQiniuDomain(pick(envDomain, row.domain));
  const region = pick(envRegion, row.region) || 'z0';

  const missing = [
    !accessKey && 'QINIU_ACCESS_KEY',
    !secretKey && 'QINIU_SECRET_KEY',
    !bucket && 'QINIU_BUCKET',
    !domain && 'QINIU_DOMAIN',
  ].filter(Boolean) as string[];

  // 来源判定：按「实际被采用的值」是否来自环境变量 / 数据库分别判断
  const envUsed = [envAccessKey, envSecretKey, envBucket, envDomain, envRegion].some(Boolean);
  const dbRowUsed = [
    !envAccessKey && row.access_key,
    !envSecretKey && row.secret_key,
    !envBucket && row.bucket,
    !envDomain && row.domain,
  ].some((value) => Boolean((value || '').toString().trim()));
  const source: QiniuConfig['source'] = missing.length > 0
    ? 'none'
    : envUsed && dbRowUsed
      ? 'mixed'
      : envUsed
        ? 'env'
        : dbRowUsed
          ? 'db'
          : 'none';

  const value: QiniuConfig = { accessKey, secretKey, bucket, domain, region, source, missing };
  cache = { value, at: now };
  return value;
}

/** 清除配置缓存（保存/更新后调用，立即生效） */
export function clearQiniuConfigCache(): void {
  cache = null;
}

export interface SaveQiniuConfigInput {
  access_key?: string;
  secret_key?: string;
  bucket?: string;
  domain?: string;
  region?: string;
  admin_user_id?: string;
}

/**
 * 保存七牛配置到数据库（管理后台用）：
 * - 密钥留空视为「保留数据库已有值」，避免每次保存都要重填
 * - 域名会自动规范化（补 https、去尾部斜杠）
 */
export async function saveQiniuConfig(input: SaveQiniuConfigInput): Promise<QiniuConfig> {
  const supabase = getSupabaseClient();
  const { data: existing } = await supabase
    .from('qiniu_config')
    .select('*')
    .eq('id', 1)
    .maybeSingle();

  const row = (existing as Record<string, string>) || {};
  const accessKey = pick(input.access_key, row.access_key);
  const secretKey = pick(input.secret_key, row.secret_key);
  const bucket = pick(input.bucket, row.bucket);
  const domain = normalizeQiniuDomain(pick(input.domain, row.domain));
  const region = pick(input.region, row.region) || 'z0';

  const { error } = await supabase.from('qiniu_config').upsert(
    {
      id: 1,
      access_key: accessKey,
      secret_key: secretKey,
      bucket,
      domain,
      region,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' },
  );
  if (error) {
    throw new Error(`保存七牛配置失败: ${error.message}`);
  }

  clearQiniuConfigCache();
  console.log(`[qiniu-config] 配置已保存: bucket=${bucket} domain=${domain} region=${region}`);
  return getQiniuConfig();
}

/** 管理后台展示用：密钥打码，只回传是否已填写 */
export async function getQiniuConfigForAdmin() {
  const config = await getQiniuConfig();
  const mask = (value: string) => {
    if (!value) return '';
    if (value.length <= 8) return `${value.slice(0, 2)}****`;
    return `${value.slice(0, 6)}****${value.slice(-4)}`;
  };
  return {
    configured: config.missing.length === 0,
    source: config.source,
    missing: config.missing,
    bucket: config.bucket,
    domain: config.domain,
    region: config.region,
    access_key_masked: mask(config.accessKey),
    secret_key_masked: config.secretKey ? '********' : '',
    has_access_key: Boolean(config.accessKey),
    has_secret_key: Boolean(config.secretKey),
  };
}
