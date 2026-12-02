import { Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, type OnGatewayConnection, type OnGatewayInit, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { parse as parseCookie } from 'cookie';
import type { Namespace, Socket } from 'socket.io';
import { ServerToDeviceEvents, SessionInputSchema, SessionRefSchema, SessionResizeSchema, WebClientEvents, WS_NAMESPACE_WEB } from '@adc/contracts';
import { config } from '../../config';
import { RealtimeService } from '../../common/realtime.service';
import { AuthService } from '../auth/auth.service';
import { SessionsService } from '../sessions/sessions.service';

interface WebSocketData {
  userId: string;
  role: string;
  sessionId: string;
}

/** Canal do painel web: notificações em tempo real e retransmissão do terminal. */
@WebSocketGateway({ namespace: WS_NAMESPACE_WEB, cors: { origin: config.WEB_ORIGIN, credentials: true } })
export class WebGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger('WebGateway');

  constructor(
    private readonly realtime: RealtimeService,
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
  ) {}

  afterInit(ns: Namespace) {
    this.realtime.registerWebNamespace(ns);
    ns.use(async (socket, next) => {
      const origin = socket.handshake.headers.origin;
      if (origin && origin !== config.WEB_ORIGIN) return next(new Error('FORBIDDEN_ORIGIN'));
      const cookies = parseCookie(socket.handshake.headers.cookie ?? '');
      const session = await this.auth.validateToken(cookies[config.sessionCookie]);
      if (!session) return next(new Error('UNAUTHORIZED'));
      Object.assign(socket.data as WebSocketData, { userId: session.userId, role: session.user.role, sessionId: session.id });
      next();
    });
  }

  handleConnection(socket: Socket) {
    const data = socket.data as WebSocketData;
    if (!data.userId) return socket.disconnect(true);
    void socket.join([`user:${data.userId}`, `sess:${data.sessionId}`]);
    if (data.role === 'ADMIN') void socket.join('admins');
  }

  private async route(socket: Socket, sessionId: string) {
    const r = await this.sessions.resolve(sessionId);
    const { userId } = socket.data as WebSocketData;
    if (!r || r.userId !== userId || !r.active) return null;
    return r;
  }

  @SubscribeMessage(WebClientEvents.sessionInput)
  async input(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = SessionInputSchema.safeParse(body);
    if (!p.success) return;
    const r = await this.route(socket, p.data.sessionId);
    if (r) this.realtime.toDevice(r.deviceId, ServerToDeviceEvents.sessionInput, p.data);
  }

  @SubscribeMessage(WebClientEvents.sessionResize)
  async resize(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = SessionResizeSchema.safeParse(body);
    if (!p.success) return;
    const r = await this.route(socket, p.data.sessionId);
    if (r) this.realtime.toDevice(r.deviceId, ServerToDeviceEvents.sessionResize, p.data);
  }

  /** Reanexar ao terminal: pede ao Desktop Agent o buffer recente do processo local. */
  @SubscribeMessage(WebClientEvents.sessionAttach)
  async attach(@ConnectedSocket() socket: Socket, @MessageBody() body: unknown) {
    const p = SessionRefSchema.safeParse(body);
    if (!p.success) return { ok: false };
    const r = await this.route(socket, p.data.sessionId);
    if (!r) return { ok: false, error: 'NOT_FOUND' };
    const sent = this.realtime.toDevice(r.deviceId, ServerToDeviceEvents.sessionReplay, p.data);
    return { ok: sent, error: sent ? undefined : 'DEVICE_OFFLINE' };
  }
}
