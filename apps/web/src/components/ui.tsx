'use client';
import { X } from 'lucide-react';
import Link from 'next/link';
import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { errorText } from '@/lib/api';

const TONES = {
  primary: 'bg-white text-black hover:bg-white/85',
  gold: 'bg-marigold text-black hover:brightness-110',
  quiet: 'bg-raised2 text-white hover:bg-line',
  outline: 'border border-white/70 text-white hover:bg-white/10',
  danger: 'bg-heart/15 text-heart hover:bg-heart/25',
};
type Tone = keyof typeof TONES;
const base =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50';

export function Button({
  tone = 'primary',
  className = '',
  busy,
  children,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; busy?: boolean }) {
  return (
    <button
      type="button"
      {...p}
      disabled={p.disabled || busy}
      aria-busy={busy}
      className={`${base} ${TONES[tone]} ${className}`}
    >
      {children}
    </button>
  );
}
export function ButtonLink({
  tone = 'primary',
  className = '',
  href,
  children,
}: {
  tone?: Tone;
  className?: string;
  href: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={`${base} ${TONES[tone]} ${className}`}>
      {children}
    </Link>
  );
}

export function Avatar({ src, name, size = 32 }: { src: string | null; name: string; size?: number }) {
  if (src)
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  const hue = [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.42, background: `hsl(${hue} 45% 34%)` }}
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="grid place-items-center p-8">
      <span className="h-7 w-7 animate-spin rounded-full border-2 border-white/25 border-t-white" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-sm px-6 py-14 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {children && <div className="mt-2 space-y-4 text-sm text-dim">{children}</div>}
    </div>
  );
}
export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-sm px-6 py-14 text-center">
      <p className="font-semibold">{errorText(error)}</p>
      {retry && (
        <Button tone="quiet" className="mt-4" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}
/** Loading, error and data for one query. */
export function Loaded<T>({
  q,
  children,
}: {
  q: { data?: T; error: unknown; isPending: boolean; refetch: () => unknown };
  children: (d: T) => ReactNode;
}) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error) return <Problem error={q.error} retry={() => void q.refetch()} />;
  return <Spinner />;
}

interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
}
export function Field({ label, hint, error, ...p }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={hint || error ? `${id}-n` : undefined}
        {...p}
      />
      {(error || hint) && (
        <p id={`${id}-n`} className={`mt-1.5 text-sm ${error ? 'text-heart' : 'text-dim'}`}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
export function Area({ label, hint, error, ...p }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      <textarea id={id} rows={3} aria-invalid={Boolean(error)} {...p} />
      {(error || hint) && (
        <p className={`mt-1.5 text-sm ${error ? 'text-heart' : 'text-dim'}`}>{error ?? hint}</p>
      )}
    </div>
  );
}
export function Pick({
  label,
  value,
  options,
  onChange,
  name,
}: {
  label: string;
  value?: string;
  name?: string;
  options: readonly (string | [string, string])[];
  onChange?: (v: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        name={name}
        {...(onChange ? { value, onChange: (e) => onChange(e.target.value) } : { defaultValue: value })}
      >
        {options.map((o) =>
          typeof o === 'string' ? (
            <option key={o}>{o}</option>
          ) : (
            <option key={o[0]} value={o[0]}>
              {o[1]}
            </option>
          ),
        )}
      </select>
    </div>
  );
}

/** Bottom sheet on phones, centred dialog on larger screens. Focus stays inside and returns on close. */
export function Sheet({
  title,
  onClose,
  children,
  side,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  side?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => (e.preventDefault(), onClose())}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.stopPropagation()}
      className={`rise fixed inset-x-0 bottom-0 top-auto m-0 mx-auto max-h-[80dvh] w-full max-w-md overflow-hidden rounded-t-2xl bg-raised p-0 text-white backdrop:bg-black/60 md:bottom-auto md:rounded-2xl ${side ? 'md:left-[calc(50%+17rem)] md:right-auto md:top-1/2 md:mx-0 md:h-[70dvh] md:w-96 md:-translate-y-1/2 md:backdrop:bg-transparent max-xl:md:left-auto max-xl:md:right-6' : 'md:top-1/2 md:-translate-y-1/2'}`}
    >
      <div className="flex max-h-[80dvh] flex-col md:h-full md:max-h-[80dvh]">
        <div className="flex items-center justify-between border-b border-line py-2 pl-4 pr-2">
          <h2 className="font-semibold">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="grid h-11 w-11 place-items-center"
          >
            <X size={22} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
      </div>
    </dialog>
  );
}

const STATUS_TONE: Record<string, string> = {
  ACTIVE: 'text-ok',
  APPROVED: 'text-ok',
  PUBLISHED: 'text-ok',
  CAPTURED: 'text-ok',
  PAID: 'text-ok',
  VERIFIED: 'text-ok',
  DONE: 'text-ok',
  FAILED: 'text-heart',
  REJECTED: 'text-heart',
  SUSPENDED: 'text-heart',
  DISPUTED: 'text-heart',
  EXPIRED: 'text-heart',
  PAST_DUE: 'text-heart',
  PENDING: 'text-marigold',
  PROCESSING: 'text-marigold',
  REQUESTED: 'text-marigold',
  UPLOADING: 'text-marigold',
};
export function Status({ value, label }: { value: string; label?: string }) {
  const text = label ?? value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ');
  return (
    <span className={`whitespace-nowrap text-sm font-medium ${STATUS_TONE[value] ?? 'text-dim'}`}>
      {text}
    </span>
  );
}
export function Table({ head, children, empty }: { head: string[]; children: ReactNode[]; empty: string }) {
  if (!children.length) return <Empty title={empty} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead>
          <tr className="border-b border-line text-dim">
            {head.map((h) => (
              <th key={h} className="py-2.5 pr-4 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_td]:py-3 [&_td]:pr-4 [&_td]:align-top [&_tr]:border-b [&_tr]:border-line/60">
          {children}
        </tbody>
      </table>
    </div>
  );
}
export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      {children}
    </div>
  );
}
