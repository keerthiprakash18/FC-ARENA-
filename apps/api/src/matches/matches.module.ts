import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { MatchChatService } from './match-chat.service.js';
import { MatchRealtimeService } from './match-realtime.service.js';
import { MatchesController } from './matches.controller.js';
import { MatchesService } from './matches.service.js';

@Module({
  imports: [
    AuthModule,
    NotificationsModule,
  ],

  controllers: [
    MatchesController,
  ],

  providers: [
    MatchesService,
    MatchRealtimeService,
    MatchChatService,
  ],

  exports: [
    MatchesService,
    MatchRealtimeService,
    MatchChatService,
  ],
})
export class MatchesModule {}
