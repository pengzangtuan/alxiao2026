import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { QiniuService } from './qiniu.service';
import { UploadService } from '../upload/upload.service';
import type { SaveQiniuConfigInput } from './qiniu-config';

@Controller('qiniu')
export class QiniuController {
  constructor(
    private readonly qiniuService: QiniuService,
    private readonly uploadService: UploadService,
  ) {}

  /** 配置自检：确认七牛凭证是否齐全（环境变量或后台保存的数据库配置） */
  @Get('status')
  @HttpCode(200)
  async status() {
    const info = await this.qiniuService.getConfigStatus();
    return {
      code: 200,
      msg: info.configured ? '七牛配置完整' : '七牛配置不完整',
      data: {
        ...info,
        // 七牛不可用时上传接口会自动回退平台对象存储，功能不会中断
        fallbackStorage: info.configured ? null : 'tos',
      },
    };
  }

  /** 管理后台：查看存储配置（密钥打码） */
  @Get('config')
  @HttpCode(200)
  async getConfig(@Query('admin_user_id') adminUserId?: string) {
    const data = await this.qiniuService.getConfigForAdmin(adminUserId || '');
    return { code: 200, msg: 'success', data };
  }

  /** 管理后台：保存存储配置（入库后立即生效，生产无需重新部署注入环境变量） */
  @Post('config')
  @HttpCode(200)
  async saveConfig(@Body() body: SaveQiniuConfigInput) {
    const data = await this.qiniuService.saveConfig(body || {});
    return {
      code: 200,
      msg: data.configured ? '存储配置已保存，图片将上传到七牛云' : `已保存，但仍缺少: ${data.missing.join('、')}`,
      data,
    };
  }

  /**
   * 获取上传凭证（客户端直传模式）
   * 小程序端可用 wx.uploadFile 直传七牛上传域名，body 字段：key / token / file
   * 带上 filename 时会一并返回预生成的 key 与最终访问 URL
   */
  @Get('uptoken')
  @HttpCode(200)
  async uptoken(@Query('filename') filename?: string) {
    const key = filename ? this.qiniuService.buildKey(filename) : undefined;
    const uptoken = await this.qiniuService.generateUploadToken(key);
    return {
      code: 200,
      msg: 'success',
      data: {
        uptoken,
        key: key || null,
        uploadHost: await this.qiniuService.getUploadHost(),
        url: key ? await this.qiniuService.buildUrl(key) : null,
      },
    };
  }

  /**
   * 图片代理（客户端兜底通道）
   * CDN 自定义域名在部分网络环境解析不稳定时，前端可改走本接口中转读取图片，
   * 服务端与七牛机房连通性远好于客户端直连。
   * 用法：GET /api/qiniu/proxy/:key，key 为存储对象路径（qiniu/202611/xxx.jpg）
   */
  @Get('proxy/*')
  @HttpCode(200)
  async proxyImage(@Req() req: any, @Res() res: any) {
    // Nest 通配符路由下动态参数名不稳定，直接从原始 url 解析出对象 key
    const raw = decodeURIComponent(req.url || '');
    const prefix = '/api/qiniu/proxy/';
    const key = raw.startsWith(prefix) ? raw.slice(prefix.length).split('?')[0] : '';
    const result = await this.qiniuService.proxyImage(key);
    res.set('Content-Type', result.contentType);
    res.set('Cache-Control', result.cacheControl);
    res.send(result.buffer);
  }

  /**
   * 图片上传（服务端中转模式，推荐）
   * 前端用 Network.uploadFile({ url: '/api/qiniu/upload', name: 'file' })
   * 返回 { code, msg, data: { key, url, storage } }
   *
   * 容错策略：七牛未配置（环境变量与后台配置都缺）或七牛上传失败时，
   * 自动回退到平台对象存储，保证正式版也能正常传图。
   */
  @Post('upload')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file'))
  async upload(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('未收到文件（表单字段名需为 file）');
    }
    console.log(
      `[Qiniu] 收到上传: originalname=${file.originalname} mimetype=${file.mimetype} size=${file.size}`,
    );

    // 兼容 memoryStorage(buffer) 与 diskStorage(path) 两种形态
    const buffer = await this.qiniuService.readUploadFile(file);

    if (await this.qiniuService.isConfigured()) {
      try {
        const { key, url } = await this.qiniuService.uploadBuffer(
          buffer,
          file.originalname,
          file.mimetype,
        );
        return { code: 200, msg: 'success', data: { key, url, storage: 'qiniu' } };
      } catch (e) {
        console.error(
          `[Qiniu] 七牛上传失败，回退平台对象存储: ${(e as Error)?.message || e}`,
        );
      }
    } else {
      const missing = await this.qiniuService.getMissingKeys();
      console.warn(`[Qiniu] 七牛配置缺失(${missing.join(',')})，改用平台对象存储`);
    }

    const { key, url } = await this.uploadService.uploadFile({
      ...file,
      buffer,
    } as Express.Multer.File);
    return { code: 200, msg: 'success', data: { key, url, storage: 'tos' } };
  }
}
