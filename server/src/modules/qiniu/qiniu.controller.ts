import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { QiniuService } from './qiniu.service';
import { UploadService } from '../upload/upload.service';

@Controller('qiniu')
export class QiniuController {
  constructor(
    private readonly qiniuService: QiniuService,
    private readonly uploadService: UploadService,
  ) {}

  /** 配置自检：填完 .env 后先调这个接口确认凭证齐了 */
  @Get('status')
  @HttpCode(200)
  status() {
    const info = this.qiniuService.getConfigStatus();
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

  /**
   * 获取上传凭证（客户端直传模式）
   * 小程序端可用 wx.uploadFile 直传七牛上传域名，body 字段：key / token / file
   * 带上 filename 时会一并返回预生成的 key 与最终访问 URL
   */
  @Get('uptoken')
  @HttpCode(200)
  uptoken(@Query('filename') filename?: string) {
    const key = filename ? this.qiniuService.buildKey(filename) : undefined;
    const uptoken = this.qiniuService.generateUploadToken(key);
    return {
      code: 200,
      msg: 'success',
      data: {
        uptoken,
        key: key || null,
        uploadHost: this.qiniuService.getUploadHost(),
        url: key ? this.qiniuService.buildUrl(key) : null,
      },
    };
  }

  /**
   * 图片上传（服务端中转模式，推荐）
   * 前端用 Network.uploadFile({ url: '/api/qiniu/upload', name: 'file' })
   * 返回 { code, msg, data: { key, url, storage } }
   *
   * 容错策略：七牛未配置（如生产环境未注入 QINIU_* 环境变量）或七牛上传失败时，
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

    if (this.qiniuService.isConfigured()) {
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
      console.warn(
        `[Qiniu] 七牛配置缺失(${this.qiniuService.getMissingKeys().join(',')})，改用平台对象存储`,
      );
    }

    const { key, url } = await this.uploadService.uploadFile({
      ...file,
      buffer,
    } as Express.Multer.File);
    return { code: 200, msg: 'success', data: { key, url, storage: 'tos' } };
  }
}
