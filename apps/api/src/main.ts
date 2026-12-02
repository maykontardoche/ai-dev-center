import 'reflect-metadata';
import { config } from './config';
import { type INestApplicationContext, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { ServerOptions } from 'socket.io';
import { API_VERSION } from '@adc/contracts';
import { AppModule } from './app.module';

class SecureIoAdapter extends IoAdapter {
  constructor(app: INestApplicationContext) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions) {
    return super.createIOServer(port, {
      ...options,
      maxHttpBufferSize: 1_000_000,
      pingInterval: 20_000,
      pingTimeout: 25_000,
      connectionStateRecovery: undefined,
    });
  }
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser(config.SESSION_SECRET));
  app.useBodyParser('json', { limit: '1mb' });
  app.enableCors({
    origin: config.WEB_ORIGIN,
    credentials: true,
    allowedHeaders: ['Content-Type', 'X-ADC-Client'],
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  });
  app.setGlobalPrefix(`api/${API_VERSION}`);
  app.useWebSocketAdapter(new SecureIoAdapter(app));
  app.enableShutdownHooks();
  await app.listen(config.API_PORT);
  const log = new Logger('Bootstrap');
  log.log(`AI Dev Center API ouvindo em http://localhost:${config.API_PORT}/api/${API_VERSION}`);
  log.log(`Login de desenvolvimento: ${config.AUTH_DEV_LOGIN ? 'HABILITADO' : 'desabilitado'} · OIDC: ${config.oidcEnabled ? 'configurado' : 'não configurado'}`);
}

void bootstrap();
