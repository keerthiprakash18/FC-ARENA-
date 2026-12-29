import { PushController } from './push.controller.js';
import { AnnouncementAudienceService } from './announcement-audience.service.js';
import { PushService } from './push.service.js';
import { FixtureDayRemindersService } from './fixture-day-reminders.service.js';
import { RegistrationNotificationsService } from './registration-notifications.service.js';
import {
  Module,
} from '@nestjs/common';

import {
  AuthModule,
} from '../auth/auth.module.js';
import { SecurityModule } from '../security/security.module.js';

import {
  NotificationsController,
} from './notifications.controller.js';

import {
  NotificationsService,
} from './notifications.service.js';

@Module({
  imports: [
    AuthModule,
    SecurityModule,
  ],

  controllers: [
    NotificationsController,
    PushController,
  ],

  providers: [
    AnnouncementAudienceService,
    NotificationsService,
    PushService,
    FixtureDayRemindersService,
    RegistrationNotificationsService,
  ],

  exports: [
    AnnouncementAudienceService,
    NotificationsService,
    RegistrationNotificationsService,
  ],
})
export class NotificationsModule {}
