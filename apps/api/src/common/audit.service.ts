import { Injectable, Logger } from '@nestjs/common';
import { redactObject } from '@adc/security';
import type { Prisma } from '@adc/database';
import { PrismaService } from './prisma.service';

export interface AuditEntry {
  actorId?: string | null;
  actorType?: 'user' | 'device' | 'system';
  deviceId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome?: 'success' | 'failure' | 'denied';
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Trilha de auditoria (spec 9 — Auditoria). Metadados passam por redação de segredos
 * antes de persistir; falhas de auditoria são logadas mas não derrubam a operação.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: entry.actorId ?? null,
          actorType: entry.actorType ?? 'user',
          deviceId: entry.deviceId ?? null,
          action: entry.action,
          resourceType: entry.resourceType,
          resourceId: entry.resourceId ?? null,
          outcome: entry.outcome ?? 'success',
          ipAddress: entry.ipAddress ?? null,
          metadataRedacted: redactObject(entry.metadata ?? {}) as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      this.logger.error(`Falha ao registrar auditoria ${entry.action}: ${String(err)}`);
    }
  }
}
