import { Card, HelpBox } from './ui';
import { haversineMeters, km } from '../lib/format';
import { useTracking, type Point } from '../lib/realtime';

const STATUS_TEXT: Record<string, string> = {
  PENDING: 'Waiting for a nearby driver to accept your delivery.',
  ACCEPTED: 'A driver accepted your order and is heading to the restaurant.',
  PICKED_UP: 'The driver picked up your order and is on the way to you.',
  DELIVERED: 'Delivered.',
  CANCELLED: 'The delivery was cancelled.',
};

/** Schematic map (not to scale): restaurant, your address, the driver and the last few positions. */
function Map({ pickup, drop, driver, trail }: { pickup: Point; drop: Point; driver: Point | null; trail: Point[] }) {
  const pts = [pickup, drop, ...(driver ? [driver] : []), ...trail];
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const minLng = Math.min(...lngs);
  const spanLat = Math.max(Math.max(...lats) - minLat, 0.002);
  const spanLng = Math.max(Math.max(...lngs) - minLng, 0.002);
  const W = 560;
  const H = 300;
  const x = (lng: number) => 40 + ((lng - minLng) / spanLng) * (W - 80);
  const y = (lat: number) => H - 40 - ((lat - minLat) / spanLat) * (H - 80);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded border bg-slate-50">
      {[1, 2, 3].map((i) => (
        <g key={i}>
          <line x1={(W / 4) * i} y1={0} x2={(W / 4) * i} y2={H} stroke="#e2e8f0" />
          <line x1={0} y1={(H / 4) * i} x2={W} y2={(H / 4) * i} stroke="#e2e8f0" />
        </g>
      ))}
      <line x1={x(pickup.lng)} y1={y(pickup.lat)} x2={x(drop.lng)} y2={y(drop.lat)} stroke="#94a3b8" strokeDasharray="6 6" />
      {trail.length > 1 && (
        <polyline fill="none" stroke="#2563eb" strokeWidth={3} points={trail.map((p) => `${x(p.lng)},${y(p.lat)}`).join(' ')} />
      )}
      <text x={x(pickup.lng)} y={y(pickup.lat)} fontSize={26} textAnchor="middle">🍽️</text>
      <text x={x(pickup.lng)} y={y(pickup.lat) + 18} fontSize={11} textAnchor="middle" fill="#334155">Restaurant</text>
      <text x={x(drop.lng)} y={y(drop.lat)} fontSize={26} textAnchor="middle">🏠</text>
      <text x={x(drop.lng)} y={y(drop.lat) + 18} fontSize={11} textAnchor="middle" fill="#334155">You</text>
      {driver && (
        <>
          <circle cx={x(driver.lng)} cy={y(driver.lat)} r={16} fill="#2563eb" opacity={0.15} />
          <text x={x(driver.lng)} y={y(driver.lat) + 8} fontSize={24} textAnchor="middle">🛵</text>
        </>
      )}
    </svg>
  );
}

export default function TrackingCard({ orderId }: { orderId: string }) {
  const t = useTracking(orderId);

  if (t.state !== 'open') {
    return <HelpBox title="Live tracking" tone="warn">Connecting to live tracking... (WebSocket: {t.state}). If this stays, the backend may be stopped.</HelpBox>;
  }
  if (t.error) return <HelpBox title="Live tracking" tone="bad">{t.error}</HelpBox>;
  if (t.waiting || !t.snapshot) {
    return <HelpBox title="Live tracking" tone="info">The delivery is being created. This takes a few seconds after the restaurant accepts the order.</HelpBox>;
  }

  const s = t.snapshot;
  const target = s.status === 'PICKED_UP' ? { lat: s.dropLat, lng: s.dropLng, label: 'to you' } : { lat: s.pickupLat, lng: s.pickupLng, label: 'to the restaurant' };
  const away = t.driver ? km(haversineMeters(t.driver.lat, t.driver.lng, target.lat, target.lng)) : null;

  return (
    <Card title="Live tracking">
      <p className="text-sm text-gray-700">{STATUS_TEXT[s.status] ?? s.status}</p>
      <p className="text-sm text-gray-600">
        {t.driver
          ? `Driver is ${away} ${target.label} (straight-line distance). Updated ${new Date(t.driver.ts).toLocaleTimeString()}.`
          : 'No live position yet. It appears when the driver sends their location.'}
      </p>
      <Map
        pickup={{ lat: s.pickupLat, lng: s.pickupLng, ts: 0 }}
        drop={{ lat: s.dropLat, lng: s.dropLng, ts: 0 }}
        driver={t.driver}
        trail={t.trail}
      />
    </Card>
  );
}