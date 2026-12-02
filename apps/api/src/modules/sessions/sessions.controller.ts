import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CreateSessionSchema, type CreateSessionInput } from '@adc/contracts';
import type { User } from '@adc/database';
import { CurrentUser, Roles, ZodPipe } from '../../common/http';
import { SessionsService } from './sessions.service';

@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  list(@CurrentUser() user: User) {
    return this.sessions.list(user);
  }

  @Post()
  @Roles('ADMIN', 'DEVELOPER')
  open(@CurrentUser() user: User, @Body(new ZodPipe(CreateSessionSchema)) body: CreateSessionInput) {
    return this.sessions.open(user, body);
  }

  @Post(':id/stop')
  @HttpCode(200)
  @Roles('ADMIN', 'DEVELOPER')
  stop(@CurrentUser() user: User, @Param('id') id: string) {
    return this.sessions.stop(user, id);
  }
}
