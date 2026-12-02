import { Controller, Get } from '@nestjs/common';
import type { User } from '@adc/database';
import { CurrentUser, Public } from '../../common/http';
import { PrismaService } from '../../common/prisma.service';
import { RealtimeService } from '../../common/realtime.service';
import { config } from '../../config';
import { toAgentView } from '../agents/availability';

@Controller()
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  @Public()
  @Get('health')
  health() {
    return { status: 'ok', version: config.version, time: new Date().toISOString() };
  }

  @Get('dashboard')
  async dashboard(@CurrentUser() user: User) {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const [devices, projects, activeTasks, recentMissions, pendingApprovals, sessions, notifications, weekTasks] = await Promise.all([
      this.prisma.device.findMany({ where: { userId: user.id, status: { not: 'REVOKED' } }, include: { agents: true } }),
      this.prisma.project.findMany({ where: { userId: user.id, removedAt: null }, orderBy: { updatedAt: 'desc' }, take: 6, select: { id: true, name: true, currentBranch: true, isGitRepo: true, updatedAt: true, deviceId: true } }),
      this.prisma.task.findMany({
        where: { userId: user.id, status: { in: ['QUEUED', 'RUNNING', 'IN_REVIEW', 'TESTING', 'AWAITING_APPROVAL'] } },
        include: { mission: { select: { id: true, title: true } } },
        orderBy: { updatedAt: 'desc' },
        take: 10,
      }),
      this.prisma.mission.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 8, include: { project: { select: { name: true } }, tasks: { select: { status: true, kind: true } } } }),
      this.prisma.approval.count({ where: { userId: user.id, status: 'PENDING' } }),
      this.prisma.agentSession.findMany({ where: { userId: user.id, status: 'ACTIVE' }, include: { project: { select: { name: true } } } }),
      this.prisma.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 8 }),
      this.prisma.task.findMany({ where: { userId: user.id, createdAt: { gte: since }, kind: { not: 'PLAN' } }, select: { status: true, durationMs: true, selectedAgent: true } }),
    ]);
    const deviceViews = devices.map((d) => {
      const online = this.realtime.isDeviceOnline(d.id);
      return { id: d.id, name: d.name, online, lastSeenAt: d.lastSeenAt, paused: d.paused, agents: d.agents.map((a) => toAgentView(a, online)).filter(Boolean) };
    });
    const finished = weekTasks.filter((t) => t.status === 'COMPLETED' || t.status === 'FAILED');
    return {
      devices: deviceViews,
      projects,
      activeTasks,
      recentMissions,
      pendingApprovals,
      sessions,
      notifications,
      week: {
        tasks: weekTasks.length,
        completed: weekTasks.filter((t) => t.status === 'COMPLETED').length,
        successRate: finished.length ? finished.filter((t) => t.status === 'COMPLETED').length / finished.length : null,
        agentMinutes: Math.round(weekTasks.reduce((a, t) => a + (t.durationMs ?? 0), 0) / 60_000),
      },
    };
  }
}
