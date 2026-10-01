import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessage, post } from '../lib/api';
import { useCart } from '../lib/cart';
import { rupees } from '../lib/format';
import type { Order } from '../types';

const DELIVERY_FEE_PAISE = 4000; // display only; the server is the source of truth

export default function CheckoutPage() {
  const cart = useCart();
  const nav = useNavigate();
  // One key per checkout attempt: retries or double-clicks cannot create a second order.
  const idempotencyKey = useRef(crypto.randomUUID());
  const [address, setAddress] = useState('Sector 29, Gurugram');
  const [lat, setLat] = useState('28.4595');
  const [lng, setLng] = useState('77.0266');
  const [method, setMethod] = useState<'UPI' | 'CARD' | 'COD'>('UPI');

  const place = useMutation({
    mutationFn: async () => {
      const order = await post<Order>(
        '/orders',
        {
          items: cart.lines.map((l) => ({ menuItemId: l.item.id, quantity: l.quantity })),
          deliveryAddress: address,
          deliveryLat: Number(lat),
          deliveryLng: Number(lng),
        },
        { 'Idempotency-Key': idempotencyKey.current },
      );
      await post<Order>(`/orders/${order.id}/pay`, { method });
      return order;
    },
    onSuccess: (order) => {
      cart.clear();
      nav(`/orders/${order.id}`);
    },
  });

  if (cart.lines.length === 0) return <p>Your cart is empty. <Link className="underline" to="/">Browse restaurants</Link></p>;

  const input = 'w-full rounded border px-3 py-2';
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <section className="space-y-2">
        <h1 className="text-xl font-semibold">{cart.restaurant?.name}</h1>
        {cart.lines.map((l) => (
          <div key={l.item.id} className="flex items-center justify-between rounded bg-white p-3 shadow-sm">
            <span>{l.item.name}</span>
            <span className="flex items-center gap-2">
              <button className="rounded border px-2" onClick={() => cart.setQty(l.item.id, l.quantity - 1)}>-</button>
              {l.quantity}
              <button className="rounded border px-2" onClick={() => cart.setQty(l.item.id, l.quantity + 1)}>+</button>
              <span className="w-20 text-right">{rupees(l.item.pricePaise * l.quantity)}</span>
            </span>
          </div>
        ))}
        <p className="text-sm text-gray-600">Subtotal {rupees(cart.subtotalPaise)} + delivery {rupees(DELIVERY_FEE_PAISE)}</p>
        <p className="font-semibold">Total {rupees(cart.subtotalPaise + DELIVERY_FEE_PAISE)}</p>
      </section>
      <section className="space-y-3 rounded bg-white p-4 shadow">
        <input className={input} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Delivery address" />
        <div className="flex gap-2">
          <input className={input} value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Latitude" />
          <input className={input} value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Longitude" />
        </div>
        <select className={input} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
          <option value="UPI">UPI (simulated)</option>
          <option value="CARD">Card (simulated)</option>
          <option value="COD">Cash on delivery</option>
        </select>
        {place.isError && <p className="text-sm text-red-600">{errorMessage(place.error)}</p>}
        <button disabled={place.isPending} onClick={() => place.mutate()} className="w-full rounded bg-gray-900 py-2 text-white disabled:opacity-50">
          {place.isPending ? 'Placing order...' : 'Place order and pay'}
        </button>
      </section>
    </div>
  );
}