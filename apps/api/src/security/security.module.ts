import {
  Global,
  Module,
} from '@nestjs/common';

import {
  AuthModule,
} from '../auth/auth.module.js';

import {
  AuditService,
} from './audit.service.js';

import { AdminManagementController } from './admin-management.controller.js';
import { AdminManagementService } from './admin-management.service.js';

import {
  AuthorizationService,
} from './authorization.service.js';

import {
  RoleManagementService,
} from './role-management.service.js';

import {
  SafetyController,
} from './safety.controller.js';

import {
  SafetyService,
} from './safety.service.js';

import { RedisCacheService } from './redis-cache.service.js';

import {
  SecurityController,
} from './security.controller.js';

@Global()
@Module({
  imports: [
    AuthModule,
  ],

  controllers: [
    SecurityController,
    SafetyController,
    AdminManagementController,
  ],

  providers: [
    AuthorizationService,
    AuditService,
    RoleManagementService,
    SafetyService,
    AdminManagementService,
    RedisCacheService,
  ],

  exports: [
    AuthorizationService,
    AuditService,
    RoleManagementService,
    SafetyService,
    AdminManagementService,
    RedisCacheService,
  ],
})
export class SecurityModule {}
