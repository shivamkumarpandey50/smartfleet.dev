import { useState } from 'react';
import axios from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, get, patch, post } from '../lib/api';
import { haversineMeters, km, timeOf } from '../lib/format';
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
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const partner = useQuery({
    queryKey: ['partner-me'],
    queryFn: () => get<Partner | null>('/deliveries/partners/me'),
    refetchInterval: 5000,
  });
  const status = partner.data?.status ?? 'OFFLINE';

  const available = useQuery({
    queryKey: ['deliveries-available'],
    queryFn: () => get<Delivery[]>('/deliveries/available'),
    refetchInterval: 3000,
    enabled: status === 'AVAILABLE',
  });
  const mine = useQuery({
    queryKey: ['deliveries-mine'],
    queryFn: () => get<Delivery[]>('/deliveries/mine'),
    refetchInterval: 3000,
  });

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
      setMessage({ ok: true, text: `You are now ${p.status}${p.newOffers ? `, ${p.newOffers} nearby delivery offer(s) received` : ''}` });
      refresh();
    },
    onError: fail('Status change failed'),
  });

  const ping = useMutation({
    mutationFn: () => post<{ accepted: boolean; persisted: boolean }>('/deliveries/partners/me/location', { lat: Number(lat), lng: Number(lng) }),
    onSuccess: (r) =>
      setMessage({ ok: true, text: `Ping accepted (Redis updated). PostgreSQL snapshot written: ${r.persisted ? 'yes' : 'no, throttled to once per 30 s'}` }),
    onError: fail('Ping failed'),
  });

  const accept = useMutation({
    mutationFn: (id: string) => post<Delivery>(`/deliveries/${id}/accept`, {}),
    onSuccess: (d) => {
      setMessage({ ok: true, text: `You got order #${d.orderId.slice(0, 8)}. Wait until the restaurant marks it ready, then pick it up.` });
      refresh();
    },
    onError: fail('Accept failed'),
  });

  const pickup = useMutation({
    mutationFn: (id: string) => post<Delivery>(`/deliveries/${id}/pickup`, {}),
    onSuccess: (d) => {
      setMessage({ ok: true, text: `Picked up order #${d.orderId.slice(0, 8)}. Now deliver it.` });
      refresh();
    },
    onError: fail('Pickup failed'),
  });

  const complete = useMutation({
    mutationFn: (id: string) => post<Delivery>(`/deliveries/${id}/complete`, {}),
    onSuccess: (d) => {
      setMessage({ ok: true, text: `Delivered order #${d.orderId.slice(0, 8)}. You are available again.` });
      refresh();
    },
    onError: fail('Complete failed'),
  });

  function useMyLocation() {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLat(p.coords.latitude.toFixed(5));
        setLng(p.coords.longitude.toFixed(5));
      },
      () => alert('Location permission denied. Type coordinates instead.'),
    );
  }

  const input = 'w-32 rounded border px-2 py-1 text-sm';
  const btn = 'rounded border px-3 py-1 text-sm disabled:opacity-40';
  const busy = accept.isPending || pickup.isPending || complete.isPending;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Driver</h1>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[status]}`}>{status}</span>
        {partner.data && <span className="text-xs text-gray-500">rating {partner.data.rating} · active deliveries {partner.data.activeDeliveries}</span>}
      </div>

      <section className="space-y-2 rounded bg-white p-4 shadow-sm">
        <h2 className="font-medium">Location and status</h2>
        <div className="flex flex-wrap items-center gap-2">
          <input className={input} value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Latitude" />
          <input className={input} value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Longitude" />
          <button className={btn} onClick={useMyLocation}>Use my location</button>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={btn} disabled={setStatus.isPending || status !== 'OFFLINE'} onClick={() => setStatus.mutate('AVAILABLE')}>Go online</button>
          <button className={btn} disabled={setStatus.isPending || status !== 'AVAILABLE'} onClick={() => setStatus.mutate('OFFLINE')}>Go offline</button>
          <button className={btn} disabled={ping.isPending || status === 'OFFLINE'} onClick={() => ping.mutate()}>Send location ping</button>
        </div>
        {message && <p className={`text-sm ${message.ok ? 'text-green-700' : 'text-red-600'}`}>{message.text}</p>}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Offers for you</h2>
        {status !== 'AVAILABLE' && <p className="text-sm text-gray-500">Go online to receive offers.</p>}
        {status === 'AVAILABLE' && available.data?.length === 0 && (
          <p className="text-sm text-gray-500">No offers yet. A delivery is offered to the best nearby drivers when the restaurant accepts an order.</p>
        )}
        {available.data?.map((d) => {
          const offer = d.offers?.[0];
          return (
            <div key={d.id} className="flex items-center justify-between rounded bg-white p-3 shadow-sm">
              <div className="text-sm">
                <p className="font-medium">Order #{d.orderId.slice(0, 8)} · created {timeOf(d.createdAt)}</p>
                <p className="text-gray-600">
                  {offer ? `Offer rank ${offer.rank} · ${km(offer.distanceMeters)} from the restaurant when offered · ` : ''}
                  you to pickup now: {km(haversineMeters(Number(lat), Number(lng), d.pickupLat, d.pickupLng))} · pickup to drop: {km(haversineMeters(d.pickupLat, d.pickupLng, d.dropLat, d.dropLng))}
                </p>
              </div>
              <button className="rounded bg-gray-900 px-3 py-1 text-sm text-white disabled:opacity-40" disabled={busy} onClick={() => accept.mutate(d.id)}>
                Accept
              </button>
            </div>
          );
        })}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">My deliveries</h2>
        {mine.data?.length === 0 && <p className="text-sm text-gray-500">None yet.</p>}
        {mine.data?.map((d) => (
          <div key={d.id} className="flex items-center justify-between rounded bg-white p-3 text-sm shadow-sm">
            <div>
              <p className="font-medium">Order #{d.orderId.slice(0, 8)} <span className="ml-1 rounded bg-gray-100 px-2 py-0.5 text-xs">{d.status}</span></p>
              {d.status === 'ACCEPTED' && (
                <p className={d.readyForPickup ? 'text-green-700' : 'text-amber-700'}>
                  {d.readyForPickup ? 'The order is ready, you can pick it up.' : 'Waiting for the restaurant to mark the order ready.'}
                </p>
              )}
              {d.status === 'DELIVERED' && d.deliveredAt && <p className="text-gray-500">Delivered at {timeOf(d.deliveredAt)}</p>}
            </div>
            <div className="flex gap-2">
              {d.status === 'ACCEPTED' && (
                <button className={btn} disabled={busy || !d.readyForPickup} onClick={() => pickup.mutate(d.id)}>Pick up</button>
              )}
              {d.status === 'PICKED_UP' && (
                <button className="rounded bg-gray-900 px-3 py-1 text-sm text-white disabled:opacity-40" disabled={busy} onClick={() => complete.mutate(d.id)}>
                  Complete delivery
                </button>
              )}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}