import { Module } from '@nestjs/common';
import { FcMobileController } from './fc-mobile.controller.js';
import { FcMobileService } from './fc-mobile.service.js';
import { FcMobileSyncService } from './fc-mobile-sync.service.js';

@Module({
  controllers: [FcMobileController],
  providers: [FcMobileService, FcMobileSyncService],
  exports: [FcMobileService],
})
export class FcMobileModule {}
