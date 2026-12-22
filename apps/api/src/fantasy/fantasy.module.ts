import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { FantasyController } from './fantasy.controller.js';
import { FantasyNotificationsService } from './fantasy-notifications.service.js';
import { FantasyService } from './fantasy.service.js';

@Module({
  imports: [AuthModule],
  controllers: [FantasyController],
  providers: [FantasyService, FantasyNotificationsService],
  exports: [FantasyService],
})
export class FantasyModule {}
