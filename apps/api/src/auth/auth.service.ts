import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  unlink,
} from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { fetchWithTimeout } from '../security/external-request.js';
import { Prisma } from '../generated/prisma/client.js';
import type {
  AccessTokenPayload,
  RefreshTokenPayload,
} from './auth.types.js';
import { OtpMailService } from './mail.service.js';
import { linkAndRewardReferralInTx } from '../experience/referrals.service.js';
import { normalizeLoginIdentifier } from './login-identifier.js';
import { getBirthdayMatch, parseDateOfBirth } from './date-of-birth.service.js';
import { normalizeWhatsAppNumber, phoneAliases } from './whatsapp-number.js';
import type { CompleteProfileDto } from './dto/complete-profile.dto.js';
import type { VerifiedSocialIdentity } from './social.types.js';
import type { AccountDeletionRequestDto } from './dto/account-deletion-request.dto.js';
import type { DeleteAccountDto } from './dto/delete-account.dto.js';
import type { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RegisterDto } from './dto/register.dto.js';
import type { ResendVerificationDto } from './dto/resend-verification.dto.js';
import type { ResetPasswordDto } from './dto/reset-password.dto.js';
import type { VerifyEmailDto } from './dto/verify-email.dto.js';
import type { ThemePreferenceValue } from './dto/update-theme-preference.dto.js';
import type { DashboardSection, UpdateDashboardPreferencesDto } from './dto/update-dashboard-preferences.dto.js';

const ACCESS_TOKEN_SECONDS = 15 * 60;
const REFRESH_TOKEN_SECONDS = 7 * 24 * 60 * 60;
const OTP_EXPIRY_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_HOURLY_LIMIT = 5;

function redactJsonIdentifiers(
  value: Prisma.JsonValue,
  exactValueMap: ReadonlyMap<string, string>,
  exactKeyMap: ReadonlyMap<string, string>,
): { value: Prisma.JsonValue; changed: boolean } {
  if (typeof value === 'string') {
    const replacement = exactValueMap.get(value);
    return replacement !== undefined
      ? { value: replacement, changed: true }
      : { value, changed: false };
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const res = redactJsonIdentifiers(item, exactValueMap, exactKeyMap);
      if (res.changed) changed = true;
      return res.value;
    });
    return changed ? { value: next, changed: true } : { value, changed: false };
  }
  if (value && typeof value === 'object') {
    let changed = false;
    const next: Record<string, Prisma.JsonValue> = {};
    for (const [key, item] of Object.entries(value)) {
      const mappedKey = exactKeyMap.get(key) ?? key;
      if (mappedKey !== key) changed = true;
      const res = redactJsonIdentifiers(item as Prisma.JsonValue, exactValueMap, exactKeyMap);
      if (res.changed) changed = true;
      next[mappedKey] = res.value;
    }
    return changed ? { value: next, changed: true } : { value, changed: false };
  }
  return { value, changed: false };
}

function replaceWholeToken(text: string, needle: string, replacement: string): string {
  if (!needle) return text;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'g'), replacement);
}

const INTEGRITY_AUDIT_PII_KEYS = new Set([
  'fullName',
  'inGameName',
  'email',
  'phoneNumber',
  'username',
  'entryName',
  'playerName',
  'actorName',
  'reason',
  'revocationNote',
  'note',
]);

function redactIntegrityAuditJson(
  value: Prisma.JsonValue,
  piiNeedles: ReadonlyArray<{ needle: string; replacement: string }>,
): Prisma.JsonValue {
  if (typeof value === 'string') {
    let next = value;
    for (const { needle, replacement } of piiNeedles) {
      if (needle && next.includes(needle)) {
        next = replaceWholeToken(next, needle, replacement);
      }
    }
    return next;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactIntegrityAuditJson(item, piiNeedles));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, Prisma.JsonValue> = {};
    for (const [key, item] of Object.entries(value)) {
      if (INTEGRITY_AUDIT_PII_KEYS.has(key) && typeof item === 'string') {
        out[key] = '[redacted]';
      } else {
        out[key] = redactIntegrityAuditJson(item as Prisma.JsonValue, piiNeedles);
      }
    }
    return out;
  }
  return value;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly accessSecret: string;
  private readonly refreshSecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly mail: OtpMailService,
  ) {
    const accessSecret = process.env.JWT_ACCESS_SECRET;
    const refreshSecret = process.env.JWT_REFRESH_SECRET;

    if (!accessSecret || !refreshSecret) {
      throw new Error(
        'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be configured.',
      );
    }

    this.accessSecret = accessSecret;
    this.refreshSecret = refreshSecret;
  }

  async register(dto: RegisterDto, social?: VerifiedSocialIdentity) {
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'PASSWORDS_DO_NOT_MATCH',
          message: 'Password and confirm password do not match.',
        },
      });
    }

    const email = normalizeLoginIdentifier(dto.email).toLowerCase();
    const inGameName = normalizeLoginIdentifier(dto.inGameName);
    const inGameNameNormalized = inGameName.toLowerCase();
    const phoneNumber = normalizeWhatsAppNumber(dto.phoneNumber);
    const gameUid = dto.gameUid?.trim() || null;
    const dateOfBirth = parseDateOfBirth(dto.dateOfBirth);

    let existingUser = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!existingUser && typeof this.prisma.user.findFirst === 'function') {
      existingUser = await this.prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
      });
    }

    if (existingUser) {
      throw this.emailTakenConflict();
    }

    await this.assertPhoneAvailable(phoneNumber);

    const existingIdentity = await this.prisma.playerIdentity.findUnique({
      where: { inGameNameNormalized },
    });

    if (existingIdentity) {
      throw this.inGameNameTakenConflict();
    }

    if (gameUid) {
      const existingUid = await this.prisma.playerIdentity.findUnique({
        where: { gameUid },
      });

      if (existingUid) {
        throw this.gameUidTakenConflict();
      }
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            fullName: dto.fullName.trim(),
            email,
            phoneNumber,
            dateOfBirth,
            ...(social?.emailVerified ? {emailVerifiedAt:new Date()}:{}),
            passwordHash,
            status: 'ACTIVE',
          },
        });

        const temporaryPlayerCode = `TMP-${randomBytes(6).toString('hex')}`;

        const player = await tx.player.create({
          data: {
            userId: user.id,
            playerCode: temporaryPlayerCode,
          },
        });

        const playerCode = this.formatPlayerCode(player.serialNumber);

        const updatedPlayer = await tx.player.update({
          where: { id: player.id },
          data: { playerCode },
        });

        await tx.playerIdentity.create({
          data: {
            playerId: player.id,
            inGameName,
            inGameNameNormalized,
            gameUid,
          },
        });

        if (social) await tx.socialIdentity.create({data:{provider:social.provider,subject:social.subject,userId:user.id}});

        await linkAndRewardReferralInTx(tx, user.id, user.status, {
          referralCode: dto.referralCode,
          utmSource: dto.utmSource,
          utmMedium: dto.utmMedium,
          utmCampaign: dto.utmCampaign,
        });

        return {
          user,
          player: updatedPlayer,
        };
      });

      return {
        success: true,
        data: {
          message:
            'Registration successful. Your account is ready to sign in.',
          user: {
            id: result.user.id,
            fullName: result.user.fullName,
            email: result.user.email,
            status: result.user.status,
          },
          player: {
            playerCode: result.player.playerCode,
          },
        },
        error: null,
      };
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw this.uniqueConflictForError(error);
      }

      throw error;
    }
  }

  async verifyEmail(dto: VerifyEmailDto) {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'INVALID_VERIFICATION_REQUEST',
          message: 'Unable to verify this account.',
        },
      });
    }

    if (user.status === 'ACTIVE') {
      return {
        success: true,
        data: {
          message: 'Account is already verified.',
        },
        error: null,
      };
    }

    if (user.status !== 'PENDING_VERIFICATION') {
      throw new BadRequestException({ success: false, data: null, error: {
        code: 'INVALID_VERIFICATION_REQUEST', message: 'Unable to verify this account.',
      } });
    }

    const otpRecord = await this.getLatestOtp(
      user.id,
      'EMAIL_VERIFICATION',
    );

    await this.validateOtpRecord(otpRecord, dto.otp);

    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await this.consumeValidatedOtp(tx, otpRecord!.id, user.id, 'EMAIL_VERIFICATION', now);
      const activated = await tx.user.updateMany({
        where: { id: user.id, status: 'PENDING_VERIFICATION' },
        data: { status: 'ACTIVE', emailVerifiedAt: now },
      });
      if (activated.count !== 1) {
        throw new BadRequestException({ success: false, data: null, error: {
          code: 'INVALID_VERIFICATION_REQUEST', message: 'Unable to verify this account.',
        } });
      }
    });

    return {
      success: true,
      data: {
        message: 'Account verified successfully.',
      },
      error: null,
    };
  }

  async resendVerification(dto: ResendVerificationDto) {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      return this.genericVerificationResponse();
    }

    if (user.status === 'ACTIVE') {
      return {
        success: true,
        data: {
          message: 'Account is already verified.',
        },
        error: null,
      };
    }

    if (user.status !== 'PENDING_VERIFICATION') {
      return this.genericVerificationResponse();
    }
    await this.enforceOtpRateLimit(user.id, 'EMAIL_VERIFICATION');

    const otpRecord =
      await this.createOtp(
        user.id,
        'EMAIL_VERIFICATION',
      );

    try {
      await this.mail.sendVerificationOtp(
        user.email,
        otpRecord.otp,
      );

      await this.consumeOlderOtps(
        user.id,
        'EMAIL_VERIFICATION',
        otpRecord.id,
      );
    } catch (error) {
      await this.prisma.authOtp
        .delete({
          where: {
            id: otpRecord.id,
          },
        })
        .catch(
          () =>
            undefined,
        );

      throw error;
    }

    return {
      success: true,
      data: {
        message:
          'A new verification OTP has been sent to your email.',
        ...(process.env.NODE_ENV ===
        'development'
          ? {
              developmentOtp:
                otpRecord.otp,
            }
          : {}),
      },
      error: null,
    };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const email = dto.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user || user.status !== 'ACTIVE') {
      return this.genericPasswordResetResponse();
    }

    await this.enforceOtpRateLimit(user.id, 'PASSWORD_RESET');

    const otpRecord =
      await this.createOtp(
        user.id,
        'PASSWORD_RESET',
      );

    try {
      await this.mail.sendPasswordResetOtp(
        user.email,
        otpRecord.otp,
      );

      await this.consumeOlderOtps(
        user.id,
        'PASSWORD_RESET',
        otpRecord.id,
      );
    } catch (error) {
      await this.prisma.authOtp
        .delete({
          where: {
            id: otpRecord.id,
          },
        })
        .catch(
          () =>
            undefined,
        );

      throw error;
    }

    return {
      success: true,
      data: {
        message:
          'If the account exists, a password reset OTP has been generated.',
        ...(process.env.NODE_ENV ===
        'development'
          ? {
              developmentOtp:
                otpRecord.otp,
            }
          : {}),
      },
      error: null,
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    if (dto.newPassword !== dto.confirmPassword) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'PASSWORDS_DO_NOT_MATCH',
          message: 'New password and confirm password do not match.',
        },
      });
    }

    const email = normalizeLoginIdentifier(dto.email).toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw this.invalidPasswordReset();
    }

    const otpRecord = await this.getLatestOtp(
      user.id,
      'PASSWORD_RESET',
    );

    try {
      await this.validateOtpRecord(
        otpRecord,
        dto.otp,
      );
    } catch {
      throw this.invalidPasswordReset();
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await this.consumeValidatedOtp(tx, otpRecord!.id, user.id, 'PASSWORD_RESET', now);
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.refreshSession.updateMany({
        where: { userId: user.id, revokedAt: null }, data: { revokedAt: now },
      });
    });

    return {
      success: true,
      data: {
        message:
          'Password reset successfully. Sign in using the new password.',
      },
      error: null,
    };
  }

  async requestAccountDeletion(
    dto:
      AccountDeletionRequestDto,
  ) {
    const email =
      dto.email
        .normalize('NFKC')
        .trim()
        .toLowerCase();

    const inGameName =
      dto.inGameName
        ?.normalize('NFKC')
        .trim()
        .slice(
          0,
          80,
        ) ||
      null;

    const details =
      dto.details
        ?.normalize('NFKC')
        .trim()
        .slice(
          0,
          1000,
        ) ||
      null;

    const existingUser =
      await this.prisma.user.findUnique({
        where: {
          email,
        },
        select: {
          id: true,
        },
      });

    const requestId =
      randomUUID();

    await this.prisma.auditLog.create({
      data: {
        actorUserId:
          existingUser?.id ??
          null,
        action:
          'ACCOUNT_DELETION_REQUESTED',
        targetType:
          'ACCOUNT_DELETION_REQUEST',
        targetId:
          requestId,
        scopeType:
          'GLOBAL',
        scopeId:
          'PRIVACY',
        metadata: {
          email,
          inGameName,
          details,
          requestedAt:
            new Date()
              .toISOString(),
          source:
            'PUBLIC_WEB_OR_IN_APP',
          status:
            'PENDING_VERIFICATION',
        },
      },
    });

    return {
      success: true,
      data: {
        requestId,
        message:
          'Your account and data deletion request has been recorded. We may contact you to verify account ownership before deletion is completed.',
      },
      error: null,
    };
  }

  async deleteAccount(
    userId: string,
    dto:
      DeleteAccountDto,
  ) {
    const user =
      await this.prisma.user.findUnique({
        where: {
          id:
            userId,
        },
        include: {
          player: {
            include: {
              identity:
                true,
            },
          },
        },
      });

    if (
      !user ||
      user.status !==
        'ACTIVE'
    ) {
      throw new UnauthorizedException({
        success: false,
        data: null,
        error: {
          code:
            'ACCOUNT_NOT_ACTIVE',
          message:
            'This account is not active.',
        },
      });
    }

    const passwordValid =
      await this.passwordMatches(
        dto.password,
        user.passwordHash,
      );

    if (
      !passwordValid
    ) {
      throw new UnauthorizedException({
        success: false,
        data: null,
        error: {
          code:
            'ACCOUNT_DELETE_PASSWORD_INVALID',
          message:
            'Password confirmation is incorrect.',
        },
      });
    }

    const suffix =
      randomBytes(
        8,
      )
        .toString(
          'hex',
        );

    const anonymousName =
      'Deleted Player';

    const anonymousInGameName =
      `Deleted-${suffix.slice(
        0,
        12,
      )}`;

    const anonymousPlayerCode =
      `DEL-${suffix
        .slice(
          0,
          12,
        )
        .toUpperCase()}`;

    const anonymousEmail =
      `deleted-${suffix}@deleted.fcarena.invalid`;

    const anonymousTargetId =
      `DELETED:${suffix}`;

    const oldInGameName =
      user.player
        ?.identity
        ?.inGameName ??
      null;

    const oldPlayerCode =
      user.player
        ?.playerCode ??
      null;

    const ocrArtifacts =
      await this.prisma.ocrExtraction.findMany({
        where: {
          OR: [
            {
              submittedByUserId:
                userId,
            },
            {
              homeMatchedUserId:
                userId,
            },
            {
              awayMatchedUserId:
                userId,
            },
          ],
        },
        select: {
          id: true,
          imagePath: true,
          submittedByUserId: true,
          homeMatchedUserId: true,
          awayMatchedUserId: true,
          rawText: true,
          failureReason: true,
          resultSubmission: {
            select: {
              id: true,
              status: true,
            },
          },
        },
      });

    /*
     * Remote profile-image deletion stays fail-closed BEFORE the database
     * transaction commits so account deletion aborts cleanly with 503 if the
     * media provider does not confirm erasure. Only unlink OCR screenshots
     * owned by the deleted user when they are not referenced by
     * pending/confirmed ResultSubmissions; never destroy an opponent's
     * evidence file when deleting a matched user. Local OCR unlinking runs
     * strictly AFTER the database transaction commits so a failed/aborted
     * transaction never destroys local evidence while the account remains active.
     */
    const protectedOcrStatuses = new Set(['PENDING_VERIFICATION', 'CONFIRMED']);
    const unlinkableOcrArtifacts = ocrArtifacts.filter(
      (artifact) =>
        artifact.submittedByUserId === userId &&
        !protectedOcrStatuses.has(artifact.resultSubmission?.status ?? ''),
    );
    const retainedOcrArtifacts = ocrArtifacts.filter(
      (artifact) =>
        artifact.submittedByUserId !== userId ||
        protectedOcrStatuses.has(artifact.resultSubmission?.status ?? ''),
    );
    const unlinkableOcrIds = unlinkableOcrArtifacts.map((artifact) => artifact.id);
    const ocrArtifactPaths = unlinkableOcrArtifacts.map((artifact) => artifact.imagePath);
    if (user.player?.profileImageUrl && user.player.id) {
      await this.removeDeletedAccountProfileImage(user.player.id);
    }
    const piiNeedles = [
      { needle: user.email, replacement: anonymousEmail },
      { needle: user.fullName, replacement: anonymousName },
      ...(oldInGameName ? [{ needle: oldInGameName, replacement: anonymousInGameName }] : []),
      ...(oldPlayerCode ? [{ needle: oldPlayerCode, replacement: anonymousPlayerCode }] : []),
      ...(user.phoneNumber ? [{ needle: user.phoneNumber, replacement: '[redacted]' }] : []),
    ].filter((entry) => entry.needle && entry.needle.trim().length > 0);

    const randomPassword =
      await bcrypt.hash(
        randomBytes(
          48,
        )
          .toString(
            'base64url',
          ),
        12,
      );

    await this.prisma.$transactionWithRetry(
      async (
        tx,
      ) => {
        // Recheck inside the serializable transaction, including on retry. Two
        // deletion requests must not anonymize the same account twice.
        const current = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
        if (current?.status !== 'ACTIVE') throw this.invalidCredentials();
        const memberships =
          await tx.tournamentRegistrationMember.findMany({
            where: {
              userId,
            },
            select: {
              registrationId:
                true,
              tournament: {
                select: {
                  teamSize:
                    true,
                },
              },
            },
          });

        const soloRegistrationIds =
          [
            ...new Set(
              memberships
                .filter(
                  (
                    membership,
                  ) =>
                    membership
                      .tournament
                      .teamSize ===
                    1,
                )
                .map(
                  (
                    membership,
                  ) =>
                    membership
                      .registrationId,
                ),
            ),
          ];

        if (
          soloRegistrationIds.length >
          0
        ) {
          await tx.tournamentRegistration.updateMany({
            where: {
              id: {
                in:
                  soloRegistrationIds,
              },
            },
            data: {
              entryName:
                anonymousInGameName,
            },
          });
        }

        await tx.roleAssignment.deleteMany({
          where: {
            userId,
          },
        });

        await tx.roleAssignment.updateMany({
          where: {
            assignedByUserId:
              userId,
          },
          data: {
            assignedByUserId:
              null,
          },
        });

        await tx.leagueAdmin.deleteMany({
          where: {
            userId,
          },
        });

        await tx.tournamentAdmin.deleteMany({
          where: {
            userId,
          },
        });

        await tx.pushDevice.deleteMany({
          where: {
            userId,
          },
        });

        await tx.refreshSession.deleteMany({
          where: {
            userId,
          },
        });

        await tx.socialIdentity.deleteMany({where:{userId}});

        await tx.authOtp.deleteMany({
          where: {
            userId,
          },
        });

        await tx.notification.deleteMany({
          where: {
            userId,
          },
        });

        // Account deletion retains competition and necessary moderation
        // references, not a player's private contact or community content.
        // Detach authored media; the existing bounded orphan-media cleanup
        // handles unreferenced local files. Hidden records cannot serve images.
        await tx.arenaPollOption.updateMany({
          where: { post: { authorUserId: userId, kind: { not: 'RESULT' } } },
          data: { label: 'Removed option' },
        });
        await tx.arenaPost.updateMany({
          where: { authorUserId: userId, kind: { not: 'RESULT' } },
          // The opaque request UUID is part of arena_post_source_check and
          // preserves idempotency. It contains no authored content or contact data.
          data: { body: 'Removed account content.', sourceUrl: null, imageKey: null, requestHash: null, hiddenAt: new Date() },
        });
        await tx.arenaComment.updateMany({
          where: { authorUserId: userId },
          data: { body: 'Removed account content.', hiddenAt: new Date() },
        });
        await tx.arenaReaction.deleteMany({ where: { userId } });
        await tx.arenaPollVote.deleteMany({ where: { userId } });
        await tx.arenaLeagueSubscription.deleteMany({ where: { userId } });
        await tx.arenaPlayerMute.deleteMany({ where: { userId } });
        await tx.playerExperiencePreferences.deleteMany({ where: { userId } });
        await tx.aiUsageBucket.deleteMany({ where: { userId } });
        await tx.arenaReport.updateMany({
          where: { reporterUserId: userId },
          data: { details: null },
        });

        await tx.matchDispute.updateMany({
          where: {
            raisedByUserId:
              userId,
          },
          data: {
            reason:
              'Retained de-identified dispute record.',
            evidenceUrl:
              null,
            resolutionNote:
              null,
          },
        });

        await tx.fairPlayAppeal.updateMany({
          where: {
            appealedByUserId:
              userId,
          },
          data: {
            reason:
              'Retained de-identified Fair Play appeal.',
            resolutionNote:
              null,
          },
        });

        await tx.fairPlayEvent.updateMany({
          where: {
            userId,
          },
          data: {
            reason:
              'Retained de-identified Fair Play record.',
            evidenceUrl:
              null,
            revocationNote:
              null,
          },
        });

        if (unlinkableOcrIds.length > 0) {
          await tx.ocrExtraction.updateMany({
            where: {
              id: { in: unlinkableOcrIds },
            },
            data: {
              imagePath:
                'redacted://account-deletion',
              rawText:
                null,
              detectedHomeName:
                null,
              detectedAwayName:
                null,
              homeMatchedUserId:
                null,
              awayMatchedUserId:
                null,
              failureReason:
                null,
            },
          });
        }

        for (const artifact of retainedOcrArtifacts) {
          const data: Prisma.OcrExtractionUpdateInput = {};
          if (artifact.homeMatchedUserId === userId) {
            data.homeMatchedUser = { disconnect: true };
            data.detectedHomeName = null;
          }
          if (artifact.awayMatchedUserId === userId) {
            data.awayMatchedUser = { disconnect: true };
            data.detectedAwayName = null;
          }
          if (artifact.rawText) {
            let nextRaw = artifact.rawText;
            for (const { needle, replacement } of piiNeedles) {
              nextRaw = replaceWholeToken(nextRaw, needle, replacement);
            }
            if (nextRaw !== artifact.rawText) data.rawText = nextRaw;
          }
          if (artifact.failureReason) {
            let nextReason = artifact.failureReason;
            for (const { needle, replacement } of piiNeedles) {
              nextReason = replaceWholeToken(nextReason, needle, replacement);
            }
            if (nextReason !== artifact.failureReason) data.failureReason = nextReason;
          }
          if (Object.keys(data).length > 0) {
            await tx.ocrExtraction.update({
              where: { id: artifact.id },
              data,
            });
          }
        }

        await tx.achievement.updateMany({
          where: {
            userId,
          },
          data: {
            description:
              null,
            metadata: {
              redacted:
                true,
            },
          },
        });

        await tx.seasonalAward.updateMany({
          where: {
            userId,
          },
          data: {
            description:
              null,
            metadata: {
              redacted:
                true,
            },
          },
        });

        const redactedMetadata = {
          redacted:
            true,
          reason:
            'ACCOUNT_DELETION',
        };

        const integrityActionFilter: Prisma.AuditLogWhereInput = {
          OR: [
            { action: { in: ['TOURNAMENT_PLAYER_REPLACED', 'FANTASY_ROUND_DEADLINE_EXTENDED'] } },
            { action: { startsWith: 'TOURNAMENT_STANDING_ADJUSTMENT_' } },
          ],
        };

        await tx.auditLog.updateMany({
          where: {
            actorUserId:
              userId,
            NOT: integrityActionFilter,
          },
          data: {
            actorUserId:
              null,
            metadata:
              redactedMetadata,
            beforeData:
              redactedMetadata,
            afterData:
              redactedMetadata,
          },
        });

        const integrityAuditRows = await tx.auditLog.findMany({
          where: {
            actorUserId: userId,
            ...integrityActionFilter,
          },
          select: {
            id: true,
            action: true,
            metadata: true,
            beforeData: true,
            afterData: true,
          },
        });

        for (const row of integrityAuditRows) {
          const nextBefore = row.beforeData !== null
            ? (redactIntegrityAuditJson(row.beforeData, piiNeedles) as Prisma.InputJsonValue)
            : Prisma.DbNull;
          const nextAfter = row.afterData !== null
            ? (redactIntegrityAuditJson(row.afterData, piiNeedles) as Prisma.InputJsonValue)
            : Prisma.DbNull;
          const nextMetadata =
            row.action === 'FANTASY_ROUND_DEADLINE_EXTENDED' && row.metadata !== null
              ? (redactIntegrityAuditJson(row.metadata, piiNeedles) as Prisma.InputJsonValue)
              : redactedMetadata;
          await tx.auditLog.update({
            where: { id: row.id },
            data: {
              actorUserId: null,
              metadata: nextMetadata,
              beforeData: nextBefore,
              afterData: nextAfter,
            },
          });
        }

        await tx.auditLog.updateMany({
          where: {
            targetType:
              'USER',
            targetId:
              userId,
          },
          data: {
            targetId:
              anonymousTargetId,
            metadata:
              redactedMetadata,
            beforeData:
              redactedMetadata,
            afterData:
              redactedMetadata,
          },
        });

        /*
         * Redact user-authored chat and support ticket content so private
         * messages do not linger after account deletion.
         */
        const redactedAt = new Date();
        await tx.directMessage.updateMany({
          where: { senderUserId: userId },
          data: { body: 'Removed account message.', deletedAt: redactedAt },
        });
        await tx.leagueChatMessage.updateMany({
          where: { senderUserId: userId },
          data: { body: 'Removed account message.', deletedAt: redactedAt },
        });
        await tx.matchChatMessage.updateMany({
          where: { senderUserId: userId },
          data: { body: 'Removed account message.', deletedAt: redactedAt },
        });
        await tx.supportTicket.updateMany({
          where: { createdByUserId: userId },
          data: { subject: 'Deleted account ticket' },
        });
        await tx.supportTicketMessage.updateMany({
          where: { authorUserId: userId },
          data: { body: 'Removed account message.' },
        });

        /*
         * Cached ranking snapshots are JSON documents rather than relations.
         * Replace exact identifier keys/values in application code so short
         * in-game names cannot corrupt unrelated text and quotes/backslashes
         * cannot break JSON serialization.
         */
        const exactKeyMap = new Map<string, string>([[userId, anonymousTargetId]]);
        const exactValueMap = new Map<string, string>([[userId, anonymousTargetId]]);
        if (oldPlayerCode) {
          exactKeyMap.set(oldPlayerCode, anonymousPlayerCode);
          exactValueMap.set(oldPlayerCode, anonymousPlayerCode);
        }
        if (oldInGameName) {
          exactValueMap.set(oldInGameName, anonymousInGameName);
        }
        const searchTerms = [...new Set([userId, oldPlayerCode, oldInGameName].filter((s): s is string => Boolean(s)))];
        const likeConditions = searchTerms.map((term) => Prisma.sql`strpos("rows"::text, ${term}) > 0`);
        const ballonSnapshots = await tx.$queryRaw<Array<{ id: string; rows: Prisma.JsonValue }>>(
          Prisma.sql`SELECT "id", "rows" FROM "ballon_ranking_snapshots" WHERE ${Prisma.join(likeConditions, ' OR ')}`,
        );
        for (const snapshot of ballonSnapshots) {
          const redacted = redactJsonIdentifiers(snapshot.rows, exactValueMap, exactKeyMap);
          if (redacted.changed) {
            await tx.ballonRankingSnapshot.update({
              where: { id: snapshot.id },
              data: { rows: redacted.value as Prisma.InputJsonValue },
            });
          }
        }

        const rankingLikeConditions = searchTerms.map((term) => Prisma.sql`strpos("positions"::text, ${term}) > 0`);
        const rankingSnapshots = await tx.$queryRaw<Array<{ id: string; positions: Prisma.JsonValue }>>(
          Prisma.sql`SELECT "id", "positions" FROM "ranking_snapshots" WHERE ${Prisma.join(rankingLikeConditions, ' OR ')}`,
        );
        for (const snapshot of rankingSnapshots) {
          const redacted = redactJsonIdentifiers(snapshot.positions, exactValueMap, exactKeyMap);
          if (redacted.changed) {
            await tx.rankingSnapshot.update({
              where: { id: snapshot.id },
              data: { positions: redacted.value as Prisma.InputJsonValue },
            });
          }
        }

        if (oldInGameName) {
          const candidateNotifications = await tx.$queryRaw<Array<{ id: string; title: string; message: string }>>(
            Prisma.sql`
              SELECT "id", "title", "message"
              FROM "notifications"
              WHERE strpos("title", ${oldInGameName}) > 0 OR strpos("message", ${oldInGameName}) > 0
            `,
          );
          for (const notification of candidateNotifications) {
            const nextTitle = replaceWholeToken(notification.title, oldInGameName, anonymousInGameName);
            const nextMessage = replaceWholeToken(notification.message, oldInGameName, anonymousInGameName);
            if (nextTitle !== notification.title || nextMessage !== notification.message) {
              await tx.notification.update({
                where: { id: notification.id },
                data: { title: nextTitle, message: nextMessage },
              });
            }
          }
        }

        if (
          user.player
        ) {
          await tx.player.update({
            where: {
              id:
                user.player.id,
            },
            data: {
              playerCode:
                anonymousPlayerCode,
              profileImageUrl:
                null,
              whatsappNumber: null,
              whatsappShareEnabled: false,
            },
          });

          if (
            user.player
              .identity
          ) {
            await tx.playerIdentity.update({
              where: {
                playerId:
                  user.player.id,
              },
              data: {
                inGameName:
                  anonymousInGameName,
                inGameNameNormalized:
                  anonymousInGameName
                    .toLowerCase(),
                gameUid:
                  null,
                isVerified:
                  false,
                verifiedAt:
                  null,
                lockedAt:
                  new Date(),
              },
            });
          }
        }

        await tx.user.update({
          where: {
            id:
              userId,
          },
          data: {
            fullName:
              anonymousName,
            email:
              anonymousEmail,
            dateOfBirth: null,
            phoneNumber:
              null,
            notificationPreferences: Prisma.DbNull,
            dashboardPreferences: Prisma.DbNull,
            passwordHash:
              randomPassword,
            role:
              'USER',
            status:
              'DISABLED',
            themePreference:
              'CLASSIC_BLUE',
            emailVerifiedAt:
              null,
          },
        });

        // Reward history and owned cosmetics are private account data.
        // Child rows cascade from the wallet; competition records stay intact.
        await tx.playerRewardWallet.deleteMany({ where: { userId } });

        await tx.auditLog.create({
          data: {
            actorUserId:
              null,
            action:
              'ACCOUNT_DELETION_COMPLETED',
            targetType:
              'DELETED_ACCOUNT',
            targetId:
              anonymousTargetId,
            scopeType:
              'GLOBAL',
            scopeId:
              'PRIVACY',
            metadata: {
              completedAt:
                new Date()
                  .toISOString(),
              retained:
                'De-identified competition, integrity and security records only.',
            },
          },
        });
      },
      {
        isolationLevel:
          'Serializable',
      },
    );

    try {
      await this.removeDeletedAccountOcrArtifacts(ocrArtifactPaths);
    } catch (error) {
      this.logger.warn(
        `Post-commit OCR artifact cleanup failed for deleted account ${anonymousTargetId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return {
      success: true,
      data: {
        accountDeleted:
          true,
        message:
          'Your FC ARENA account has been deleted. Competition history that must remain has been de-identified.',
      },
      error: null,
    };
  }

  private async assertPhoneAvailable(phoneNumber: string, exceptUserId?: string) {
    const conflict=await this.prisma.user.findFirst({where:{phoneNumber:{in:phoneAliases(phoneNumber)},
      ...(exceptUserId?{id:{not:exceptUserId}}:{})},select:{id:true}});
    if(conflict)throw this.phoneTakenConflict();
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return typeof error==='object'&&error!==null&&'code' in error&&error.code==='P2002';
  }

  async completeProfile(userId: string, dto: CompleteProfileDto) {
    const dateOfBirth=parseDateOfBirth(dto.dateOfBirth),phoneNumber=normalizeWhatsAppNumber(dto.phoneNumber);
    await this.assertPhoneAvailable(phoneNumber,userId);
    try {
      const changed=await this.prisma.user.updateMany({where:{id:userId,status:'ACTIVE'},data:{dateOfBirth,phoneNumber}});
      if(changed.count!==1)throw this.invalidCredentials();
    } catch(error) {
      if(this.isUniqueConstraintError(error))throw this.uniqueConflictForError(error);
      throw error;
    }
    return {
      success: true,
      data: {
        dateOfBirth: dateOfBirth.toISOString().slice(0, 10),
        phoneNumber,
        isBirthdayToday: getBirthdayMatch(dateOfBirth).isBirthdayToday,
      },
      error: null,
    };
  }

  async loginSocial(identity: VerifiedSocialIdentity) {
    const linked=await this.prisma.socialIdentity.findUnique({where:{provider_subject:{provider:identity.provider,subject:identity.subject}}});
    return linked ? this.socialSession(linked.userId) : null;
  }

  async registerSocial(identity: VerifiedSocialIdentity, profile: {fullName:string;inGameName:string;dateOfBirth:string;phoneNumber:string;referralCode?:string;utmSource?:string;utmMedium?:string;utmCampaign?:string}) {
    if(!identity.email)throw new BadRequestException('This provider did not share an email. Use another sign-in option.');
    const password=randomBytes(48).toString('base64url');
    const registered=await this.register({...profile,email:identity.email,password,confirmPassword:password},identity);
    return this.socialSession(registered.data.user.id);
  }

  async connectSocial(identity: VerifiedSocialIdentity, password: string) {
    if(!identity.email)throw this.invalidCredentials();
    const user=await this.prisma.user.findUnique({where:{email:identity.email}});
    if(!user||user.status!=='ACTIVE'||!await this.passwordMatches(password,user.passwordHash))throw this.invalidCredentials();
    try {
      await this.prisma.$transaction(async tx=>{
        const active=await tx.user.findFirst({where:{id:user.id,status:'ACTIVE',passwordHash:user.passwordHash},select:{id:true}});
        if(!active)throw this.invalidCredentials();
        await tx.socialIdentity.create({data:{provider:identity.provider,subject:identity.subject,userId:user.id}});
      });
    } catch(error) {
      if(this.isUniqueConstraintError(error))throw new ConflictException('This sign-in is already connected. Start sign-in again.');
      throw error;
    }
    return this.socialSession(user.id);
  }

  private async socialSession(userId: string) {
    const user=await this.prisma.user.findUnique({where:{id:userId},include:{player:{include:{identity:true}}}});
    if(!user||user.status!=='ACTIVE')throw this.invalidCredentials();
    const tokens=await this.createSession(user);
    const themePreference=await this.getThemePreference(user.id);
    return {success:true,data:{...tokens,expiresIn:ACCESS_TOKEN_SECONDS,user:this.publicUser({...user,themePreference})},error:null};
  }

  async login(dto: LoginDto) {
    const identifier =
      normalizeLoginIdentifier(
        dto.identifier ??
        dto.email ??
        '',
      );

    if (!identifier) {
      throw this.invalidCredentials();
    }

    const userInclude = {
      player: {
        include: {
          identity: true,
        },
      },
    } as const;

    const normalizedLower = identifier.toLowerCase();
    let user = identifier.includes('@')
      ? await this.prisma.user.findUnique({
          where: { email: normalizedLower },
          include: userInclude,
        })
      : null;

    if (!user && identifier.includes('@') && typeof this.prisma.user.findFirst === 'function') {
      user = await this.prisma.user.findFirst({
        where: { email: { equals: identifier, mode: 'insensitive' } },
        include: userInclude,
      });
    }

    if (!user) {
      user =
        (
          await this.prisma.playerIdentity.findUnique({
            where: { inGameNameNormalized: normalizedLower },
            include: {
              player: {
                include: {
                  user: {
                    include: userInclude,
                  },
                },
              },
            },
          })
        )?.player.user ?? null;
    }

    if (!user && typeof this.prisma.playerIdentity.findFirst === 'function') {
      user =
        (
          await this.prisma.playerIdentity.findFirst({
            where: { inGameName: { equals: identifier, mode: 'insensitive' } },
            include: {
              player: {
                include: {
                  user: {
                    include: userInclude,
                  },
                },
              },
            },
          })
        )?.player.user ?? null;
    }

    if (!user) {
      throw this.invalidCredentials();
    }

    const passwordValid =
      await this.passwordMatches(
        dto.password,
        user.passwordHash,
      );

    if (!passwordValid) {
      throw this.invalidCredentials();
    }

    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        success: false,
        data: null,
        error: {
          code: 'ACCOUNT_NOT_ACTIVE',
          message: 'This account is not active. Contact an administrator if you need help.',
        },
      });
    }

    const tokens = await this.createSession({
      id: user.id,
      email: user.email,
      role: user.role,
    });

    const themePreference =
      await this.getThemePreference(
        user.id,
      );

    return {
      success: true,
      data: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: ACCESS_TOKEN_SECONDS,
        user: this.publicUser({
          ...user,
          themePreference,
        }),
      },
      error: null,
    };
  }

  async refresh(refreshToken: string) {
    let payload: RefreshTokenPayload;

    try {
      payload = await this.jwt.verifyAsync<RefreshTokenPayload>(
        refreshToken,
        {
          secret: this.refreshSecret,
          algorithms: ['HS256'],
        },
      );

      if (payload.type !== 'refresh' || typeof payload.sub !== 'string' || !payload.sub || typeof payload.sid !== 'string' || !payload.sid) {
        throw new Error('Invalid token type.');
      }
    } catch {
      throw this.invalidRefreshToken();
    }

    const session = await this.prisma.refreshSession.findUnique({
      where: { id: payload.sid },
      include: {
        user: {
          include: {
            player: {
              include: {
                identity: true,
              },
            },
          },
        },
      },
    });

    if (
      !session ||
      session.userId !== payload.sub ||
      session.revokedAt ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      throw this.invalidRefreshToken();
    }

    const suppliedHash = this.hashToken(refreshToken);
    const storedHash = session.tokenHash;

    const hashesMatch =
      suppliedHash.length === storedHash.length &&
      timingSafeEqual(
        Buffer.from(suppliedHash, 'hex'),
        Buffer.from(storedHash, 'hex'),
      );

    if (!hashesMatch) {
      throw this.invalidRefreshToken();
    }

    if (session.user.status !== 'ACTIVE') {
      throw this.invalidRefreshToken();
    }

    const newSessionId = randomUUID();

    const newTokens = await this.buildTokens(
      {
        id: session.user.id,
        email: session.user.email,
        role: session.user.role,
      },
      newSessionId,
    );

    const expiresAt = new Date(
      Date.now() + REFRESH_TOKEN_SECONDS * 1000,
    );

    // Complete fallible profile reads before consuming the current session.
    // If storage fails here the existing refresh cookie can still be retried.
    const themePreference = await this.getThemePreference(session.user.id);

    const rotated =
      await this.prisma.$transaction(
        async (tx) => {
          const claimed =
            await tx.refreshSession.updateMany({
              where: {
                id:
                  session.id,
                userId:
                  payload.sub,
                tokenHash:
                  suppliedHash,
                revokedAt:
                  null,
                expiresAt: {
                  gt:
                    new Date(),
                },
                user: { is: { status: 'ACTIVE', passwordHash: session.user.passwordHash } },
              },
              data: {
                revokedAt:
                  new Date(),
              },
            });

          if (
            claimed.count !==
            1
          ) {
            return false;
          }

          await tx.refreshSession.create({
            data: {
              id:
                newSessionId,
              userId:
                session.user.id,
              tokenHash:
                this.hashToken(
                  newTokens.refreshToken,
                ),
              expiresAt,
            },
          });

          await tx.pushDevice.updateMany({where:{sessionId:session.id,userId:session.user.id},data:{sessionId:newSessionId}});
          return true;
        },
      );

    if (!rotated) {
      throw this.invalidRefreshToken();
    }

    return {
      success: true,
      data: {
        accessToken: newTokens.accessToken,
        refreshToken: newTokens.refreshToken,
        expiresIn: ACCESS_TOKEN_SECONDS,
        user: this.publicUser({
          ...session.user,
          themePreference,
        }),
      },
      error: null,
    };
  }

  async logout(refreshToken?: string) {
    if (refreshToken) {
      let payload: RefreshTokenPayload | undefined;
      try {
        payload = await this.jwt.verifyAsync<RefreshTokenPayload>(refreshToken, {
          secret: this.refreshSecret,
          algorithms: ['HS256'],
        });
      } catch {
        // An invalid/expired token is already logged out. Storage failures below
        // must propagate instead of falsely reporting successful revocation.
      }
      if (payload?.type === 'refresh' && typeof payload.sub === 'string' && payload.sub && typeof payload.sid === 'string' && payload.sid) {
        await this.prisma.refreshSession.updateMany({
          where: { id: payload.sid, userId: payload.sub, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    }

    return {
      success: true,
      data: {
        message: 'Logged out successfully.',
      },
      error: null,
    };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneNumber: true,
        dateOfBirth: true,
        role: true,
        status: true,
        themePreference: true,
        player: {
          select: {
            playerCode: true,
            profileImageUrl: true,
            identity: {
              select: {
                inGameName: true,
                gameUid: true,
                isVerified: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException({
        success: false,
        data: null,
        error: {
          code: 'ACCOUNT_NOT_FOUND',
          message: 'Account could not be found.',
        },
      });
    }

    return {
      success: true,
      data: {
        user: this.publicUser({
          ...user,
          themePreference: (user.themePreference ?? 'CLASSIC_BLUE') as ThemePreferenceValue,
        }),
      },
      error: null,
    };
  }

  async updateThemePreference(
    userId: string,
    themePreference: ThemePreferenceValue,
  ) {
    const updated =
      await this.prisma.$executeRaw`
        UPDATE "users"
        SET
          "themePreference" =
            ${themePreference}::"ThemePreference",
          "updatedAt" = NOW()
        WHERE "id" = ${userId}::uuid
      `;

    if (
      updated ===
      0
    ) {
      throw new UnauthorizedException({
        success: false,
        data: null,
        error: {
          code:
            'ACCOUNT_NOT_FOUND',
          message:
            'Account could not be found.',
        },
      });
    }

    return {
      success: true,
      data: {
        message:
          'Theme preference updated.',
        themePreference,
      },
      error: null,
    };
  }

  async getDashboardPreferences(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { dashboardPreferences: true },
    });
    if (!user) {
      throw new UnauthorizedException('Account could not be found.');
    }

    return {
      success: true,
      data: { preferences: this.normalizedDashboardPreferences(user.dashboardPreferences) },
      error: null,
    };
  }

  async updateDashboardPreferences(userId: string, dto: UpdateDashboardPreferencesDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { dashboardPreferences: true },
    });
    if (!user) {
      throw new UnauthorizedException('Account could not be found.');
    }

    const preferences = {
      ...this.normalizedDashboardPreferences(user.dashboardPreferences),
      ...(dto.hiddenSections ? { hiddenSections: dto.hiddenSections } : {}),
    };
    await this.prisma.user.update({
      where: { id: userId },
      data: { dashboardPreferences: preferences },
    });

    return { success: true, data: { preferences }, error: null };
  }

  private normalizedDashboardPreferences(value: unknown): { hiddenSections: DashboardSection[] } {
    const sections = value && typeof value === 'object' && Array.isArray((value as { hiddenSections?: unknown }).hiddenSections)
      ? (value as { hiddenSections: unknown[] }).hiddenSections
      : [];
    const allowed = new Set<DashboardSection>([
      'nextMatch', 'league', 'activeTournament', 'stats', 'quickActions', 'activity',
    ]);
    return {
      hiddenSections: [...new Set(sections.filter((section): section is DashboardSection => typeof section === 'string' && allowed.has(section as DashboardSection)))],
    };
  }

  private async getThemePreference(
    userId: string,
  ): Promise<ThemePreferenceValue> {
    const rows =
      await this.prisma.$queryRaw<
        Array<{
          themePreference:
            ThemePreferenceValue;
        }>
      >`
        SELECT
          "themePreference"
        FROM "users"
        WHERE "id" =
          ${userId}::uuid
        LIMIT 1
      `;

    return (
      rows[0]
        ?.themePreference ??
      'CLASSIC_BLUE'
    );
  }

  private async getLatestOtp(
    userId: string,
    purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET',
  ) {
    return this.prisma.authOtp.findFirst({
      where: {
        userId,
        purpose,
        consumedAt: null,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  private async validateOtpRecord(
    otpRecord: {
      id: string;
      codeHash: string;
      attempts: number;
      expiresAt: Date;
    } | null,
    submittedOtp: string,
  ): Promise<void> {
    if (!otpRecord || otpRecord.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'OTP_EXPIRED',
          message: 'The OTP has expired. Request a new OTP.',
        },
      });
    }

    if (otpRecord.attempts >= OTP_MAX_ATTEMPTS) {
      throw new HttpException(
        {
          success: false,
          data: null,
          error: {
            code: 'OTP_ATTEMPT_LIMIT',
            message: 'Too many incorrect OTP attempts. Request a new OTP.',
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Reserve an attempt atomically before checking the hash. Parallel requests
    // cannot exceed the configured attempt budget using the same stale record.
    const attempt = await this.prisma.authOtp.updateMany({
      where: { id: otpRecord.id, consumedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: OTP_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (attempt.count !== 1) {
      throw new BadRequestException({ success: false, data: null, error: {
        code: 'OTP_INVALID', message: 'The OTP is invalid or expired.',
      } });
    }

    const valid = await bcrypt.compare(
      submittedOtp,
      otpRecord.codeHash,
    );

    if (!valid) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'OTP_INVALID',
          message: 'The OTP is incorrect.',
        },
      });
    }
  }

  private async consumeValidatedOtp(
    tx: Prisma.TransactionClient,
    otpId: string,
    userId: string,
    purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET',
    now: Date,
  ): Promise<void> {
    const claimed = await tx.authOtp.updateMany({
      where: { id: otpId, userId, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: now },
    });
    if (claimed.count !== 1) {
      throw this.invalidPasswordReset();
    }
    await tx.authOtp.updateMany({
      where: { userId, purpose, consumedAt: null }, data: { consumedAt: now },
    });
  }

  private async enforceOtpRateLimit(
    userId: string,
    purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET',
  ): Promise<void> {
    const latestOtp = await this.prisma.authOtp.findFirst({
      where: {
        userId,
        purpose,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    if (
      latestOtp &&
      latestOtp.createdAt.getTime() >
        Date.now() - OTP_RESEND_COOLDOWN_MS
    ) {
      throw new HttpException(
        {
          success: false,
          data: null,
          error: {
            code: 'OTP_RESEND_COOLDOWN',
            message:
              'Please wait 60 seconds before requesting another OTP.',
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    const recentCount = await this.prisma.authOtp.count({
      where: {
        userId,
        purpose,
        createdAt: {
          gte: oneHourAgo,
        },
      },
    });

    if (recentCount >= OTP_HOURLY_LIMIT) {
      throw new HttpException(
        {
          success: false,
          data: null,
          error: {
            code: 'OTP_RESEND_LIMIT',
            message: 'OTP request limit reached. Try again later.',
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async createOtp(
    userId: string,
    purpose:
      | 'EMAIL_VERIFICATION'
      | 'PASSWORD_RESET',
  ): Promise<{
    id: string;
    otp: string;
  }> {
    const otp =
      this.generateOtp();

    const codeHash =
      await bcrypt.hash(
        otp,
        10,
      );

    const expiresAt =
      new Date(
        Date.now() +
          OTP_EXPIRY_MINUTES *
            60 *
            1000,
      );

    const record =
      await this.prisma.authOtp.create({
        data: {
          userId,
          purpose,
          codeHash,
          expiresAt,
        },

        select: {
          id: true,
        },
      });

    return {
      id: record.id,
      otp,
    };
  }


  private async consumeOlderOtps(
    userId: string,
    purpose:
      | 'EMAIL_VERIFICATION'
      | 'PASSWORD_RESET',
    keepOtpId: string,
  ): Promise<void> {
    await this.prisma.authOtp.updateMany({
      where: {
        userId,
        purpose,
        consumedAt: null,

        id: {
          not:
            keepOtpId,
        },
      },

      data: {
        consumedAt:
          new Date(),
      },
    });
  }

  private async createSession(user: {
    id: string;
    email: string;
    role: string;
  }) {
    const sessionId = randomUUID();
    const tokens = await this.buildTokens(user, sessionId);

    await this.prisma.refreshSession.create({
      data: {
        id: sessionId,
        userId: user.id,
        tokenHash: this.hashToken(tokens.refreshToken),
        expiresAt: new Date(
          Date.now() + REFRESH_TOKEN_SECONDS * 1000,
        ),
      },
    });

    return tokens;
  }

  private async buildTokens(
    user: {
      id: string;
      email: string;
      role: string;
    },
    sessionId: string,
  ) {
    const accessPayload: AccessTokenPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      type: 'access',
      sid: sessionId,
    };

    const refreshPayload: RefreshTokenPayload = {
      sub: user.id,
      sid: sessionId,
      type: 'refresh',
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(accessPayload, {
        secret: this.accessSecret,
        expiresIn: ACCESS_TOKEN_SECONDS,
      }),
      this.jwt.signAsync(refreshPayload, {
        secret: this.refreshSecret,
        expiresIn: REFRESH_TOKEN_SECONDS,
      }),
    ]);

    return {
      accessToken,
      refreshToken,
    };
  }

  private publicUser(user: {
    id: string;
    fullName: string;
    email: string;
    phoneNumber: string | null;
    dateOfBirth?: Date | null;
    role: string;
    status: string;
    themePreference:
      ThemePreferenceValue;
    player: {
      playerCode: string;
      profileImageUrl: string | null;
      identity: {
        inGameName: string;
        gameUid: string | null;
        isVerified: boolean;
      } | null;
    } | null;
  }) {
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phoneNumber: user.phoneNumber,
      dateOfBirth: user.dateOfBirth?.toISOString().slice(0, 10) ?? null,
      role: user.role,
      status: user.status,
      ...(process.env.FANTASY_ENABLED === 'true' ? { features: { arenaFantasy: true } } : {}),
      themePreference:
        user.themePreference,
      player: user.player
        ? {
            playerCode: user.player.playerCode,
            profileImageUrl: user.player.profileImageUrl,
            identity: user.player.identity
              ? {
                  inGameName: user.player.identity.inGameName,
                  gameUid: user.player.identity.gameUid,
                  isVerified: user.player.identity.isVerified,
                }
              : null,
          }
        : null,
    };
  }

  private async removeDeletedAccountProfileImage(
    playerId:
      string,
  ) {
    const cloudinaryUrl =
      process.env
        .CLOUDINARY_URL
        ?.trim();

    let cloudName =
      process.env
        .CLOUDINARY_CLOUD_NAME
        ?.trim();

    let apiKey =
      process.env
        .CLOUDINARY_API_KEY
        ?.trim();

    let apiSecret =
      process.env
        .CLOUDINARY_API_SECRET
        ?.trim();

    if (
      cloudinaryUrl
    ) {
      try {
        const parsed =
          new URL(
            cloudinaryUrl,
          );

        if (
          parsed.protocol ===
          'cloudinary:'
        ) {
          cloudName =
            parsed.hostname;

          apiKey =
            decodeURIComponent(
              parsed.username,
            );

          apiSecret =
            decodeURIComponent(
              parsed.password,
            );
        }
      } catch {
        // Fall through to
        // individual variables.
      }
    }

    if (
      !cloudName ||
      !apiKey ||
      !apiSecret
    ) {
      throw new ServiceUnavailableException({
        success: false,
        data: null,
        error: {
          code:
            'ACCOUNT_DELETION_IMAGE_CLEANUP_UNAVAILABLE',
          message:
            'Account deletion could not verify profile-image cleanup. Please retry later.',
        },
      });
    }

    const timestamp =
      Math.floor(
        Date.now() /
          1000,
      );

    const publicId =
      `fc-arena/players/${playerId}/profile`;

    const unsigned =
      [
        'invalidate=true',
        `public_id=${publicId}`,
        `timestamp=${timestamp}`,
      ].join(
        '&',
      );

    const signature =
      createHash(
        'sha1',
      )
        .update(
          `${unsigned}${apiSecret}`,
        )
        .digest(
          'hex',
        );

    const formData =
      new FormData();

    formData.append(
      'api_key',
      apiKey,
    );

    formData.append(
      'timestamp',
      String(
        timestamp,
      ),
    );

    formData.append(
      'public_id',
      publicId,
    );

    formData.append(
      'invalidate',
      'true',
    );

    formData.append(
      'signature',
      signature,
    );

    try {
      const response =
        await fetchWithTimeout(
          `https://api.cloudinary.com/v1_1/${encodeURIComponent(
            cloudName,
          )}/image/destroy`,
          {
            method:
              'POST',
            body:
              formData,
          },
        );

      const payload =
        await response.json() as {
          result?: string;
          error?: {
            message?:
              string;
          };
        };

      if (
        !response.ok ||
        payload.error ||
        !['ok', 'not found'].includes(payload.result ?? '')
      ) {
        throw new Error(
          'Profile image cleanup failed.',
        );
      }
    } catch {
      throw new ServiceUnavailableException({
        success: false,
        data: null,
        error: {
          code:
            'ACCOUNT_DELETION_IMAGE_CLEANUP_FAILED',
          message:
            'Account deletion could not verify profile-image cleanup. Please retry later.',
        },
      });
    }
  }

  private async removeDeletedAccountOcrArtifacts(
    rawPaths:
      string[],
  ) {
    const paths =
      [
        ...new Set(
          rawPaths.filter(
            Boolean,
          ),
        ),
      ];

    for (
      const path
      of paths
    ) {
      if (
        path.startsWith(
          'redacted://',
        )
      ) {
        continue;
      }

      try {
        await unlink(
          path,
        );
      } catch (
        error
      ) {
        const code =
          (
            error as {
              code?:
                string;
            }
          ).code;

        if (
          code ===
          'ENOENT'
        ) {
          continue;
        }

        throw new ServiceUnavailableException({
          success: false,
          data: null,
          error: {
            code:
              'ACCOUNT_DELETION_OCR_CLEANUP_FAILED',
            message:
              'Account deletion could not verify stored screenshot cleanup. Please retry later.',
          },
        });
      }
    }
  }

  private async passwordMatches(
    submittedPassword: string,
    storedHash: string,
  ): Promise<boolean> {
    if (
      await bcrypt.compare(
        submittedPassword,
        storedHash,
      )
    ) {
      return true;
    }

    const mobileNormalized = submittedPassword
      .normalize('NFKC')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim();

    if (
      mobileNormalized ===
      submittedPassword
    ) {
      return false;
    }

    return bcrypt.compare(
      mobileNormalized,
      storedHash,
    );
  }


  private generateOtp(): string {
    return randomInt(100000, 1000000).toString();
  }

  private formatPlayerCode(serialNumber: number): string {
    return `FCA-P-${serialNumber.toString().padStart(6, '0')}`;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private genericVerificationResponse() {
    return {
      success: true,
      data: {
        message:
          'If an unverified account exists, a new verification code has been generated.',
      },
      error: null,
    };
  }

  private genericPasswordResetResponse() {
    return {
      success: true,
      data: {
        message:
          'If the account exists, a password reset OTP has been generated.',
      },
      error: null,
    };
  }

  private conflictError(code: string, message: string) {
    return new ConflictException({
      success: false,
      data: null,
      error: {
        code,
        message,
      },
    });
  }

  private emailTakenConflict() {
    return this.conflictError(
      'EMAIL_TAKEN',
      'This email address is already registered. Sign in instead or reset your password.',
    );
  }

  private phoneTakenConflict() {
    return this.conflictError(
      'PHONE_NUMBER_TAKEN',
      'This WhatsApp number is already linked to an existing account. Sign in or use a different WhatsApp number.',
    );
  }

  private inGameNameTakenConflict() {
    return this.conflictError(
      'INGAME_NAME_TAKEN',
      'This in-game name is already registered. Choose a different In-Game Name or sign in.',
    );
  }

  private gameUidTakenConflict() {
    return this.conflictError(
      'GAME_UID_TAKEN',
      'This Game UID is already linked to another player account. Leave it blank or check your UID.',
    );
  }

  private uniqueConflictForError(error: unknown) {
    const targetRaw =
      typeof error === 'object' &&
      error !== null &&
      'meta' in error &&
      typeof error.meta === 'object' &&
      error.meta !== null &&
      'target' in error.meta
        ? error.meta.target
        : null;
    const target = Array.isArray(targetRaw)
      ? targetRaw.map(item => (typeof item === 'string' ? item : '')).join(',').toLowerCase()
      : typeof targetRaw === 'string'
        ? targetRaw.toLowerCase()
        : '';

    if (target.includes('email')) return this.emailTakenConflict();
    if (target.includes('phonenumber') || target.includes('phone')) return this.phoneTakenConflict();
    if (target.includes('ingamenamenormalized') || target.includes('ingamename')) {
      return this.inGameNameTakenConflict();
    }
    if (target.includes('gameuid')) return this.gameUidTakenConflict();
    return this.registrationConflict();
  }

  private registrationConflict() {
    return this.conflictError(
      'REGISTRATION_CONFLICT',
      'One of the supplied email, WhatsApp number, In-Game Name, or Game UID values is already registered. Sign in if you already have an account.',
    );
  }

  private invalidPasswordReset() {
    return new BadRequestException({
      success: false,
      data: null,
      error: {
        code:
          'INVALID_PASSWORD_RESET',
        message:
          'Unable to reset this password using the supplied details.',
      },
    });
  }

  private invalidCredentials() {
    return new UnauthorizedException({
      success: false,
      data: null,
      error: {
        code: 'INVALID_CREDENTIALS',
        message: 'Email, Game Name, or password is incorrect.',
      },
    });
  }

  private invalidRefreshToken() {
    return new UnauthorizedException({
      success: false,
      data: null,
      error: {
        code: 'REFRESH_TOKEN_INVALID',
        message: 'Refresh session is invalid or expired.',
      },
    });
  }
}
