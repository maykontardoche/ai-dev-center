import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { PairingApproveSchema, PairingPollSchema, PairingStartSchema, type PairingStartInput } from '@adc/contracts';
import type { User } from '@adc/database';
import { type AuthedRequest, clientIp, CurrentUser, Public, Roles, ZodPipe } from '../../common/http';
import { DevicesService } from './devices.service';

@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get()
  list(@CurrentUser() user: User) {
    return this.devices.listForUser(user.id);
  }

  // ----- Pareamento: chamado pelo Desktop Agent (sem sessão web) -----
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('pairing/start')
  start(@Body(new ZodPipe(PairingStartSchema)) body: PairingStartInput, @Req() req: Request) {
    return this.devices.startPairing(body, clientIp(req));
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('pairing/poll')
  @HttpCode(200)
  poll(@Body(new ZodPipe(PairingPollSchema)) body: { pairingId: string; pollSecret: string }) {
    return this.devices.pollPairing(body.pairingId, body.pollSecret);
  }

  // ----- Pareamento: confirmado pelo usuário logado no painel -----
  @Get('pairing/:code')
  @Roles('ADMIN', 'DEVELOPER')
  pending(@Param('code') code: string) {
    return this.devices.getPendingPairing(code);
  }

  @Post(['pair', 'pairing/approve'])
  @Roles('ADMIN', 'DEVELOPER')
  @HttpCode(200)
  approve(@CurrentUser() user: User, @Body(new ZodPipe(PairingApproveSchema)) body: { userCode: string }, @Req() req: AuthedRequest) {
    return this.devices.decidePairing(user, body.userCode, true, clientIp(req));
  }

  @Post('pairing/deny')
  @Roles('ADMIN', 'DEVELOPER')
  @HttpCode(200)
  deny(@CurrentUser() user: User, @Body(new ZodPipe(PairingApproveSchema)) body: { userCode: string }, @Req() req: AuthedRequest) {
    return this.devices.decidePairing(user, body.userCode, false, clientIp(req));
  }

  @Patch(':id')
  rename(@CurrentUser() user: User, @Param('id') id: string, @Body(new ZodPipe(z.object({ name: z.string().min(1).max(120) }))) body: { name: string }) {
    return this.devices.rename(user, id, body.name);
  }

  @Delete(':id')
  @Roles('ADMIN', 'DEVELOPER')
  revoke(@CurrentUser() user: User, @Param('id') id: string, @Req() req: AuthedRequest) {
    return this.devices.revoke(user, id, clientIp(req));
  }
}
