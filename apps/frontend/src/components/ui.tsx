import type { ReactNode } from 'react';

export function PageHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-4">
      <h1 className="text-2xl font-semibold text-gray-900">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-gray-600">{subtitle}</p>}
    </div>
  );
}

const TONES = {
  info: 'border-blue-200 bg-blue-50 text-blue-900',
  warn: 'border-amber-200 bg-amber-50 text-amber-900',
  ok: 'border-green-200 bg-green-50 text-green-900',
  bad: 'border-red-200 bg-red-50 text-red-900',
};

/** A short "what is happening / what to do next" box. */
export function HelpBox({ title, children, tone = 'info' }: { title: string; children: ReactNode; tone?: keyof typeof TONES }) {
  return (
    <div className={`rounded border p-3 text-sm ${TONES[tone]}`}>
      <p className="font-semibold">{title}</p>
      <div className="mt-1">{children}</div>
    </div>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="space-y-2 rounded bg-white p-4 shadow-sm">
      {title && <h2 className="font-medium text-gray-900">{title}</h2>}
      {children}
    </section>
  );
}

/** Steps before `current` are done, `current` is in progress, the rest are waiting. */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex flex-wrap gap-2">
      {steps.map((label, i) => {
        const done = i < current;
        const now = i === current;
        const style = done ? 'bg-green-100 text-green-800' : now ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500';
        return (
          <li key={label} className={`rounded-full px-3 py-1 text-xs font-medium ${style}`}>
            {done ? '✓ ' : `${i + 1}. `}
            {label}
          </li>
        );
      })}
    </ol>
  );
}