import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import {
  type AgentType,
  normalizeTeam,
  type OrchestratorSpec,
  OrchestratorSpecSchema,
  type TeamMember,
  TeamSchema,
  UpdateUserSettingsSchema,
  type UpdateUserSettingsInput,
} from '@adc/contracts';
import type { Prisma, User } from '@adc/database';
import { AuditService } from '../../common/audit.service';
import { CurrentUser, ZodPipe } from '../../common/http';
import { PolicyService } from '../../common/policy.service';
import { PrismaService } from '../../common/prisma.service';

export interface UserSettings {
  defaultAgent: AgentType | null;
  autoSelectAgent: boolean;
  defaultMode: 'SUPERVISED' | 'HYBRID' | 'AUTONOMOUS' | null;
  onboardingCompleted: boolean;
  /** Equipe padrão (IA + modelo + função). */
  team: TeamMember[] | null;
  orchestrator: OrchestratorSpec | null;
  sounds: boolean;
}

export function userSettings(user: Pick<User, 'settings'>): UserSettings {
  const s = (user.settings ?? {}) as Partial<UserSettings>;
  const team = s.team ? TeamSchema.safeParse(s.team) : null;
  const orch = s.orchestrator ? OrchestratorSpecSchema.safeParse(s.orchestrator) : null;
  return {
    defaultAgent: s.defaultAgent ?? null,
    autoSelectAgent: s.autoSelectAgent ?? false,
    defaultMode: s.defaultMode ?? null,
    onboardingCompleted: s.onboardingCompleted ?? false,
    team: team?.success ? normalizeTeam(team.data) : null,
    orchestrator: orch?.success ? orch.data : null,
    sounds: s.sounds ?? true,
  };
}

@Controller()
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: PolicyService,
  ) {}

  @Get('users/me')
  async me(@CurrentUser() user: User) {
    const policy = await this.policy.get();
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      identityProvider: user.identityProvider,
      settings: userSettings(user),
      createdAt: user.createdAt,
      policy: { allowAutonomousMode: policy.allowAutonomousMode, allowedAgents: policy.allowedAgents, defaultMode: policy.defaultMode, allowRemoteTerminal: policy.allowRemoteTerminal },
    };
  }

  @Patch('users/me/settings')
  async updateSettings(@CurrentUser() user: User, @Body(new ZodPipe(UpdateUserSettingsSchema)) body: UpdateUserSettingsInput) {
    const policy = await this.policy.get();
    const next = { ...userSettings(user), ...body, ...(body.team ? { team: normalizeTeam(body.team) } : {}) };
    if (next.defaultMode === 'AUTONOMOUS' && !policy.allowAutonomousMode) next.defaultMode = policy.defaultMode;
    await this.prisma.user.update({ where: { id: user.id }, data: { settings: next as unknown as Prisma.InputJsonValue } });
    await this.audit.log({ actorId: user.id, action: 'user.settings_updated', resourceType: 'user', resourceId: user.id, metadata: body });
    return next;
  }

  @Get('notifications')
  notifications(@CurrentUser() user: User) {
    return this.prisma.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  async readAll(@CurrentUser() user: User) {
    await this.prisma.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
    return { ok: true };
  }
}
