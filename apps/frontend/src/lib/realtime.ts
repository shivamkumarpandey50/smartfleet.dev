import { useCallback, useEffect, useRef, useState } from 'react';
import { authStorage } from './api';

export type Msg = { type: string } & Record<string, unknown>;
export type SendFn = (o: object) => void;
export type SocketState = 'connecting' | 'open' | 'closed';

const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`;
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v));

/**
 * One WebSocket per component: connect, send {type:'auth', token} as the FIRST message, then report 'open'
 * after the server answers {type:'ready'}. Reconnects with backoff. HTTP polling elsewhere keeps the token fresh.
 */
export function useAuthedSocket(enabled: boolean, onReady: (send: SendFn) => void, onMessage: (m: Msg) => void) {
  const [state, setState] = useState<SocketState>('closed');
  const wsRef = useRef<WebSocket | null>(null);
  const handlers = useRef({ onReady, onMessage });
  useEffect(() => {
    handlers.current = { onReady, onMessage };
  });

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let attempt = 0;
    let timer: number | undefined;

    const connect = () => {
      setState('connecting');
      const ws = new WebSocket(wsUrl());
      wsRef.current = ws;
      const send: SendFn = (o) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o));
      };
      ws.onopen = () => {
        const auth = authStorage.get();
        if (!auth) return ws.close();
        send({ type: 'auth', token: auth.accessToken });
      };
      ws.onmessage = (ev) => {
        let msg: Msg;
        try {
          msg = JSON.parse(String(ev.data)) as Msg;
        } catch {
          return;
        }
        if (msg.type === 'ready') {
          attempt = 0;
          setState('open');
          handlers.current.onReady(send);
          return;
        }
        handlers.current.onMessage(msg);
      };
      ws.onclose = () => {
        setState('closed');
        if (stopped) return;
        attempt += 1;
        timer = window.setTimeout(connect, Math.min(1000 * 2 ** attempt, 15000));
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [enabled]);

  const send = useCallback<SendFn>((o) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o));
  }, []);

  return { state, send };
}

export interface Point {
  lat: number;
  lng: number;
  ts: number;
}
export interface TrackSnapshot {
  status: string;
  pickupLat: number;
  pickupLng: number;
  dropLat: number;
  dropLng: number;
  readyForPickup: boolean;
}

/** Customer side: follow the delivery of one order. */
export function useTracking(orderId: string) {
  const [snapshot, setSnapshot] = useState<TrackSnapshot | null>(null);
  const [waiting, setWaiting] = useState(true);
  const [driver, setDriver] = useState<Point | null>(null);
  const [trail, setTrail] = useState<Point[]>([]);
  const [error, setError] = useState('');

  const { state, send } = useAuthedSocket(
    true,
    (sendFn) => sendFn({ type: 'subscribe', orderId }),
    (msg) => {
      switch (msg.type) {
        case 'snapshot': {
          const d = msg.delivery as TrackSnapshot | null;
          setSnapshot(d);
          setWaiting(d === null);
          const drv = msg.driver as Point | null;
          if (drv) {
            setDriver(drv);
            setTrail([drv]);
          }
          break;
        }
        case 'location': {
          const p: Point = { lat: num(msg.lat), lng: num(msg.lng), ts: num(msg.ts) };
          setDriver(p);
          setTrail((t) => [...t.slice(-39), p]);
          break;
        }
        case 'status':
          setSnapshot((s) => (s ? { ...s, status: String(msg.status) } : s));
          break;
        case 'error':
          setError(String(msg.message));
          break;
      }
    },
  );

  // The delivery is created a moment after the restaurant accepts: keep asking until it exists.
  useEffect(() => {
    if (state !== 'open' || !waiting) return;
    const t = window.setInterval(() => send({ type: 'subscribe', orderId }), 4000);
    return () => window.clearInterval(t);
  }, [state, waiting, orderId, send]);

  return { state, snapshot, waiting, driver, trail, error };
}

/** Driver side: send location pings over the WebSocket. */
export function useDriverSocket(enabled: boolean) {
  const [lastAck, setLastAck] = useState<{ persisted: boolean; tracking: boolean } | null>(null);
  const [error, setError] = useState('');
  const { state, send } = useAuthedSocket(
    enabled,
    () => setError(''),
    (msg) => {
      if (msg.type === 'ack') setLastAck({ persisted: Boolean(msg.persisted), tracking: Boolean(msg.tracking) });
      if (msg.type === 'error') setError(String(msg.message));
    },
  );
  const sendLocation = useCallback((lat: number, lng: number) => send({ type: 'location', lat, lng }), [send]);
  return { state, lastAck, error, sendLocation };
}