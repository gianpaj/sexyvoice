'use client';

import { useTranslations } from 'next-intl';
import { type FormEvent, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { Locale } from '@/lib/i18n/i18n-config';
import {
  ABUSE_REPORT_CATEGORIES,
  ABUSE_REPORT_LIMITS,
} from '@/lib/report-abuse';

type ReportError = 'invalid' | 'rateLimited' | 'unavailable';

export function ReportAbuseForm({ lang }: { lang: Locale }) {
  const t = useTranslations('reportAbuse');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ReportError>();
  const [reference, setReference] = useState<string>();
  const lastAttempt = useRef<{ details: string; reference: string }>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const report = {
      category: fields.get('category'),
      description: String(fields.get('description')).trim(),
      email: fields.get('email'),
      evidence: fields.get('evidence'),
      locale: lang,
    };
    setReference(undefined);
    setError(undefined);
    if (report.description.length < ABUSE_REPORT_LIMITS.descriptionMin) {
      setError('invalid');
      return;
    }

    setPending(true);
    try {
      const details = JSON.stringify(report);
      if (lastAttempt.current?.details !== details) {
        lastAttempt.current = { details, reference: crypto.randomUUID() };
      }

      const response = await fetch('/api/report-abuse', {
        body: JSON.stringify({
          ...report,
          reference: lastAttempt.current.reference,
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });
      if (!response.ok) {
        if (response.status === 429) setError('rateLimited');
        else if (response.status === 400 || response.status === 413) {
          setError('invalid');
        } else setError('unavailable');
        return;
      }

      const result = await response.json();
      if (result.reference !== lastAttempt.current.reference) {
        setError('unavailable');
        return;
      }

      setReference(lastAttempt.current.reference);
      lastAttempt.current = null;
      form.reset();
    } catch {
      setError('unavailable');
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="ph-no-capture rr-block mt-8 space-y-4"
      data-sentry-mask
      method="post"
      onSubmit={submit}
    >
      <fieldset className="space-y-5" disabled={pending}>
        <div className="grid gap-2">
          <Label htmlFor="report-email">{t('email')}</Label>
          <Input
            autoComplete="email"
            className="h-11"
            id="report-email"
            maxLength={ABUSE_REPORT_LIMITS.email}
            name="email"
            required
            type="email"
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="report-category">{t('category')}</Label>
          <select
            className="h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm"
            defaultValue=""
            id="report-category"
            name="category"
            required
          >
            <option disabled value="">
              {t('selectCategory')}
            </option>
            {ABUSE_REPORT_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {t(`categories.${category}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="report-evidence">{t('evidence')}</Label>
          <Input
            className="h-11"
            id="report-evidence"
            maxLength={ABUSE_REPORT_LIMITS.evidence}
            name="evidence"
            placeholder={t('evidencePlaceholder')}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="report-description">{t('details')}</Label>
          <Textarea
            aria-describedby="report-description-help"
            className="min-h-32 text-base md:text-sm"
            id="report-description"
            maxLength={ABUSE_REPORT_LIMITS.descriptionMax}
            minLength={ABUSE_REPORT_LIMITS.descriptionMin}
            name="description"
            required
          />
          <p
            className="text-muted-foreground text-sm"
            id="report-description-help"
          >
            {t('detailsHelp', { min: ABUSE_REPORT_LIMITS.descriptionMin })}
          </p>
        </div>
        <Button className="h-11" type="submit">
          {pending ? t('sending') : t('submit')}
        </Button>
      </fieldset>
      <div role="alert">
        {error && (
          <p className="text-destructive-foreground text-sm">
            {t(`errors.${error}`)}
          </p>
        )}
      </div>
      <div className="text-foreground text-sm" role="status">
        {reference && (
          <>
            <p>{t('success')}</p>
            <p className="wrap-anywhere mt-1">
              {t('reference', { reference })}
            </p>
          </>
        )}
      </div>
    </form>
  );
}
