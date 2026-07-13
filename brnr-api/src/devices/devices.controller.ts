import {
  BRNR_DEVICES_ROUTES,
  BrnrDeviceAvailabilityRequestDto,
  BrnrDeviceAvailabilityResponseDto,
  BrnrDeviceRegisterRequestDto,
  BrnrDeviceRegisterResponseDto,
  BrnrDeviceRevokeRequestDto,
  BrnrDeviceRevokeResponseDto,
} from '@brnr/contracts';
import { Body, Controller, Patch, Post, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserId } from '../common/auth/user-id.decorator';
import { DevicesService } from './devices.service';

@ApiTags('devices')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller(BRNR_DEVICES_ROUTES.root)
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @ApiOperation({
    summary: 'Register a device',
    description:
      'Registers a new device for push notifications and sets the initial E2EE key bundle.',
  })
  @ApiResponse({
    status: 201,
    description: 'Device registered.',
    schema: {
      properties: {
        ok: { type: 'boolean', enum: [true] },
        wakeToken: { type: 'string', description: 'Opaque token for wake push validation.' },
      },
      required: ['ok'],
    },
  })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  @Post(BRNR_DEVICES_ROUTES.register)
  async register(
    @UserId() userId: string,
    @Body() dto: BrnrDeviceRegisterRequestDto,
  ): Promise<BrnrDeviceRegisterResponseDto> {
    return this.devices.register(userId, dto);
  }

  @ApiOperation({
    summary: 'Set push availability',
    description: 'Opt a device in or out of push notifications.',
  })
  @ApiResponse({
    status: 200,
    description: 'Availability updated.',
    schema: { properties: { ok: { type: 'boolean', enum: [true] } }, required: ['ok'] },
  })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  @Patch(BRNR_DEVICES_ROUTES.availability)
  async setAvailability(
    @UserId() userId: string,
    @Body() dto: BrnrDeviceAvailabilityRequestDto,
  ): Promise<BrnrDeviceAvailabilityResponseDto> {
    return this.devices.setAvailability(userId, dto.deviceId, dto.available);
  }

  @ApiOperation({
    summary: 'Revoke a device',
    description:
      'Invalidates a specific device\'s standing (e.g. lost/stolen device, suspected key ' +
      'compromise). That device\'s subsequent chat ClientHellos are rejected with ' +
      'DEVICE_NOT_REGISTERED even though it was previously registered.',
  })
  @ApiResponse({
    status: 200,
    description: 'Device revoked (idempotent).',
    schema: { properties: { ok: { type: 'boolean', enum: [true] } }, required: ['ok'] },
  })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  @Post(BRNR_DEVICES_ROUTES.revoke)
  async revoke(
    @UserId() userId: string,
    @Body() dto: BrnrDeviceRevokeRequestDto,
  ): Promise<BrnrDeviceRevokeResponseDto> {
    return this.devices.revoke(userId, dto.deviceId);
  }
}
