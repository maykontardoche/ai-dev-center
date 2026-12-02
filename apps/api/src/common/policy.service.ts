import { Injectable } from '@nestjs/common';
import { AGENT_TYPES, DEFAULT_ORG_POLICY, type OrgPolicy, OrgPolicySchema, withNewAgents } from '@adc/contracts';
import type { Prisma } from '@adc/database';
import { PrismaService } from './prisma.service';

/** Política corporativa (agentes permitidos, modos, limites). Cache curto em memória. */
@Injectable()
export class PolicyService {
  private cache: { value: OrgPolicy; at: number } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<OrgPolicy> {
    if (this.cache && Date.now() - this.cache.at < 10_000) return this.cache.value;
    const row = await this.prisma.orgPolicy.findUnique({ where: { id: 'default' } });
    const parsed = OrgPolicySchema.safeParse({ ...DEFAULT_ORG_POLICY, ...((row?.data as object) ?? {}) });
    const base = parsed.success ? parsed.data : DEFAULT_ORG_POLICY;
    // Agentes adicionados depois que a política foi salva entram liberados até o admin decidir.
    // `knownAgents` vem do que foi SALVO (sem ele = política antiga, anterior aos novos agentes).
    const storedKnown = row ? ((row.data as { knownAgents?: OrgPolicy['knownAgents'] } | null)?.knownAgents ?? null) : [...AGENT_TYPES];
    const value: OrgPolicy = { ...base, allowedAgents: withNewAgents(base.allowedAgents, storedKnown), knownAgents: [...AGENT_TYPES] };
    this.cache = { value, at: Date.now() };
    return value;
  }

  async update(policy: OrgPolicy, userId: string): Promise<OrgPolicy> {
    await this.prisma.orgPolicy.upsert({
      where: { id: 'default' },
      update: { data: { ...policy, knownAgents: [...AGENT_TYPES] } as unknown as Prisma.InputJsonValue, updatedById: userId },
      create: { id: 'default', data: { ...policy, knownAgents: [...AGENT_TYPES] } as unknown as Prisma.InputJsonValue, updatedById: userId },
    });
    this.cache = null;
    return this.get();
  }
}
