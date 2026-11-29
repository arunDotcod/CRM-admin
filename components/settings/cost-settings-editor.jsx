'use client';

/**
 * Settings → Cost rates, FX rates and the margin warning (Slice FIN-B, FIN28; plan §4.7,
 * api-contracts §15.10). PUT `/admin/settings` with `costRates`, `fxRates` and
 * `financeMarginWarnPct` only (SUPER_ADMIN, audited). Rates are entered in rupees and stored in
 * paise (up to 4 decimals). FX rates are per UTC month; the fallback is used for months without
 * one (the Finance page flags those months). After changing rates, rebuild costs on the Finance
 * page so past days use them.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { settingsApi } from '@/lib/settings';
import { addMonth, currentUtcMonth, monthLabelUtc } from '@/lib/finance';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState } from '@/components/common/states';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

const META_CATEGORIES = [
  ['MARKETING', 'Marketing message'],
  ['UTILITY', 'Utility message'],
  ['AUTHENTICATION', 'Authentication message'],
  ['SERVICE', 'Service message'],
];
const PAIR = 'USD_INR';

/** paise → "0.50" (₹, up to 6 decimals, trailing zeros trimmed). */
function paiseToRupees(paise) {
  if (typeof paise !== 'number') return '';
  return String(Math.round(paise * 10_000) / 1_000_000);
}

/** "0.7846" (₹) → 78.46 paise; invalid → NaN. At most 6 decimals (= 4 in paise). */
function rupeesToPaise(text) {
  const raw = String(text ?? '').replace(/[\s₹,]/g, '');
  if (!/^\d+(\.\d{1,6})?$/.test(raw)) return Number.NaN;
  return Math.round(Number(raw) * 1_000_000) / 10_000;
}

function toForm(settings) {
  const rates = settings.costRates || {};
  const fx = settings.fxRates || {};
  const months = Object.entries(fx[PAIR] || {})
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, rate]) => ({ month, rate: String(rate) }));
  return {
    stt: paiseToRupees(rates.sttPerMinuteMinor),
    voice: paiseToRupees(rates.voicePerMinuteMinor),
    meta: Object.fromEntries(META_CATEGORIES.map(([key]) => [key, paiseToRupees(rates.meta?.[key])])),
    months,
    fallback: fx.fallback?.[PAIR] === undefined ? '' : String(fx.fallback[PAIR]),
    warn: String(settings.financeMarginWarnPct ?? 30),
    otherFx: Object.fromEntries(Object.entries(fx).filter(([key]) => key !== PAIR && key !== 'fallback')),
    otherFallback: Object.fromEntries(Object.entries(fx.fallback || {}).filter(([key]) => key !== PAIR)),
  };
}

function validate(form) {
  const errors = {};
  const rate = (key, text) => {
    const value = rupeesToPaise(text);
    if (Number.isNaN(value) || value > 1_000_000) errors[key] = 'Enter an amount in ₹ (up to 6 decimals), e.g. 0.50.';
    return value;
  };
  const costRates = {
    currency: 'INR',
    sttPerMinuteMinor: rate('stt', form.stt),
    voicePerMinuteMinor: rate('voice', form.voice),
    meta: Object.fromEntries(META_CATEGORIES.map(([key]) => [key, rate(`meta.${key}`, form.meta[key])])),
  };
  const fxValue = (key, text) => {
    const value = Number(String(text).trim());
    if (!String(text).trim() || !Number.isFinite(value) || value <= 0 || value > 1_000_000)
      errors[key] = 'Enter a rate above 0, e.g. 84.40.';
    return value;
  };
  const monthly = {};
  form.months.forEach((row, index) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month)) errors[`month.${index}`] = 'Pick a month.';
    else if (monthly[row.month] !== undefined) errors[`month.${index}`] = 'This month is listed twice.';
    monthly[row.month] = fxValue(`rate.${index}`, row.rate);
  });
  const fallback = fxValue('fallback', form.fallback);
  const warn = /^\d+$/.test(form.warn.trim()) ? Number(form.warn) : Number.NaN;
  if (!(warn >= 0 && warn <= 100)) errors.warn = 'Enter a whole number from 0 to 100.';
  if (Object.keys(errors).length) return { errors, body: null };
  return {
    errors,
    body: {
      costRates,
      fxRates: { ...form.otherFx, [PAIR]: monthly, fallback: { ...form.otherFallback, [PAIR]: fallback } },
      financeMarginWarnPct: warn,
    },
  };
}

function Field({ id, label, prefix, suffix, value, error, help, onChange }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <div className="flex items-center gap-1.5">
        {prefix ? <span className="text-sm text-muted-foreground">{prefix}</span> : null}
        <Input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : help ? `${id}-help` : undefined}
          className={cn('max-w-[10rem]', error && 'border-destructive')}
        />
        {suffix ? <span className="text-sm text-muted-foreground">{suffix}</span> : null}
      </div>
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-xs font-medium text-destructive">
          {error}
        </p>
      ) : help ? (
        <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">
          {help}
        </p>
      ) : null}
    </div>
  );
}

export function CostSettingsEditor() {
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState('loading');
  const [loadError, setLoadError] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setStatus('loading');
    try {
      const data = await settingsApi.get();
      setSettings(data);
      setForm(toForm(data));
      setErrors({});
      setFormError(null);
      setStatus('ready');
    } catch (err) {
      setLoadError(err);
      setStatus('error');
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const dirty = useMemo(
    () => Boolean(form && settings && JSON.stringify(form) !== JSON.stringify(toForm(settings))),
    [form, settings],
  );
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const save = async (event) => {
    event.preventDefault();
    setFormError(null);
    const { errors: clientErrors, body } = validate(form);
    setErrors(clientErrors);
    if (!body) {
      setFormError('Fix the highlighted fields.');
      return;
    }
    setSaving(true);
    try {
      const data = await settingsApi.update(body);
      setSettings(data);
      setForm(toForm(data));
      toast.success('Cost settings saved', {
        description: 'Rebuild costs on the Finance page to apply new rates to past days.',
      });
    } catch (err) {
      const field = err?.details?.[0]?.field;
      setFormError(
        err?.code === 'FORBIDDEN'
          ? 'Only super admins can change cost settings.'
          : field
            ? `Not saved: ${field} is not valid.`
            : err?.message || 'Not saved. Try again.',
      );
    } finally {
      setSaving(false);
    }
  };

  if (status === 'loading') return <Skeleton className="mt-5 h-64 w-full rounded-xl" />;
  if (status === 'error') return <ErrorState message={loadError?.message} onRetry={load} />;
  if (!('costRates' in (settings || {}))) return null; // Staff without admin.finance.read never receive the cost settings.

  const thisMonth = currentUtcMonth();
  const addRow = () => {
    const used = new Set(form.months.map((m) => m.month));
    let month = thisMonth;
    while (used.has(month)) month = addMonth(month, -1);
    set({ months: [{ month, rate: form.fallback || '' }, ...form.months] });
  };

  return (
    <form onSubmit={save} className="mt-5 space-y-5" noValidate>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Cost rates</CardTitle>
          <CardDescription>
            Rate card for costs that providers don&apos;t report. Used by the nightly cost rebuild. Telephony is not
            tracked yet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="rate-stt"
              label="Voice-note transcription"
              prefix="₹"
              suffix="/ minute"
              value={form.stt}
              error={errors.stt}
              onChange={(stt) => set({ stt })}
            />
            <Field
              id="rate-voice"
              label="Voice agent (fallback)"
              prefix="₹"
              suffix="/ minute"
              value={form.voice}
              error={errors.voice}
              help="Only for calls where the provider sent no cost."
              onChange={(voice) => set({ voice })}
            />
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">WhatsApp (Meta), per billable message</legend>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {META_CATEGORIES.map(([key, label]) => (
                <Field
                  key={key}
                  id={`rate-meta-${key}`}
                  label={label}
                  prefix="₹"
                  value={form.meta[key]}
                  error={errors[`meta.${key}`]}
                  onChange={(value) => set({ meta: { ...form.meta, [key]: value } })}
                />
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Counted as our cost only for customers where we pay Meta. Otherwise it is shown for information.
            </p>
          </fieldset>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">FX rates (USD → INR)</CardTitle>
          <CardDescription>
            AI and ElevenLabs costs are in USD. Each UTC month uses its own rate; months without one use the fallback
            and are flagged.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field
            id="fx-fallback"
            label="Fallback rate"
            prefix="₹"
            suffix="per $1"
            value={form.fallback}
            error={errors.fallback}
            onChange={(fallback) => set({ fallback })}
          />
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Monthly rates</p>
              <Button type="button" variant="outline" size="sm" onClick={addRow}>
                <Plus /> Add month
              </Button>
            </div>
            {form.months.length ? (
              <ul className="space-y-2" aria-label="Monthly USD to INR rates">
                {form.months.map((row, index) => (
                  <li key={index} className="flex flex-wrap items-start gap-2">
                    <div>
                      <Input
                        type="month"
                        aria-label={`Month ${index + 1}`}
                        value={row.month}
                        max={addMonth(thisMonth, 1)}
                        onChange={(e) =>
                          set({
                            months: form.months.map((m, i) => (i === index ? { ...m, month: e.target.value } : m)),
                          })
                        }
                        aria-invalid={Boolean(errors[`month.${index}`])}
                        className="w-44"
                      />
                      {errors[`month.${index}`] ? (
                        <p className="mt-1 text-xs font-medium text-destructive">{errors[`month.${index}`]}</p>
                      ) : null}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm text-muted-foreground">₹</span>
                        <Input
                          inputMode="decimal"
                          aria-label={`Rate for ${row.month ? monthLabelUtc(row.month) : `row ${index + 1}`}`}
                          value={row.rate}
                          onChange={(e) =>
                            set({
                              months: form.months.map((m, i) => (i === index ? { ...m, rate: e.target.value } : m)),
                            })
                          }
                          aria-invalid={Boolean(errors[`rate.${index}`])}
                          className="w-28"
                        />
                      </div>
                      {errors[`rate.${index}`] ? (
                        <p className="mt-1 text-xs font-medium text-destructive">{errors[`rate.${index}`]}</p>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${row.month || 'row'}`}
                      onClick={() => set({ months: form.months.filter((_, i) => i !== index) })}
                    >
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-md border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                No monthly rates: every month uses the fallback.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Margin warning</CardTitle>
          <CardDescription>
            Customers whose gross margin is below this are flagged &ldquo;Thin margin&rdquo; on the Finance page.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Field
            id="margin-warn"
            label="Warn below"
            suffix="% gross margin"
            value={form.warn}
            error={errors.warn}
            onChange={(warn) => set({ warn })}
          />
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {formError ? (
          <p role="alert" className="mr-auto text-sm text-destructive">
            {formError}
          </p>
        ) : dirty ? (
          <p className="mr-auto text-sm text-muted-foreground">Unsaved cost settings</p>
        ) : null}
        <Button type="button" variant="outline" disabled={!dirty || saving} onClick={() => setForm(toForm(settings))}>
          Discard
        </Button>
        <Button type="submit" disabled={!dirty || saving}>
          {saving ? <Loader2 className="animate-spin" /> : null} Save cost settings
        </Button>
      </div>
    </form>
  );
}
