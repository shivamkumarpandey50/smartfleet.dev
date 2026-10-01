import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useCart } from '../lib/cart';
import { rupees } from '../lib/format';
import type { Menu, Restaurant } from '../types';

export default function RestaurantPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const cart = useCart();
  const nav = useNavigate();

  const restaurant = useQuery({ queryKey: ['restaurant', id], queryFn: () => get<Restaurant>(`/restaurants/${id}`) });
  const menus = useQuery({ queryKey: ['menu', id], queryFn: () => get<Menu[]>(`/restaurants/${id}/menu`) });

  if (restaurant.isLoading || menus.isLoading) return <p>Loading...</p>;
  if (!restaurant.data) return <p>Restaurant not found.</p>;
  const r = restaurant.data;

  function addToCart(item: Menu['items'][number]) {
    if (!user) return nav('/login');
    if (user.role !== 'CUSTOMER') return alert('Only customers can order');
    cart.add(r, item);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">{r.name}</h1>
        <p className="text-gray-600">{r.description} · {r.address}</p>
        {!r.isOpen && <p className="text-red-700">Currently closed</p>}
      </div>
      {menus.data?.map((menu) => (
        <section key={menu.id} className="space-y-2">
          <h2 className="font-medium">{menu.name}</h2>
          {menu.items.map((item) => (
            <div key={item.id} className="flex items-center justify-between rounded bg-white p-3 shadow-sm">
              <div>
                <p className="font-medium">{item.isVeg ? '🟢' : '🔴'} {item.name}</p>
                <p className="text-sm text-gray-600">{rupees(item.pricePaise)}</p>
              </div>
              <button
                disabled={!item.isAvailable || !r.isOpen}
                onClick={() => addToCart(item)}
                className="rounded bg-gray-900 px-3 py-1 text-sm text-white disabled:opacity-40"
              >
                {item.isAvailable ? 'Add' : 'Unavailable'}
              </button>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}