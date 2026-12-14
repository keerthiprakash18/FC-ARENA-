import { BadRequestException, ForbiddenException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import { PrismaService } from '../database/prisma.service.js';
import { assertImageFormat, normalizeImageMime } from '../security/image-format.js';
import { destroyCloudinaryImage, resolveCloudinaryConfig, uploadCloudinaryImage } from '../security/cloudinary.helper.js';

@Injectable()
export class LeagueLogoService {
  constructor(private readonly prisma: PrismaService) {}

  async uploadLogo(userId: string, leagueId: string, file: Express.Multer.File) {
    await this.assertAdmin(userId, leagueId);

    if (!file?.buffer?.length) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: { code: 'LEAGUE_LOGO_REQUIRED', message: 'Select a League logo to upload.' },
      });
    }

    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: { code: 'LEAGUE_LOGO_TOO_LARGE', message: 'League logo must be 5 MB or smaller.' },
      });
    }

    const allowedMimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    const mimeType = normalizeImageMime(file.mimetype);
    if (!allowedMimeTypes.has(mimeType)) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: { code: 'INVALID_LEAGUE_LOGO_TYPE', message: 'Only PNG, JPG, JPEG and WEBP images are allowed.' },
      });
    }

    let optimized: Buffer;
    try {
      const image = sharp(file.buffer, { limitInputPixels: 64_000_000 });
      const metadata = await image.metadata();
      assertImageFormat(mimeType, metadata.format);

      if (!metadata.width || !metadata.height || metadata.width > 8000 || metadata.height > 8000) {
        throw new Error('League logo dimensions are not allowed.');
      }

      optimized = await image
        .rotate()
        .resize(512, 512, { fit: 'cover', position: 'centre' })
        .webp({ quality: 90 })
        .toBuffer();
    } catch {
      throw new BadRequestException({
        success: false,
        data: null,
        error: { code: 'INVALID_LEAGUE_LOGO', message: 'The selected League logo is not a readable image.' },
      });
    }

    const config = this.cloudinaryConfig();
    const publicId = this.publicId(leagueId);
    const uploaded = await uploadCloudinaryImage(config, {
      buffer: optimized,
      filename: 'league-logo.webp',
      mimeType: 'image/webp',
      publicId,
    });

    if (!uploaded.ok || !uploaded.secureUrl) {
      throw new InternalServerErrorException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_LOGO_UPLOAD_FAILED',
          message: uploaded.errorMessage ?? 'League logo could not be uploaded.',
        },
      });
    }

    const updated = await this.prisma.league.update({
      where: { id: leagueId },
      data: { logoUrl: uploaded.secureUrl },
      select: { logoUrl: true },
    });

    return {
      success: true,
      data: { message: 'League logo updated.', logoUrl: updated.logoUrl },
      error: null,
    };
  }

  async removeLogo(userId: string, leagueId: string) {
    const league = await this.assertAdmin(userId, leagueId);

    if (league.logoUrl) {
      const config = this.cloudinaryConfig();
      const destroyed = await destroyCloudinaryImage(config, this.publicId(leagueId));

      if (!destroyed.ok && destroyed.errorMessage) {
        throw new InternalServerErrorException({
          success: false,
          data: null,
          error: {
            code: 'LEAGUE_LOGO_REMOVE_FAILED',
            message: destroyed.errorMessage ?? 'League logo could not be removed.',
          },
        });
      }
    }

    await this.prisma.league.update({
      where: { id: leagueId },
      data: { logoUrl: null },
    });

    return {
      success: true,
      data: { message: 'League logo removed.', logoUrl: null },
      error: null,
    };
  }

  private async assertAdmin(userId: string, leagueId: string) {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      select: {
        id: true,
        logoUrl: true,
        admins: { where: { userId }, select: { id: true } },
      },
    });

    if (!league) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: { code: 'LEAGUE_NOT_FOUND', message: 'League could not be found.' },
      });
    }

    if (league.admins.length === 0) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: { code: 'LEAGUE_ADMIN_REQUIRED', message: 'Only League admins can change the League logo.' },
      });
    }

    return league;
  }

  private cloudinaryConfig() {
    try {
      return resolveCloudinaryConfig();
    } catch {
      throw new InternalServerErrorException({
        success: false,
        data: null,
        error: {
          code: 'IMAGE_STORAGE_NOT_CONFIGURED',
          message: 'League image storage is not configured on the API service.',
        },
      });
    }
  }

  private publicId(leagueId: string) {
    return `fc-arena/leagues/${leagueId}/logo`;
  }
}
