import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { FcMobileController } from './fc-mobile.controller.js';
import { FcMobileService } from './fc-mobile.service.js';
import { FcMobileSyncService } from './fc-mobile-sync.service.js';

@Module({
  imports: [AuthModule, NotificationsModule],
  controllers: [FcMobileController],
  providers: [FcMobileService, FcMobileSyncService],
  exports: [FcMobileService],
})
export class FcMobileModule {}
