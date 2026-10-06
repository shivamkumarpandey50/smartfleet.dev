import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Role } from '../types';

const HOME: Record<Role, string> = {
  CUSTOMER: '/',
  RESTAURANT_ADMIN: '/dashboard',
  DELIVERY_PARTNER: '/driver',
  ADMIN: '/admin',
};

export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { login, register } = useAuth();
  const nav = useNavigate();
  const [form, setForm] = useState({ email: '', password: '', fullName: '', role: 'CUSTOMER' as Role });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const user = mode === 'login' ? await login(form.email, form.password) : await register(form);
      nav(HOME[user.role]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const input = 'w-full rounded border px-3 py-2';
  return (
    <form onSubmit={submit} className="mx-auto max-w-sm space-y-3 rounded bg-white p-6 shadow">
      <h1 className="text-xl font-semibold">{mode === 'login' ? 'Login' : 'Create account'}</h1>
      {mode === 'register' && (
        <>
          <input className={input} placeholder="Full name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
          <select className={input} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            <option value="CUSTOMER">Customer</option>
            <option value="RESTAURANT_ADMIN">Restaurant owner</option>
            <option value="DELIVERY_PARTNER">Delivery partner</option>
          </select>
        </>
      )}
      <input className={input} type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
      <input className={input} type="password" placeholder="Password (min 8)" minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button disabled={busy} className="w-full rounded bg-gray-900 py-2 text-white disabled:opacity-50">{busy ? '...' : mode === 'login' ? 'Login' : 'Register'}</button>
      <p className="text-sm text-gray-600">
        {mode === 'login' ? <>No account? <Link className="underline" to="/register">Register</Link></> : <>Have an account? <Link className="underline" to="/login">Login</Link></>}
      </p>
    </form>
  );
}