import { MEDIA_MAX_BLOB_BYTES, MEDIA_ALLOWED_MIMES } from '@brnr/contracts';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBase64, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class UploadMediaDto {
  @ApiProperty({
    description:
      'Base64-encoded nacl.secretbox ciphertext (nonce is prepended to the ciphertext). ' +
      `Max decoded size: ${MEDIA_MAX_BLOB_BYTES} bytes.`,
    maxLength: Math.ceil((MEDIA_MAX_BLOB_BYTES * 4) / 3) + 4,
  })
  @IsBase64()
  @MaxLength(Math.ceil((MEDIA_MAX_BLOB_BYTES * 4) / 3) + 4)
  blob!: string;

  @ApiProperty({
    description: 'Blob TTL in seconds. Must not exceed the chat TTL (max 86400).',
    minimum: 60,
    maximum: 86400,
  })
  @IsInt()
  @Min(60)
  @Max(86400)
  ttlSec!: number;

  @ApiPropertyOptional({
    description: 'MIME type of the original media (informational; not validated server-side).',
    enum: MEDIA_ALLOWED_MIMES,
  })
  @IsOptional()
  @IsString()
  mime?: string;
}
