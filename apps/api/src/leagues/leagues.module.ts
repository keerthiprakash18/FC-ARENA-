import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { MessagesModule } from '../messages/messages.module.js';
import { LeagueLogoService } from './league-logo.service.js';
import { LeagueManagementService } from './league-management.service.js';
import { LeaguesController } from './leagues.controller.js';
import { LeaguesService } from './leagues.service.js';
import { LeagueFixtureFeedController } from './league-fixture-feed.controller.js';
import { LeagueFixtureFeedService } from './league-fixture-feed.service.js';
import { LeagueChatController } from './league-chat.controller.js';
import { LeagueChatService } from './league-chat.service.js';

@Module({
  imports: [
    AuthModule,
    NotificationsModule,
    MessagesModule,
  ],
  controllers: [
    LeaguesController,
    LeagueFixtureFeedController,
    LeagueChatController,
  ],
  providers: [
    LeaguesService,
    LeagueManagementService,
    LeagueLogoService,
    LeagueFixtureFeedService,
    LeagueChatService,
  ],
  exports: [
    LeaguesService,
    LeagueManagementService,
  ],
})
export class LeaguesModule {}
