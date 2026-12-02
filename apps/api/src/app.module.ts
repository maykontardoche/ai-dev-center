import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditService } from './common/audit.service';
import { NotificationsService } from './common/notifications.service';
import { PolicyService } from './common/policy.service';
import { PrismaService } from './common/prisma.service';
import { RealtimeService } from './common/realtime.service';
import { AdminController, AuditController } from './modules/admin/admin.controller';
import { AgentsController } from './modules/agents/agents.controller';
import { AuthController } from './modules/auth/auth.controller';
import { AuthGuard } from './modules/auth/auth.guard';
import { AuthService } from './modules/auth/auth.service';
import { DashboardController } from './modules/dashboard/dashboard.controller';
import { DevicesController } from './modules/devices/devices.controller';
import { DevicesService } from './modules/devices/devices.service';
import { WorkspaceController } from './modules/devices/workspace.controller';
import { ApprovalsController, MissionsController, TasksController } from './modules/nexus/missions.controller';
import { NexusService } from './modules/nexus/nexus.service';
import { ProjectsController } from './modules/projects/projects.controller';
import { DeviceGateway } from './modules/realtime/device.gateway';
import { WebGateway } from './modules/realtime/web.gateway';
import { SessionsController } from './modules/sessions/sessions.controller';
import { SessionsService } from './modules/sessions/sessions.service';
import { UsersController } from './modules/users/users.controller';

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }])],
  controllers: [
    AuthController,
    UsersController,
    DevicesController,
    WorkspaceController,
    AgentsController,
    ProjectsController,
    MissionsController,
    TasksController,
    ApprovalsController,
    SessionsController,
    AdminController,
    AuditController,
    DashboardController,
  ],
  providers: [
    PrismaService,
    AuditService,
    PolicyService,
    RealtimeService,
    NotificationsService,
    AuthService,
    DevicesService,
    NexusService,
    SessionsService,
    DeviceGateway,
    WebGateway,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
