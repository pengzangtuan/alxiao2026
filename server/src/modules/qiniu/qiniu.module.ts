import { Module } from '@nestjs/common';
import { QiniuController } from './qiniu.controller';
import { QiniuService } from './qiniu.service';
import { UploadModule } from '../upload/upload.module';

/**
 * 七牛云对象存储模块
 * - POST /api/qiniu/upload  服务端中转上传（推荐，小程序/H5 通用；七牛不可用时自动回退平台对象存储）
 * - GET  /api/qiniu/uptoken 客户端直传凭证（备选，需在小程序后台加七牛上传域名白名单）
 * - GET  /api/qiniu/status  配置自检（检查 .env 凭证是否齐全）
 */
@Module({
  imports: [UploadModule],
  controllers: [QiniuController],
  providers: [QiniuService],
  exports: [QiniuService],
})
export class QiniuModule {}
