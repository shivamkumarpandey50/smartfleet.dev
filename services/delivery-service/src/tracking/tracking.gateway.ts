import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { Role } from '@smartfleet/common';
import * as jwt from 'jsonwebtoken';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { DeliveryStatus } from '../../generated/prisma';
import { PartnersService } from '../deliveries/partners.service';
import { PrismaService } from '../prisma/prisma.service';
import { TrackingHub, trackingChannel } from './tracking.hub';

interface Session {
  userId?: string;
  role?: Role;
  alive: boolean;
  lastLocationAt: number;
  active?: { orderId: string; at: number }; // cached active delivery of a driver ('' = none)
}

/**
 * Protocol (JSON messages):
 *  client -> server  {type:'auth', token}                       first message, the access token
 *                    {type:'location', lat, lng}                 drivers only
 *                    {type:'subscribe', orderId}                 customers (own order) and admins
 *  server -> client  {type:'ready'}, {type:'ack', persisted, tracking}, {type:'snapshot', ...},
 *                    {type:'location', ...}, {type:'status', ...}, {type:'error', message}
 * The token travels in a message, not in the URL, so it does not end up in access logs.
 */
@Injectable()
export class TrackingGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TrackingGateway.name);
  private wss?: WebSocketServer;
  private heartbeat?: NodeJS.Timeout;
  private readonly sessions = new Map<WebSocket, Session>();

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly partners: PartnersService,
    private readonly hub: TrackingHub,
  ) {}

  onApplicationBootstrap() {
    const server = this.adapterHost.httpAdapter.getHttpServer();
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
    this.wss.on('connection', (ws) => this.onConnection(ws));
    this.heartbeat = setInterval(() => {
      for (const [ws, s] of this.sessions) {
        if (!s.alive) {
          ws.terminate();
          continue;
        }
        s.alive = false;
        ws.ping();
      }
    }, 30_000);
    this.logger.log('WebSocket endpoint ready on /ws');
  }

  onModuleDestroy() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.wss?.close();
  }

  private onConnection(ws: WebSocket) {
    const session: Session = { alive: true, lastLocationAt: 0 };
    this.sessions.set(ws, session);
    const authTimer = setTimeout(() => {
      if (!session.userId) ws.close(4401, 'authentication timeout');
    }, 5000);

    ws.on('pong', () => {
      session.alive = true;
    });
    ws.on('error', () => undefined);
    ws.on('message', (raw) => {
      void this.onMessage(ws, session, raw).catch((e) => this.send(ws, { type: 'error', message: (e as Error).message }));
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      this.hub.leave(ws);
      this.sessions.delete(ws);
    });
  }

  private async onMessage(ws: WebSocket, s: Session, raw: RawData): Promise<void> {
    let msg: { type?: string; [k: string]: unknown };
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return this.send(ws, { type: 'error', message: 'invalid JSON' });
    }

    if (msg.type === 'auth') return this.authenticate(ws, s, String(msg.token ?? ''));

    const { userId, role } = s;
    if (!userId || !role) {
      this.send(ws, { type: 'error', message: 'authenticate first' });
      return ws.close(4401, 'unauthenticated');
    }
    switch (msg.type) {
      case 'location':
        return this.onLocation(ws, s, userId, role, Number(msg.lat), Number(msg.lng));
      case 'subscribe':
        return this.onSubscribe(ws, userId, role, String(msg.orderId ?? ''));
      default:
        return this.send(ws, { type: 'error', message: `unknown message type "${String(msg.type)}"` });
    }
  }

  private authenticate(ws: WebSocket, s: Session, token: string) {
    try {
      const payload = jwt.verify(token, this.config.getOrThrow<string>('JWT_ACCESS_SECRET'), {
        algorithms: ['HS256'],
      }) as jwt.JwtPayload & { role?: string };
      if (!payload.sub || !payload.role || !Object.values(Role).includes(payload.role as Role)) throw new Error('bad claims');
      s.userId = payload.sub;
      s.role = payload.role as Role;
      this.send(ws, { type: 'ready', userId: s.userId, role: s.role });
    } catch {
      this.send(ws, { type: 'error', message: 'invalid or expired token' });
      ws.close(4401, 'invalid token');
    }
  }

  private async onLocation(ws: WebSocket, s: Session, userId: string, role: Role, lat: number, lng: number) {
    if (role !== Role.DELIVERY_PARTNER) return this.send(ws, { type: 'error', message: 'only delivery partners send locations' });
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return this.send(ws, { type: 'error', message: 'invalid coordinates' });
    }
    const now = Date.now();
    if (now - s.lastLocationAt < 500) return; // at most 2 messages per second per connection
    s.lastLocationAt = now;

    // Redis always; the PostgreSQL snapshot is throttled inside PartnersService (same rules as the HTTP ping).
    const result = await this.partners.updateLocation(userId, lat, lng);

    if (!s.active || now - s.active.at > 5000) {
      const d = await this.prisma.delivery.findFirst({
        where: { partner: { userId }, status: { in: [DeliveryStatus.ACCEPTED, DeliveryStatus.PICKED_UP] } },
        select: { orderId: true },
      });
      s.active = { orderId: d?.orderId ?? '', at: now };
    }
    const orderId = s.active.orderId; // derived on the server: a driver can only feed their OWN active delivery
    if (orderId) {
      await Promise.all([
        this.hub.publish(orderId, { type: 'location', orderId, lat, lng, ts: now }),
        this.hub.remember(orderId, lat, lng, now),
      ]);
    }
    this.send(ws, { type: 'ack', persisted: result.persisted, tracking: Boolean(orderId) });
  }

  private async onSubscribe(ws: WebSocket, userId: string, role: Role, orderId: string) {
    if (role !== Role.CUSTOMER && role !== Role.ADMIN) return this.send(ws, { type: 'error', message: 'only customers can track an order' });
    const d = await this.prisma.delivery.findUnique({
      where: { orderId },
      select: { status: true, customerId: true, pickupLat: true, pickupLng: true, dropLat: true, dropLng: true, readyForPickup: true },
    });
    if (!d) return this.send(ws, { type: 'snapshot', orderId, delivery: null, driver: null }); // not created yet, client retries
    if (role === Role.CUSTOMER && d.customerId !== userId) return this.send(ws, { type: 'error', message: 'this is not your order' });

    await this.hub.join(trackingChannel(orderId), ws);
    const { customerId: _omit, ...delivery } = d;
    this.send(ws, { type: 'snapshot', orderId, delivery, driver: await this.hub.lastKnown(orderId) });
  }

  private send(ws: WebSocket, message: object) {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  }
}