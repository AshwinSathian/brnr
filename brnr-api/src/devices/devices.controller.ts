import {
  BRNR_DEVICES_ROUTES,
  BrnrDeviceRegisterRequestDto,
  BrnrDeviceRegisterResponseDto,
} from '@brnr/contracts';
import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserId } from '../common/auth/user-id.decorator';
import { DevicesService } from './devices.service';

@UseGuards(JwtAuthGuard)
@Controller(BRNR_DEVICES_ROUTES.root)
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Post(BRNR_DEVICES_ROUTES.register)
  async register(
    @UserId() userId: string,
    @Body() dto: BrnrDeviceRegisterRequestDto,
  ): Promise<BrnrDeviceRegisterResponseDto> {
    return this.devices.register(userId, dto);
  }
}
