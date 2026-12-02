import { Injectable } from '@nestjs/common';
import { WebEvents } from '@adc/contracts';
import { PrismaService } from './prisma.service';
import { RealtimeService } from './realtime.service';

type Level = 'info' | 'success' | 'warning' | 'error';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async notify(userId: string, level: Level, title: string, message: string, link?: string): Promise<void> {
    const n = await this.prisma.notification.create({ data: { userId, level, title, message: message.slice(0, 1000), link } });
    this.realtime.toUser(userId, WebEvents.notification, { id: n.id, level, title, message: n.message, link, ts: n.createdAt.toISOString() });
  }
}
