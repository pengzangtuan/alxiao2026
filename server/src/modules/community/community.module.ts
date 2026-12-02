import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { CommunityController } from './community.controller';
import { CommunityService } from './community.service';
import { CommunityModerationService } from './community-moderation.service';

@Module({
  imports: [NotificationModule],
  controllers: [CommunityController],
  providers: [CommunityService, CommunityModerationService],
  exports: [CommunityService],
})
export class CommunityModule {}
