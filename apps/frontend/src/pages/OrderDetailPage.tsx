import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import StatusBadge from '../components/StatusBadge';
import TrackingCard from '../components/TrackingCard';
import { Card, HelpBox, PageHeader, Stepper } from '../components/ui';
import { errorMessage, get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { rupees } from '../lib/format';
import type { Order, OrderStatus } from '../types';

const STEPS = ['Order placed', 'Paid', 'Restaurant accepted', 'Preparing', 'Ready for pickup', 'On the way', 'Delivered'];

function activeStep(status: OrderStatus, paid: boolean): number {
  switch (status) {
    case 'CREATED': return paid ? 2 : 1;
    case 'CONFIRMED':
    case 'PREPARING': return 3;
    case 'READY_FOR_PICKUP':
    case 'PICKED_UP':
    case 'OUT_FOR_DELIVERY': return 5;
    case 'DELIVERED': return STEPS.length;
    default: return -1;
  }
}

const HINT: Record<OrderStatus, string> = {
  CREATED: 'Waiting for the restaurant to accept your order.',
  CONFIRMED: 'The restaurant accepted your order and will start preparing it.',
  PREPARING: 'The restaurant is preparing your food.',
  READY_FOR_PICKUP: 'Your food is ready. A driver picks it up next.',
  PICKED_UP: 'The driver has your food.',
  OUT_FOR_DELIVERY: 'The driver is on the way to you.',
  DELIVERED: 'Delivered. Enjoy your meal!',
  CANCELLED: 'This order was cancelled.',
};

const TRACKABLE: OrderStatus[] = ['CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'OUT_FOR_DELIVERY'];

export default function OrderDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['order', id], queryFn: () => get<Order>(`/orders/${id}`), refetchInterval: 5000 });

  const cancel = useMutation({
    mutationFn: () => post<Order>(`/orders/${id}/cancel`, { reason: 'Cancelled by customer' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['order', id] }),
  });

  if (q.isLoading) return <p>Loading...</p>;
  if (q.isError) return <HelpBox title="Could not load the order" tone="bad">{errorMessage(q.error)}</HelpBox>;
  if (!q.data) return <p>Order not found.</p>;
  const o = q.data;
  const cancellable = user?.role === 'CUSTOMER' && (o.status === 'CREATED' || o.status === 'CONFIRMED');
  const trackable = user?.role === 'CUSTOMER' && TRACKABLE.includes(o.status);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <PageHeader title={o.restaurantName} subtitle={`Order #${o.id.slice(0, 8)} · deliver to ${o.deliveryAddress}`} />
        <StatusBadge status={o.status} />
      </div>

      {o.status === 'CANCELLED' ? (
        <HelpBox title="Cancelled" tone="bad">{HINT.CANCELLED}</HelpBox>
      ) : (
        <Card>
          <Stepper steps={STEPS} current={activeStep(o.status, Boolean(o.payment))} />
          <p className="text-sm text-gray-700">{HINT[o.status]}</p>
        </Card>
      )}

      {trackable && <TrackingCard orderId={o.id} />}

      <Card title="Items">
        {o.items.map((i) => (
          <div key={i.id} className="flex justify-between text-sm"><span>{i.quantity} × {i.name}</span><span>{rupees(i.unitPricePaise * i.quantity)}</span></div>
        ))}
        <hr />
        <div className="flex justify-between text-sm"><span>Delivery</span><span>{rupees(o.deliveryFeePaise)}</span></div>
        <div className="flex justify-between font-semibold"><span>Total</span><span>{rupees(o.totalPaise)}</span></div>
        <p className="text-xs text-gray-500">Payment: {o.payment ? `${o.payment.status} via ${o.payment.method}` : 'pending'}</p>
      </Card>

      <Card title="History">
        <ol className="space-y-1 text-sm">
          {o.history?.map((h) => (
            <li key={h.id}>
              {new Date(h.createdAt).toLocaleTimeString()} · <b>{h.toStatus.replaceAll('_', ' ')}</b>{' '}
              <span className="text-gray-500">by {h.actorRole === 'SYSTEM' ? 'the delivery system' : h.actorRole}{h.note ? ` (${h.note})` : ''}</span>
            </li>
          ))}
        </ol>
      </Card>

      {cancellable && (
        <button disabled={cancel.isPending} onClick={() => cancel.mutate()} className="rounded border border-red-600 px-4 py-2 text-red-700 disabled:opacity-50">
          Cancel order
        </button>
      )}
      {cancel.isError && <p className="text-sm text-red-600">{errorMessage(cancel.error)}</p>}
    </div>
  );
}