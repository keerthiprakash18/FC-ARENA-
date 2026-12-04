import {
  Module,
} from '@nestjs/common';
import { FantasyModule } from '../fantasy/fantasy.module.js';

import {
  AuthModule,
} from '../auth/auth.module.js';

import {
  MatchesModule,
} from '../matches/matches.module.js';

import {
  DisputesController,
} from './disputes.controller.js';

import {
  DisputesService,
} from './disputes.service.js';

@Module({
  imports: [
    AuthModule,
    MatchesModule,
    FantasyModule,
  ],

  controllers: [
    DisputesController,
  ],

  providers: [
    DisputesService,
  ],
})
export class DisputesModule {}
