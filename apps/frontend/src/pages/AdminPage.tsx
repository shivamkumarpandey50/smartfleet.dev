import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import StatusBadge from '../components/StatusBadge';
import { errorMessage, get } from '../lib/api';
import { km, rupees, timeOf } from '../lib/format';
import type {
  AdminOrdersPage, AnalyticsSummary, KafkaTopicStat, NearbyDriver, OutboxSummary, PartnerList, ServiceHealth,
} from '../opsTypes';
import type { OrderStatus } from '../types';

type Tab = 'overview' | 'orders' | 'drivers' | 'events' | 'system';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'orders', label: 'Orders' },
  { id: 'drivers', label: 'Drivers' },
  { id: 'events', label: 'Events and Kafka' },
  { id: 'system', label: 'System' },
];
const STATUSES: OrderStatus[] = [
  'CREATED', 'CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED',
];
const POLL = 5000;
const th = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-500';
const td = 'px-3 py-2 text-sm';

function ErrorLine({ error }: { error: unknown }) {
  return error ? <p className="text-sm text-red-600">{errorMessage(error)}</p> : null;
}

function Stat({ label, value }: { label: string; value?: string | number }) {
  return (
    <div className="rounded bg-white p-4 shadow-sm">
      <p className="text-xs uppercase text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold">{value ?? '-'}</p>
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded bg-white shadow-sm">
      <table className="min-w-full divide-y divide-gray-200">
        <thead>
          <tr>{head.map((h) => <th key={h} className={th}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-gray-100">{children}</tbody>
      </table>
    </div>
  );
}

function Overview() {
  const analytics = useQuery({ queryKey: ['admin-analytics'], queryFn: () => get<AnalyticsSummary>('/admin/analytics', { days: 7 }), refetchInterval: POLL });
  const orders = useQuery({ queryKey: ['admin-orders-summary'], queryFn: () => get<AdminOrdersPage>('/admin/orders', { limit: 1 }), refetchInterval: POLL });
  const t = analytics.data?.totals;

  return (
    <div className="space-y-4">
      <ErrorLine error={analytics.error} />
      <p className="text-sm text-gray-500">Counters come from analytics-service (Kafka consumer), last 7 days, UTC.</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Orders created" value={t?.ordersCreated} />
        <Stat label="Orders confirmed" value={t?.ordersConfirmed} />
        <Stat label="Orders cancelled" value={t?.ordersCancelled} />
        <Stat label="Payments" value={t?.paymentsCompleted} />
        <Stat label="Revenue" value={t ? rupees(t.revenuePaise) : undefined} />
        <Stat label="Deliveries created" value={t?.deliveriesCreated} />
        <Stat label="Deliveries accepted" value={t?.deliveriesAccepted} />
        <Stat label="Deliveries delivered" value={t?.deliveriesDelivered} />
        <Stat label="Orders in database" value={orders.data?.total} />
      </div>

      <div>
        <h3 className="mb-2 font-medium">Orders by status (order-service database)</h3>
        <ErrorLine error={orders.error} />
        <div className="flex flex-wrap gap-2">
          {orders.data?.byStatus.map((s) => (
            <span key={s.status} className="flex items-center gap-2 rounded bg-white px-3 py-1 text-sm shadow-sm">
              <StatusBadge status={s.status} /> {s.count} · {rupees(s.totalPaise)}
            </span>
          ))}
        </div>
      </div>

      <div>
        <h3 className="mb-2 font-medium">Per day</h3>
        <Table head={['Day', 'Created', 'Confirmed', 'Cancelled', 'Payments', 'Revenue', 'Deliv. created', 'Deliv. accepted']}>
          {analytics.data?.days.map((d) => (
            <tr key={d.day}>
              <td className={td}>{d.day}</td>
              <td className={td}>{d.ordersCreated}</td>
              <td className={td}>{d.ordersConfirmed}</td>
              <td className={td}>{d.ordersCancelled}</td>
              <td className={td}>{d.paymentsCompleted}</td>
              <td className={td}>{rupees(d.revenuePaise)}</td>
              <td className={td}>{d.deliveriesCreated}</td>
              <td className={td}>{d.deliveriesAccepted}</td>
            </tr>
          ))}
        </Table>
      </div>
    </div>
  );
}

function Orders() {
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [offset, setOffset] = useState(0);
  const limit = 10;
  const q = useQuery({
    queryKey: ['admin-orders', status, offset],
    queryFn: () => get<AdminOrdersPage>('/admin/orders', { limit, offset, status: status || undefined }),
    refetchInterval: POLL,
    placeholderData: (prev) => prev,
  });
  const total = q.data?.total ?? 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <select className="rounded border px-2 py-1 text-sm" value={status} onChange={(e) => { setStatus(e.target.value as OrderStatus | ''); setOffset(0); }}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <span className="text-sm text-gray-500">{total} orders (offset pagination)</span>
      </div>
      <ErrorLine error={q.error} />
      <Table head={['Order', 'Restaurant', 'Status', 'Total', 'Payment', 'Created']}>
        {q.data?.items.map((o) => (
          <tr key={o.id}>
            <td className={td}>#{o.id.slice(0, 8)}</td>
            <td className={td}>{o.restaurantName}</td>
            <td className={td}><StatusBadge status={o.status} /></td>
            <td className={td}>{rupees(o.totalPaise)}</td>
            <td className={td}>{o.payment ? `${o.payment.status} (${o.payment.method})` : 'pending'}</td>
            <td className={td}>{new Date(o.createdAt).toLocaleString()}</td>
          </tr>
        ))}
      </Table>
      <div className="flex gap-2">
        <button className="rounded border px-3 py-1 text-sm disabled:opacity-40" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>Previous</button>
        <button className="rounded border px-3 py-1 text-sm disabled:opacity-40" disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}>Next</button>
      </div>
    </div>
  );
}

function Drivers() {
  const list = useQuery({ queryKey: ['admin-drivers'], queryFn: () => get<PartnerList>('/admin/drivers', { limit: 50 }), refetchInterval: POLL });
  const [form, setForm] = useState({ lat: '28.4595', lng: '77.0266', radiusKm: '5' });
  const [submitted, setSubmitted] = useState<typeof form | null>(null);
  const nearby = useQuery({
    queryKey: ['admin-nearby', submitted],
    queryFn: () => get<NearbyDriver[]>('/admin/drivers/nearby', submitted ?? undefined),
    enabled: submitted !== null,
  });
  const input = 'w-28 rounded border px-2 py-1 text-sm';

  return (
    <div className="space-y-4">
      <ErrorLine error={list.error} />
      <Table head={['Partner (user id)', 'Status', 'Rating', 'Active', 'Last snapshot']}>
        {list.data?.items.map((p) => (
          <tr key={p.id}>
            <td className={td}>{p.userId.slice(0, 12)}</td>
            <td className={td}>{p.status}</td>
            <td className={td}>{p.rating}</td>
            <td className={td}>{p.activeDeliveries}</td>
            <td className={td}>{p.locationUpdatedAt ? timeOf(p.locationUpdatedAt) : '-'}</td>
          </tr>
        ))}
      </Table>

      <div className="space-y-2 rounded bg-white p-4 shadow-sm">
        <h3 className="font-medium">Nearby available drivers (PostGIS ST_DWithin)</h3>
        <div className="flex flex-wrap items-center gap-2">
          <input className={input} value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} placeholder="Latitude" />
          <input className={input} value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} placeholder="Longitude" />
          <input className={input} value={form.radiusKm} onChange={(e) => setForm({ ...form, radiusKm: e.target.value })} placeholder="Radius km" />
          <button className="rounded bg-gray-900 px-3 py-1 text-sm text-white" onClick={() => setSubmitted({ ...form })}>Search</button>
        </div>
        <ErrorLine error={nearby.error} />
        {nearby.data && nearby.data.length === 0 && <p className="text-sm text-gray-500">No available drivers in range.</p>}
        {nearby.data && nearby.data.length > 0 && (
          <Table head={['Partner (user id)', 'Distance', 'Rating', 'Active']}>
            {nearby.data.map((d) => (
              <tr key={d.id}>
                <td className={td}>{d.userId.slice(0, 12)}</td>
                <td className={td}>{km(d.distanceMeters)}</td>
                <td className={td}>{d.rating}</td>
                <td className={td}>{d.activeDeliveries}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </div>
  );
}

function Events() {
  const outbox = useQuery({ queryKey: ['admin-outbox'], queryFn: () => get<OutboxSummary>('/admin/orders/events'), refetchInterval: POLL });
  const kafka = useQuery({ queryKey: ['admin-kafka'], queryFn: () => get<KafkaTopicStat[]>('/admin/analytics/kafka'), refetchInterval: POLL, retry: false });
  const pending = outbox.data?.unpublished;

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h3 className="font-medium">Outbox of order-service</h3>
        <p className="text-sm">
          Unpublished rows:{' '}
          <b className={pending && pending > 0 ? 'text-red-600' : 'text-green-700'}>{pending ?? '-'}</b>
          <span className="ml-2 text-gray-500">(above 0 means Kafka is unreachable or the relay is behind; they publish automatically)</span>
        </p>
        <ErrorLine error={outbox.error} />
        <Table head={['Topic', 'Order (key)', 'Created', 'Published']}>
          {outbox.data?.events.map((e) => (
            <tr key={e.id}>
              <td className={td}>{e.topic}</td>
              <td className={td}>#{e.key.slice(0, 8)}</td>
              <td className={td}>{timeOf(e.createdAt)}</td>
              <td className={td}>{e.publishedAt ? <span className="text-green-700">yes {timeOf(e.publishedAt)}</span> : <span className="text-red-600">waiting</span>}</td>
            </tr>
          ))}
        </Table>
      </section>

      <section className="space-y-2">
        <h3 className="font-medium">Kafka topics (messages currently stored)</h3>
        <ErrorLine error={kafka.error} />
        <Table head={['Topic', 'Messages', 'Dead-letter messages']}>
          {kafka.data?.map((t) => (
            <tr key={t.topic}>
              <td className={td}>{t.topic}</td>
              <td className={td}>{t.messages}</td>
              <td className={`${td} ${t.dlqMessages > 0 ? 'font-semibold text-red-600' : ''}`}>{t.dlqMessages}</td>
            </tr>
          ))}
        </Table>
        <p className="text-xs text-gray-500">Dead-letter messages need a human: inspect with the Kafka console consumer (see LOCAL-SETUP.md section 9.4).</p>
      </section>
    </div>
  );
}

function System() {
  const q = useQuery({ queryKey: ['admin-system'], queryFn: () => get<ServiceHealth[]>('/admin/system/health'), refetchInterval: POLL });
  return (
    <div className="space-y-3">
      <ErrorLine error={q.error} />
      <Table head={['Service', 'State', 'Latency', 'Details']}>
        {q.data?.map((s) => (
          <tr key={s.service}>
            <td className={td}>{s.service}</td>
            <td className={td}>{s.up ? <span className="text-green-700">UP</span> : <span className="font-semibold text-red-600">DOWN</span>}</td>
            <td className={td}>{s.latencyMs} ms</td>
            <td className={td}>
              {s.error ??
                Object.entries(s.details ?? {})
                  .filter(([k]) => k !== 'service')
                  .map(([k, v]) => `${k}: ${String(v)}`)
                  .join(' · ')}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

export default function AdminPage() {
  const [tab, setTab] = useState<Tab>('overview');
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Admin</h1>
      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={`rounded px-3 py-1 text-sm ${tab === t.id ? 'bg-gray-900 text-white' : 'border bg-white'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'orders' && <Orders />}
      {tab === 'drivers' && <Drivers />}
      {tab === 'events' && <Events />}
      {tab === 'system' && <System />}
    </div>
  );
}