import { BRNR_MEDIA_ROUTES, BrnrMediaUploadResponseDto } from '@brnr/contracts';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UploadMediaDto } from './dto';
import { MediaStoreService } from './media-store.service';

@ApiTags('media')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller(BRNR_MEDIA_ROUTES.root)
export class MediaController {
  constructor(private readonly store: MediaStoreService) {}

  @ApiOperation({
    summary: 'Upload an encrypted media blob',
    description:
      'Stores a client-encrypted blob (nacl.secretbox) with the requested TTL. ' +
      'The decryption key never reaches the server — it is embedded in the E2EE message body.',
  })
  @ApiResponse({
    status: 201,
    description: 'Blob stored. Returns mediaId and expiry timestamp.',
    type: BrnrMediaUploadResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid payload.' })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  @Throttle({ default: { limit: 20, ttl: 60 } })
  @Post()
  async upload(@Body() dto: UploadMediaDto): Promise<BrnrMediaUploadResponseDto> {
    return this.store.store(dto.blob, dto.ttlSec);
  }

  @ApiOperation({
    summary: 'Fetch an encrypted media blob',
    description:
      'Returns the raw base64-encoded ciphertext. ' +
      'The client decrypts locally using the key embedded in the E2EE message.',
  })
  @ApiParam({ name: 'mediaId', description: 'UUID returned by the upload endpoint.' })
  @ApiResponse({ status: 200, description: 'Blob returned as plain text (base64).' })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  @ApiResponse({ status: 404, description: 'Blob not found or expired.' })
  @HttpCode(HttpStatus.OK)
  @Get(BRNR_MEDIA_ROUTES.blobPattern)
  async download(@Param('mediaId') mediaId: string): Promise<string> {
    const blob = await this.store.retrieve(mediaId);
    if (blob === null) throw new NotFoundException('Media not found or expired');
    return blob;
  }
}
