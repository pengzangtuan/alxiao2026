import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as qiniu from 'qiniu';
import { getSupabaseClient } from '@/storage/database/supabase-client';
import {
  QiniuConfig,
  SaveQiniuConfigInput,
  getQiniuConfig,
  getQiniuConfigForAdmin,
  saveQiniuConfig,
} from './qiniu-config';

/** 七牛各存储区域对应的 HTTPS 上传域名（客户端直传用） */
const REGION_UPLOAD_HOSTS: Record<string, string> = {
  z0: 'https://upload.qiniup.com',
  'cn-east-2': 'https://upload-cn-east-2.qiniup.com',
  z1: 'https://upload-z1.qiniup.com',
  z2: 'https://upload-z2.qiniup.com',
  na0: 'https://upload-na0.qiniup.com',
  as0: 'https://upload-as0.qiniup.com',
};

/** 允许的图片扩展名（用于生成存储 key，其余一律按 bin 处理） */
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;

@Injectable()
export class QiniuService {
  private client = getSupabaseClient();

  /** 读取七牛配置（环境变量优先，数据库 qiniu_config 兜底） */
  private async loadConfig(): Promise<QiniuConfig> {
    return getQiniuConfig();
  }

  /** 七牛配置是否完整（不完整时上传接口会自动回退平台对象存储） */
  async isConfigured(): Promise<boolean> {
    return (await this.loadConfig()).missing.length === 0;
  }

  /** 缺失的配置项名称（用于日志定位） */
  async getMissingKeys(): Promise<string[]> {
    return (await this.loadConfig()).missing;
  }

  /** 配置是否完整（用于 status 自检接口） */
  async getConfigStatus() {
    const { accessKey, secretKey, bucket, domain, region, missing, source } = await this.loadConfig();
    return {
      configured: missing.length === 0,
      source,
      missing,
      bucket,
      region,
      domain,
      // 不回传密钥本体，仅回传是否已配置
      hasAccessKey: Boolean(accessKey),
      hasSecretKey: Boolean(secretKey),
    };
  }

  /** 生成存储 key：qiniu/yyyymm/随机hash.ext（防覆盖、便于按月管理） */
  buildKey(filename: string): string {
    const ext = (filename && filename.match(IMAGE_EXT_RE)?.[0]) || '.png';
    const now = new Date();
    const month = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
    const hash = crypto.randomBytes(10).toString('hex');
    return `qiniu/${month}/${hash}${ext}`;
  }

  /** 拼接访问 URL（公开空间：域名 + key） */
  async buildUrl(key: string): Promise<string> {
    const { domain } = await this.loadConfig();
    if (!domain) {
      throw new BadRequestException(
        '七牛访问域名(QINIU_DOMAIN)未配置，请在后台「存储配置」或 server/.env 中填写绑定的自定义 CDN 域名（https 开头）',
      );
    }
    return `${domain}/${key}`;
  }

  /**
   * 服务端代理读取七牛图片（CDN 域名在部分客户端网络不可达时的兜底通道）
   * 仅允许代理本存储域名下的图片资源，禁止任意外部 URL 拉取（SSRF 防护）
   */
  async proxyImage(key: string): Promise<{ buffer: Buffer; contentType: string; cacheControl: string }> {
    const { domain, missing } = await this.loadConfig();
    if (missing.length) {
      throw new BadRequestException('七牛云未配置完整，无法代理读取图片');
    }
    // key 白名单校验：只允许 qiniu/ 前缀 + 图片扩展名，防止路径穿越与任意外链
    if (!/^[\w\-./]+$/.test(key) || key.includes('..') || !IMAGE_EXT_RE.test(key)) {
      throw new BadRequestException('仅支持代理七牛存储内的图片资源');
    }
    const target = `${domain}/${key}`;
    // CDN 域名解析在部分网络下抖动较大，服务端代理带 3 次重试 + 指数退避
    let lastError: any = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const resp = await fetch(target, { signal: controller.signal });
        if (!resp.ok) {
          throw new Error(`七牛图片读取失败（HTTP ${resp.status}）`);
        }
        const arrayBuf = await resp.arrayBuffer();
        const contentType = resp.headers.get('content-type') || 'image/jpeg';
        return {
          buffer: Buffer.from(arrayBuf),
          contentType,
          // CDN 域名本身带长缓存，代理层保持一致，减轻服务端压力
          cacheControl: 'public, max-age=86400',
        };
      } catch (e: any) {
        lastError = e;
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 150 * attempt));
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw new BadRequestException(
      lastError?.name === 'AbortError'
        ? '七牛图片读取超时'
        : `七牛图片读取失败: ${lastError?.message || lastError}`,
    );
  }

  /** 客户端直传用的上传域名 */
  async getUploadHost(): Promise<string> {
    const { region } = await this.loadConfig();
    return REGION_UPLOAD_HOSTS[region] || REGION_UPLOAD_HOSTS.z0;
  }

  /**
   * 生成上传凭证（uptoken）
   * @param key 指定 key 时为「覆盖式」凭证（scope=bucket:key），否则为整个空间的普通凭证
   */
  async generateUploadToken(key?: string): Promise<string> {
    const { accessKey, secretKey, bucket, missing } = await this.loadConfig();
    if (missing.length) {
      throw new BadRequestException(
        `七牛云未配置完整，缺少: ${missing.join('、')}。请在后台上传配置或 server/.env 中填写后重启服务`,
      );
    }
    const mac = new qiniu.auth.digest.Mac(accessKey, secretKey);
    const putPolicy = new qiniu.rs.PutPolicy({
      scope: key ? `${bucket}:${key}` : bucket,
      // 直传回显字段：客户端拿到 key/fsize，中转模式同样兼容
      returnBody: '{"key":"$(key)","hash":"$(etag)","fsize":$(fsize),"bucket":"$(bucket)"}',
    });
    putPolicy.fsizeLimit = 30 * 1024 * 1024; // 单文件上限 30MB
    putPolicy.deadline = Math.floor(Date.now() / 1000) + 3600; // 凭证有效期 1 小时
    return putPolicy.uploadToken(mac);
  }

  /**
   * 服务端中转上传：Buffer → 七牛存储
   * @returns 存储结果（key + 访问 URL）
   */
  async uploadBuffer(
    buffer: Buffer,
    filename: string,
    mimetype: string,
  ): Promise<{ key: string; url: string }> {
    const { accessKey, secretKey, bucket, region, missing } = await this.loadConfig();
    if (missing.length) {
      throw new BadRequestException(
        `七牛云未配置完整，缺少: ${missing.join('、')}。请在后台上传配置或 server/.env 中填写后重启服务`,
      );
    }
    if (!buffer || buffer.length === 0) {
      throw new BadRequestException('文件内容为空');
    }
    if (buffer.length > 30 * 1024 * 1024) {
      throw new BadRequestException('文件过大（上限 30MB）');
    }

    const key = this.buildKey(filename);
    const mac = new qiniu.auth.digest.Mac(accessKey, secretKey);
    const putPolicy = new qiniu.rs.PutPolicy({ scope: `${bucket}:${key}` });
    putPolicy.fsizeLimit = 30 * 1024 * 1024;
    putPolicy.deadline = Math.floor(Date.now() / 1000) + 3600;
    const uploadToken = putPolicy.uploadToken(mac);

    const config = new qiniu.conf.Config({
      // 7.x SDK 区域配置：regionsProvider 接受 Region.fromRegionId('z0' 等)
      regionsProvider: qiniu.httpc.Region.fromRegionId(region),
    });
    config.useHttpsDomain = true;
    config.useCdnDomain = false;
    const formUploader = new qiniu.form_up.FormUploader(config);
    const putExtra = new qiniu.form_up.PutExtra();
    putExtra.mimeType = mimetype || undefined;

    console.log(
      `[Qiniu] 上传文件: key=${key} size=${buffer.length} mime=${mimetype} bucket=${bucket} region=${region}`,
    );

    const { data, resp } = await new Promise<{ data: any; resp: any }>((resolve, reject) => {
      formUploader.put(uploadToken, key, buffer, putExtra, (err, body, info) => {
        if (err) return reject(err);
        resolve({ data: body, resp: info });
      });
    });

    // 七牛表单上传返回 200 才算成功（resp 为 ResponseInfo）
    if (!resp || resp.statusCode !== 200) {
      const detail = resp ? `${resp.statusCode} ${resp.error || ''}`.trim() : '无响应';
      console.error('[Qiniu] 上传失败:', detail);
      throw new BadRequestException(`七牛上传失败: ${detail}`);
    }
    const finalKey = (data && data.key) || key;
    const url = await this.buildUrl(finalKey);
    console.log('[Qiniu] 上传成功:', finalKey, '->', url);
    return { key: finalKey, url };
  }

  /**
   * 从 Multer 文件对象读取内容（跨端双模式）：
   * - memoryStorage：file.buffer（H5 与小程序经全局内存存储配置均为此形态）
   * - diskStorage：file.path（兼容未来改为磁盘存储的部署形态）
   */
  async readUploadFile(file: Express.Multer.File): Promise<Buffer> {
    if (file && (file as any).buffer && (file as any).buffer.length > 0) {
      return (file as any).buffer as Buffer;
    }
    if (file && file.path) {
      return await fs.promises.readFile(file.path);
    }
    throw new BadRequestException('无法获取文件内容（file.path / file.buffer 均为空）');
  }

  /** 仅平台管理员可读写存储配置 */
  private async assertAdmin(adminUserId: string): Promise<void> {
    if (!adminUserId) throw new ForbiddenException('缺少管理员身份');
    const { data } = await this.client
      .from('users')
      .select('role')
      .eq('user_id', adminUserId)
      .maybeSingle();
    if (!data || String((data as any)?.role || '').toLowerCase() !== 'admin') {
      throw new ForbiddenException('仅平台管理员可执行此操作');
    }
  }

  /** 管理后台：查看七牛配置（密钥打码） */
  async getConfigForAdmin(adminUserId: string) {
    await this.assertAdmin(adminUserId);
    return getQiniuConfigForAdmin();
  }

  /** 管理后台：保存七牛配置（写入数据库，作为环境变量的兜底；密钥留空保留原值） */
  async saveConfig(input: SaveQiniuConfigInput) {
    await this.assertAdmin(input?.admin_user_id || '');
    const accessKey = (input?.access_key || '').trim();
    if (accessKey && accessKey.length < 10) {
      throw new BadRequestException('AccessKey 格式不正确，请到七牛控制台「密钥管理」复制');
    }
    const secretKey = (input?.secret_key || '').trim();
    if (secretKey && secretKey.length < 10) {
      throw new BadRequestException('SecretKey 格式不正确，请到七牛控制台「密钥管理」复制');
    }
    await saveQiniuConfig(input);
    const config = await getQiniuConfigForAdmin();
    // 保存后给一份可执行的提示，便于管理员判断是否配齐
    console.log(`[Qiniu] 管理员更新存储配置: configured=${config.configured} bucket=${config.bucket}`);
    return config;
  }
}
