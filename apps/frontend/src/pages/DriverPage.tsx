import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, HelpBox, PageHeader } from '../components/ui';
import { errorMessage, get, patch, post } from '../lib/api';
import { haversineMeters, km, timeOf } from '../lib/format';
import { useDriverSocket } from '../lib/realtime';
import type { Delivery, Partner } from '../opsTypes';

const errorCode = (e: unknown) =>
  axios.isAxiosError(e) ? ((e.response?.data as { errorCode?: string } | undefined)?.errorCode ?? '') : '';

const STATUS_STYLE: Record<Partner['status'], string> = {
  OFFLINE: 'bg-gray-200 text-gray-800',
  AVAILABLE: 'bg-green-100 text-green-800',
  BUSY: 'bg-amber-100 text-amber-800',
};

export default function DriverPage() {
  const qc = useQueryClient();
  const [lat, setLat] = useState('28.4600');
  const [lng, setLng] = useState('77.0270');
  const [simulate, setSimulate] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const pos = useRef({ lat: 28.46, lng: 77.027 });

  useEffect(() => {
    const la = Number(lat);
    const ln = Number(lng);
    if (lat !== '' && lng !== '' && Number.isFinite(la) && Number.isFinite(ln)) pos.current = { lat: la, lng: ln };
  }, [lat, lng]);

  const partner = useQuery({ queryKey: ['partner-me'], queryFn: () => get<Partner | null>('/deliveries/partners/me'), refetchInterval: 5000 });
  const status = partner.data?.status ?? 'OFFLINE';
  const available = useQuery({
    queryKey: ['deliveries-available'],
    queryFn: () => get<Delivery[]>('/deliveries/available'),
    refetchInterval: 3000,
    enabled: status === 'AVAILABLE',
  });
  const mine = useQuery({ queryKey: ['deliveries-mine'], queryFn: () => get<Delivery[]>('/deliveries/mine'), refetchInterval: 3000 });
  const active = mine.data?.find((d) => d.status === 'ACCEPTED' || d.status === 'PICKED_UP');
  const history = (mine.data ?? []).filter((d) => d !== active);

  const { state: wsState, sendLocation, lastAck, error: wsError } = useDriverSocket(status !== 'OFFLINE');

  // Where the driver should go next
  const tLat = active ? (active.status === 'PICKED_UP' ? active.dropLat : active.pickupLat) : undefined;
  const tLng = active ? (active.status === 'PICKED_UP' ? active.dropLng : active.pickupLng) : undefined;
  const targetName = active?.status === 'PICKED_UP' ? 'the customer' : 'the restaurant';
  const distance =
    tLat !== undefined && tLng !== undefined && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))
      ? haversineMeters(Number(lat), Number(lng), tLat, tLng)
      : null;

  // Simulator: move about 120 m every 2 seconds toward the target and send the position like a real phone would.
  useEffect(() => {
    if (!simulate || tLat === undefined || tLng === undefined) return;
    const timer = window.setInterval(() => {
      const here = pos.current;
      const dist = haversineMeters(here.lat, here.lng, tLat, tLng);
      const f = dist === 0 ? 0 : Math.min(dist, 120) / dist;
      const jitter = dist > 150 ? (Math.random() - 0.5) * 0.00002 : 0;
      const next = { lat: here.lat + (tLat - here.lat) * f + jitter, lng: here.lng + (tLng - here.lng) * f + jitter };
      pos.current = next;
      setLat(next.lat.toFixed(6));
      setLng(next.lng.toFixed(6));
      sendLocation(next.lat, next.lng);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [simulate, tLat, tLng, sendLocation]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['partner-me'] });
    void qc.invalidateQueries({ queryKey: ['deliveries-available'] });
    void qc.invalidateQueries({ queryKey: ['deliveries-mine'] });
  };
  const fail = (prefix: string) => (e: unknown) => {
    setMessage({ ok: false, text: `${prefix}: ${errorCode(e)} ${errorMessage(e)}` });
    refresh();
  };

  const setStatus = useMutation({
    mutationFn: (next: 'AVAILABLE' | 'OFFLINE') =>
      patch<Partner & { newOffers?: number }>(
        '/deliveries/partners/me/status',
        next === 'AVAILABLE' ? { status: next, lat: Number(lat), lng: Number(lng) } : { status: next },
      ),
    onSuccess: (p) => {
      setMessage({ ok: true, text: `You are ${p.status}. ${p.newOffers ? `${p.newOffers} new offer(s) received.` : 'No new offers from this position.'}` });
      if (p.status === 'OFFLINE') setSimulate(false);
      refresh();
    },
    onError: fail('Status change failed'),
  });
  const ping = useMutation({
    mutationFn: () => post<{ persisted: boolean }>('/deliveries/partners/me/location', { lat: Number(lat), lng: Number(lng) }),
    onSuccess: () => setMessage({ ok: true, text: 'Location sent over HTTP.' }),
    onError: fail('Ping failed'),
  });
  const accept = useMutation({
    mutationFn: (id: string) => post<Delivery>(`/deliveries/${id}/accept`, {}),
    onSuccess: (d) => {
      setMessage({ ok: true, text: `You got order #${d.orderId.slice(0, 8)}. Drive to the restaurant (tip: tick "Simulate driving").` });
      refresh();
    },
    onError: fail('Accept failed'),
  });
  const pickup = useMutation({
    mutationFn: (id: string) => post<Delivery>(`/deliveries/${id}/pickup`, {}),
    onSuccess: (d) => {
      setMessage({ ok: true, text: `Picked up order #${d.orderId.slice(0, 8)}. Now drive to the customer.` });
      refresh();
    },
    onError: fail('Pick up failed'),
  });
  const complete = useMutation({
    mutationFn: (id: string) => post<Delivery>(`/deliveries/${id}/complete`, {}),
    onSuccess: (d) => {
      setMessage({ ok: true, text: `Delivered order #${d.orderId.slice(0, 8)}. You are available again.` });
      setSimulate(false);
      refresh();
    },
    onError: fail('Complete failed'),
  });

  function fillFromBrowser() {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLat(p.coords.latitude.toFixed(5));
        setLng(p.coords.longitude.toFixed(5));
      },
      () => alert('Location permission denied. Type coordinates instead.'),
    );
  }
  function sendNow() {
    if (wsState === 'open') sendLocation(Number(lat), Number(lng));
    else ping.mutate();
  }

  const input = 'w-32 rounded border px-2 py-1 text-sm';
  const btn = 'rounded border bg-white px-3 py-1 text-sm disabled:opacity-40';
  const primary = 'rounded bg-gray-900 px-3 py-1 text-sm text-white disabled:opacity-40';
  const busy = accept.isPending || pickup.isPending || complete.isPending;

  let help: { title: string; text: string; tone: 'info' | 'warn' | 'ok' };
  if (status === 'OFFLINE') help = { title: 'Step 1: go online', text: 'Check your position below (the default is near the Spice Route restaurant), then press "Go online".', tone: 'info' };
  else if (!active && (available.data?.length ?? 0) === 0) help = { title: 'Step 2: waiting for offers', text: 'You get an offer when a restaurant accepts an order within 5 km of your position. If you are far from the restaurants, change your position and press "Update position and look for offers".', tone: 'warn' };
  else if (!active) help = { title: 'Step 3: accept a delivery', text: 'Press Accept on an offer. If two drivers press at the same moment, only one wins (Redis lock plus a database guard).', tone: 'ok' };
  else if (active.status === 'ACCEPTED') help = { title: 'Step 4: pick up the food', text: 'Drive to the restaurant, then press "Pick up" once the restaurant marked the order ready. Customers see you moving live.', tone: 'info' };
  else help = { title: 'Step 5: deliver', text: 'Drive to the customer, then press "Complete delivery".', tone: 'info' };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <PageHeader title="Driver" subtitle="Receive offers, deliver orders, and share your live location." />
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[status]}`}>{status}</span>
        {partner.data && <span className="text-xs text-gray-500">rating {partner.data.rating} · active deliveries {partner.data.activeDeliveries}</span>}
      </div>

      <HelpBox title={help.title} tone={help.tone}>{help.text}</HelpBox>
      {message && <HelpBox title={message.ok ? 'Done' : 'Something did not work'} tone={message.ok ? 'ok' : 'bad'}>{message.text}</HelpBox>}

      <Card title="Your position and status">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-gray-500">Latitude <input className={input} value={lat} onChange={(e) => setLat(e.target.value)} /></label>
          <label className="text-xs text-gray-500">Longitude <input className={input} value={lng} onChange={(e) => setLng(e.target.value)} /></label>
          <button className={btn} onClick={fillFromBrowser}>Use my location</button>
        </div>
        <div className="flex flex-wrap gap-2">
          {status === 'OFFLINE' && <button className={primary} disabled={setStatus.isPending} onClick={() => setStatus.mutate('AVAILABLE')}>Go online</button>}
          {status === 'AVAILABLE' && <button className={primary} disabled={setStatus.isPending} onClick={() => setStatus.mutate('AVAILABLE')}>Update position and look for offers</button>}
          {status === 'AVAILABLE' && <button className={btn} disabled={setStatus.isPending} onClick={() => setStatus.mutate('OFFLINE')}>Go offline</button>}
          {status !== 'OFFLINE' && <button className={btn} onClick={sendNow}>Send my location now</button>}
        </div>
        <p className="text-xs text-gray-500">
          Live connection: {wsState === 'open' ? 'connected (WebSocket)' : wsState === 'connecting' ? 'connecting...' : 'not connected, using HTTP'}
          {lastAck ? ` · last ping ${lastAck.tracking ? 'is visible to the customer' : 'saved (no active delivery to share it with)'}${lastAck.persisted ? ', snapshot stored in PostgreSQL' : ''}` : ''}
          {wsError ? ` · ${wsError}` : ''}
        </p>
      </Card>

      {status === 'AVAILABLE' && (
        <Card title="Offers for you">
          {available.data?.length === 0 && <p className="text-sm text-gray-500">No offers right now.</p>}
          {available.data?.map((d) => {
            const offer = d.offers?.[0];
            return (
              <div key={d.id} className="flex items-center justify-between rounded border p-3">
                <div className="text-sm">
                  <p className="font-medium">Order #{d.orderId.slice(0, 8)} · created {timeOf(d.createdAt)}</p>
                  <p className="text-gray-600">
                    {offer ? `Your offer rank: ${offer.rank} · ` : ''}
                    you to restaurant {km(haversineMeters(Number(lat), Number(lng), d.pickupLat, d.pickupLng))} · restaurant to customer {km(haversineMeters(d.pickupLat, d.pickupLng, d.dropLat, d.dropLng))}
                  </p>
                </div>
                <button className={primary} disabled={busy} onClick={() => accept.mutate(d.id)}>Accept</button>
              </div>
            );
          })}
        </Card>
      )}

      {active && (
        <Card title={`Active delivery · order #${active.orderId.slice(0, 8)} · ${active.status.replace('_', ' ')}`}>
          <p className="text-sm text-gray-700">
            {distance !== null ? `You are ${km(distance)} from ${targetName}. ` : ''}
            {active.status === 'ACCEPTED' && (active.readyForPickup ? 'The restaurant says the order is ready.' : 'The restaurant has not marked the order ready yet; the server double-checks when you press Pick up.')}
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={simulate} onChange={(e) => setSimulate(e.target.checked)} />
            Simulate driving toward {targetName} (about 120 m every 2 seconds, sent over WebSocket)
          </label>
          <div className="flex gap-2">
            {active.status === 'ACCEPTED' && <button className={primary} disabled={busy} onClick={() => pickup.mutate(active.id)}>Pick up</button>}
            {active.status === 'PICKED_UP' && <button className={primary} disabled={busy} onClick={() => complete.mutate(active.id)}>Complete delivery</button>}
          </div>
        </Card>
      )}

      <Card title="Past deliveries">
        {history.length === 0 && <p className="text-sm text-gray-500">None yet.</p>}
        {history.map((d) => (
          <div key={d.id} className="flex items-center justify-between text-sm">
            <span>Order #{d.orderId.slice(0, 8)}{d.deliveredAt ? ` · delivered ${timeOf(d.deliveredAt)}` : ''}</span>
            <span className="rounded bg-gray-100 px-2 py-0.5 text-xs">{d.status}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}