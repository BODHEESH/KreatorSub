'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, errorText } from '@/lib/api';
import { Button } from './ui';

/** A form that shows server messages next to the fields they belong to. */
export function ApiForm({
  submit,
  button,
  children,
  tone,
  resetAfter,
}: {
  submit: (d: FormData) => Promise<unknown>;
  button: string;
  tone?: 'primary' | 'danger' | 'gold';
  resetAfter?: boolean;
  children: (errors: Record<string, string>) => ReactNode;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setErrors({});
    setMessage('');
    try {
      await submit(new FormData(form));
      if (resetAfter) form.reset();
    } catch (err) {
      const fields = err instanceof ApiError ? err.fields : {};
      setErrors(fields);
      const shown = Object.keys(fields).some((k) => form.elements.namedItem(k));
      if (!shown) setMessage(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {children(errors)}
      {message && (
        <p role="alert" className="text-sm text-heart">
          {message}
        </p>
      )}
      <Button type="submit" tone={tone} busy={busy} className="w-full sm:w-auto sm:min-w-32">
        {button}
      </Button>
    </form>
  );
}
export const str = (d: FormData, k: string) => String(d.get(k) ?? '');
