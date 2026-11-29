'use client';

/**
 * Customer → Finance tab (Slice FIN-A FIN15 + FIN-B FIN27; api-contracts §15): MRR, billed /
 * collected / outstanding, recognised revenue per UTC month; FIN-B cost by component (with
 * the Meta-fee line), gross margin, cost per AI reply / voice minute and the estimated share;
 * charges and payments with void, Record payment and Add charge.
 * Needs admin.finance.read; the buttons need admin.finance.write (SUPER_ADMIN).
 */
import { useCallback, useEffect, useState } from 'react';
import { Ban, Plus, Receipt } from 'lucide-react';
import { STAFF_PERMISSIONS, useAuth } from '@/lib/auth';
import {
  CHARGE_KIND_LABELS,
  COMPONENT_LABEL,
  COSTS_HINT,
  COST_COMPONENTS,
  FLAG_META,
  META_FEES_LABELS,
  SOURCE_LABELS,
  UNIT_LABELS,
  INTERVAL_SUFFIX,
  PAYMENT_METHOD_LABELS,
  UTC_MONTH_HINT,
  currentUtcMonth,
  financeApi,
  formatLocalDate,
  formatLocalDateTime,
  formatMoney,
  formatPct,
  formatUnitCost,
  gstPartOf,
  minorToInput,
  monthLabelUtc,
  parseMajor,
} from '@/lib/finance';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/common/states';
import { FieldError } from '@/components/subscriptions/subscription-form';
import { FormDialog, InlineAlert, useSubmit } from './dialog-kit';
import { Section } from './overview-tab';
import { toast } from 'sonner';

const selectClass =
  'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

const FLAG_TONE = {
  warning: 'border-amber-300 bg-amber-50 text-amber-900',
  danger: 'border-red-300 bg-red-50 text-red-800',
  info: 'border-sky-200 bg-sky-50 text-sky-900',
  notice: 'border-yellow-300 bg-yellow-50 text-yellow-900',
};

export function FlagChip({ flag }) {
  const meta = FLAG_META[flag] || { label: flag, tone: 'info' };
  return (
    <span
      title={meta.hint}
      className={cn('inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium', FLAG_TONE[meta.tone])}
    >
      {meta.label}
    </span>
  );
}

function Tile({ label, value, hint }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums">{value}</p>
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function StatusPill({ status }) {
  return status === 'VOIDED' ? (
    <span className="rounded-full border border-slate-300 px-2 py-0.5 text-[11px] text-muted-foreground">Voided</span>
  ) : null;
}

// ------------------------------------------------------------------ dialogs

function localNowInput() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function RecordPaymentDialog({ open, onOpenChange, customerId, onDone }) {
  const [v, setV] = useState(null);
  const [errors, setErrors] = useState({});
  const submit = useSubmit();
  useEffect(() => {
    if (open) {
      setV({ amount: '', tax: '', taxTouched: false, receivedAt: localNowInput(), method: 'BANK_TRANSFER', reference: '', note: '' });
      setErrors({});
      submit.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!v) return null;
  const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
  const onAmount = (amount) => {
    const minor = parseMajor(amount);
    set({ amount, ...(v.taxTouched ? {} : { tax: typeof minor === 'number' && minor > 0 ? minorToInput(gstPartOf(minor)) : '' }) });
  };

  const onSubmit = async () => {
    const e = {};
    const amountMinor = parseMajor(v.amount);
    const taxMinor = parseMajor(v.tax) ?? 0;
    if (!amountMinor || Number.isNaN(amountMinor) || amountMinor <= 0) e.amountMinor = 'Enter the amount received, e.g. 8258.82.';
    if (Number.isNaN(taxMinor) || taxMinor < 0) e.taxMinor = 'Enter the GST part, or 0.';
    else if (amountMinor > 0 && taxMinor > amountMinor) e.taxMinor = 'GST cannot be more than the amount received.';
    if (!v.receivedAt) e.receivedAt = 'Pick when it was received.';
    else if (new Date(v.receivedAt).getTime() > Date.now() + 60_000) e.receivedAt = 'The date cannot be in the future.';
    setErrors(e);
    if (Object.keys(e).length) return;
    const body = {
      amountMinor,
      taxMinor,
      currency: 'INR',
      receivedAt: new Date(v.receivedAt).toISOString(),
      method: v.method,
      ...(v.reference.trim() ? { reference: v.reference.trim() } : {}),
      ...(v.note.trim() ? { note: v.note.trim() } : {}),
    };
    const result = await submit.run(() => financeApi.createPayment(customerId, body));
    if (!result) return;
    toast.success('Payment recorded', { description: formatMoney(result.amountMinor, result.currency, { exact: true }) });
    onOpenChange(false);
    onDone();
  };
  const err = { ...submit.fieldErrors, ...errors };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record payment"
      description="Money received outside the product (bank transfer, UPI, Razorpay link…). Enter the full amount incl. GST."
      submitLabel="Record payment"
      busy={submit.busy}
      error={submit.error}
      onSubmit={onSubmit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="pay-amount" className="text-xs">Amount received (₹, incl. GST)</Label>
          <Input id="pay-amount" inputMode="decimal" value={v.amount} onChange={(e) => onAmount(e.target.value)} aria-invalid={err.amountMinor ? true : undefined} />
          <FieldError>{err.amountMinor}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pay-tax" className="text-xs">of which GST (₹)</Label>
          <Input id="pay-tax" inputMode="decimal" value={v.tax} onChange={(e) => set({ tax: e.target.value, taxTouched: true })} aria-invalid={err.taxMinor ? true : undefined} />
          {err.taxMinor ? <FieldError>{err.taxMinor}</FieldError> : <p className="text-xs text-muted-foreground">Filled in at 18 %. Revenue reports leave GST out.</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pay-at" className="text-xs">Received at (your local time)</Label>
          <Input id="pay-at" type="datetime-local" value={v.receivedAt} onChange={(e) => set({ receivedAt: e.target.value })} aria-invalid={err.receivedAt ? true : undefined} />
          <FieldError>{err.receivedAt}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pay-method" className="text-xs">Method</Label>
          <select id="pay-method" className={selectClass} value={v.method} onChange={(e) => set({ method: e.target.value })}>
            {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="pay-ref" className="text-xs">Reference (UTR, Razorpay payment ID…)</Label>
          <Input id="pay-ref" maxLength={120} value={v.reference} onChange={(e) => set({ reference: e.target.value })} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="pay-note" className="text-xs">Note (staff only)</Label>
          <Textarea id="pay-note" rows={2} maxLength={500} value={v.note} onChange={(e) => set({ note: e.target.value })} />
        </div>
      </div>
    </FormDialog>
  );
}

export function AddChargeDialog({ open, onOpenChange, customerId, onDone }) {
  const [v, setV] = useState(null);
  const [errors, setErrors] = useState({});
  const submit = useSubmit();
  useEffect(() => {
    if (open) {
      setV({ kind: 'ADDON', description: '', amount: '', month: currentUtcMonth() });
      setErrors({});
      submit.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!v) return null;
  const set = (patch) => setV((cur) => ({ ...cur, ...patch }));
  const credit = v.kind === 'CREDIT';

  const onSubmit = async () => {
    const e = {};
    const minor = parseMajor(v.amount);
    if (!v.description.trim()) e.description = 'Describe the charge, e.g. "+1,000 AI replies (Nov)".';
    if (!minor || Number.isNaN(minor) || minor <= 0) e.amountMinor = 'Enter an amount above zero.';
    if (!/^\d{4}-\d{2}$/.test(v.month)) e.recognizeMonth = 'Pick a month.';
    setErrors(e);
    if (Object.keys(e).length) return;
    const body = {
      kind: v.kind,
      description: v.description.trim(),
      amountMinor: credit ? -minor : minor,
      currency: 'INR',
      recognizeMonth: v.month,
    };
    const result = await submit.run(() => financeApi.createCharge(customerId, body));
    if (!result) return;
    toast.success(credit ? 'Credit added' : 'Charge added', { description: formatMoney(result.amountMinor, result.currency) });
    onOpenChange(false);
    onDone();
  };
  const err = { ...submit.fieldErrors, ...errors };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add charge or pack"
      description="One-off extras (add-on packs, setup fees, overage) or a credit / refund. Amounts exclude GST."
      submitLabel={credit ? 'Add credit' : 'Add charge'}
      busy={submit.busy}
      error={submit.error}
      onSubmit={onSubmit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="chg-kind" className="text-xs">Kind</Label>
          <select id="chg-kind" className={selectClass} value={v.kind} onChange={(e) => set({ kind: e.target.value })}>
            {Object.entries(CHARGE_KIND_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="chg-month" className="text-xs">Counts as revenue in (UTC month)</Label>
          <Input id="chg-month" type="month" value={v.month} onChange={(e) => set({ month: e.target.value })} aria-invalid={err.recognizeMonth ? true : undefined} />
          <FieldError>{err.recognizeMonth}</FieldError>
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="chg-desc" className="text-xs">Description</Label>
          <Input id="chg-desc" maxLength={200} value={v.description} onChange={(e) => set({ description: e.target.value })} aria-invalid={err.description ? true : undefined} />
          <FieldError>{err.description}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="chg-amount" className="text-xs">{credit ? 'Credit amount (₹, excl. GST)' : 'Amount (₹, excl. GST)'}</Label>
          <Input id="chg-amount" inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} aria-invalid={err.amountMinor ? true : undefined} />
          {err.amountMinor ? <FieldError>{err.amountMinor}</FieldError> : credit ? <p className="text-xs text-muted-foreground">Saved as a reduction (negative).</p> : null}
        </div>
      </div>
    </FormDialog>
  );
}

function VoidDialog({ target, onOpenChange, onDone }) {
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const submit = useSubmit();
  useEffect(() => {
    if (target) {
      setReason('');
      setMissing(false);
      submit.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id]);
  if (!target) return null;
  const onSubmit = async () => {
    if (!reason.trim()) {
      setMissing(true);
      return;
    }
    const fn = target.kind === 'payment' ? financeApi.voidPayment : financeApi.voidCharge;
    const result = await submit.run(() => fn(target.id, reason.trim()));
    if (!result) return;
    toast.success(target.kind === 'payment' ? 'Payment voided' : 'Charge voided');
    onOpenChange(false);
    onDone();
  };
  return (
    <FormDialog
      open={Boolean(target)}
      onOpenChange={onOpenChange}
      title={target.kind === 'payment' ? 'Void payment' : 'Void charge'}
      description={`${target.label}. Nothing is deleted: the row stays, marked voided, and leaves every total.`}
      submitLabel="Void"
      destructive
      busy={submit.busy}
      error={submit.error}
      onSubmit={onSubmit}
    >
      <div className="space-y-1.5">
        <Label htmlFor="void-reason" className="text-xs">
          Reason (staff only) <span className="text-destructive">*</span>
        </Label>
        <Textarea id="void-reason" rows={3} maxLength={500} value={reason} aria-invalid={missing ? true : undefined} onChange={(e) => { setReason(e.target.value); setMissing(false); }} />
        <FieldError>{missing ? 'Add a reason.' : submit.fieldErrors.reason}</FieldError>
      </div>
    </FormDialog>
  );
}

// ------------------------------------------------------------------ FIN-B costs

function componentCost(month, key) {
  return month.costs?.components?.find((c) => c.component === key);
}

/** Cost & margin for the latest UTC month + costs by month (FIN27). */
function CostSection({ f }) {
  const cur = f.currency;
  const m = f.months.at(-1);
  if (!m?.costs) return null;
  const months = [...f.months].reverse();
  const used = COST_COMPONENTS.filter((c) => f.months.some((month) => componentCost(month, c.key)));
  const metaOut = componentCost(m, 'WHATSAPP_META') && !componentCost(m, 'WHATSAPP_META').inDirectCost;
  return (
    <>
      <Section title={`Cost & margin · ${monthLabelUtc(m.month)}`}>
        {m.costs.fxFallback || m.costs.missingFx?.length ? (
          <InlineAlert tone="warning">
            {m.costs.missingFx?.length
              ? `No FX rate for ${m.costs.missingFx.join(', ')}: that cost is left out. Add a rate in Settings → FX rates.`
              : `No FX rate for ${monthLabelUtc(m.month)}: the fallback rate (${m.costs.fx.map((x) => `${x.pair} ${x.rate}`).join(', ')}) was used.`}
          </InlineAlert>
        ) : null}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Tile label="Direct cost" value={formatMoney(m.directCostMinor, cur, { exact: true })} hint={`${formatPct(m.costs.estimatedSharePct)} estimated`} />
          <Tile
            label="Gross margin"
            value={<span className={m.grossMarginMinor < 0 ? 'text-red-700' : ''}>{formatMoney(m.grossMarginMinor, cur, { exact: true })}</span>}
            hint={`${formatPct(m.grossMarginPct)} of revenue · warn below ${f.marginWarnPct}%`}
          />
          <Tile label="Cost per AI reply" value={formatUnitCost(m.unit.costPerReplyMinor, cur)} hint={`${m.unit.aiReplies.toLocaleString('en-IN')} replies · ${formatPct(m.unit.aiUsedPct)} of limit`} />
          <Tile label="Cost per voice minute" value={formatUnitCost(m.unit.costPerVoiceMinuteMinor, cur)} hint={`${m.unit.voiceMinutes.toLocaleString('en-IN')} min · ${formatPct(m.unit.voiceUsedPct)} of limit`} />
          <Tile
            label="Meta fees"
            value={formatMoney(m.costs.metaFeesMinor, cur, { exact: true })}
            hint={metaOut ? 'Customer pays Meta: not our cost' : META_FEES_LABELS[m.costs.metaFeesPaidBy]}
          />
        </div>
        {m.costs.components.length ? (
          <div className="relative -mx-4 mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <thead className="border-y border-border bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Component</th>
                  <th className="px-3 py-2 text-right font-medium">Usage</th>
                  <th className="px-3 py-2 text-left font-medium">Source</th>
                  <th className="px-3 py-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {m.costs.components.map((c) => (
                  <tr key={c.component} className={cn('border-t border-border', !c.inDirectCost && 'text-muted-foreground')}>
                    <td className="px-3 py-2">
                      <span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: COST_COMPONENTS.find((x) => x.key === c.component)?.color }} aria-hidden="true" />
                      {COMPONENT_LABEL[c.component] || c.component}
                      {!c.inDirectCost ? <span className="ml-1 text-xs">(customer pays, not in direct cost)</span> : null}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {c.quantity.toLocaleString('en-IN', { maximumFractionDigits: 1 })} {UNIT_LABELS[c.unit] || c.unit}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {Object.entries(c.bySource)
                        .filter(([, v]) => v)
                        .map(([source]) => SOURCE_LABELS[source].split(' (')[0])
                        .join(' + ') || '—'}
                    </td>
                    <td className="px-3 py-2 text-right">{formatMoney(c.costMinor, cur, { exact: true })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">No costs recorded this month yet.</p>
        )}
        <p className="mt-3 text-xs text-muted-foreground">
          {COSTS_HINT} {m.unpricedRuns ? `${m.unpricedRuns} AI run(s) used a model without a list price (counted as ₹0). ` : ''}
          {m.voiceMinutesWithoutProviderCost ? `${m.voiceMinutesWithoutProviderCost} voice minute(s) had no provider cost and use the rate card.` : ''}
        </p>
      </Section>

      <Section title="Costs by month">
        <div className="relative -m-4 overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr className="text-xs text-muted-foreground">
                <th className="px-3 py-2 text-left font-medium" title={UTC_MONTH_HINT}>Month (UTC) ⓘ</th>
                <th className="px-3 py-2 text-right font-medium">Revenue</th>
                {used.map((c) => (
                  <th key={c.key} className="px-3 py-2 text-right font-medium">{c.label}</th>
                ))}
                <th className="px-3 py-2 text-right font-medium">Direct cost</th>
                <th className="px-3 py-2 text-right font-medium">Margin</th>
                <th className="px-3 py-2 text-right font-medium">Margin %</th>
                <th className="px-3 py-2 text-right font-medium">Per reply</th>
                <th className="px-3 py-2 text-right font-medium">Per voice min</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {months.map((month) => (
                <tr key={month.month} className="border-t border-border">
                  <td className="whitespace-nowrap px-3 py-2 font-medium" title={UTC_MONTH_HINT}>
                    {monthLabelUtc(month.month)}
                    {month.costFlags?.length ? <span className="ml-1 inline-flex gap-1 align-middle">{month.costFlags.map((flag) => <FlagChip key={flag} flag={flag} />)}</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right">{formatMoney(month.recognizedMinor, cur)}</td>
                  {used.map((c) => {
                    const part = componentCost(month, c.key);
                    return (
                      <td key={c.key} className={cn('px-3 py-2 text-right', part && !part.inDirectCost && 'text-muted-foreground')} title={part && !part.inDirectCost ? 'Customer pays Meta: not in direct cost' : undefined}>
                        {part ? formatMoney(part.costMinor, cur, { exact: true }) : '—'}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right font-medium">{formatMoney(month.directCostMinor, cur, { exact: true })}</td>
                  <td className={cn('px-3 py-2 text-right', month.grossMarginMinor < 0 && 'text-red-700')}>{formatMoney(month.grossMarginMinor, cur)}</td>
                  <td className="px-3 py-2 text-right">{formatPct(month.grossMarginPct)}</td>
                  <td className="px-3 py-2 text-right">{formatUnitCost(month.unit.costPerReplyMinor, cur)}</td>
                  <td className="px-3 py-2 text-right">{formatUnitCost(month.unit.costPerVoiceMinuteMinor, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

// ------------------------------------------------------------------ tab

export function FinanceTab({ customerId }) {
  const { can } = useAuth();
  const canWrite = can(STAFF_PERMISSIONS.FINANCE_WRITE);
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState(null); // 'payment' | 'charge'
  const [voidTarget, setVoidTarget] = useState(null);

  const load = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.all([financeApi.customer(customerId, 12), financeApi.charges(customerId), financeApi.payments(customerId)])
      .then(([finance, charges, payments]) =>
        alive && setState({ loading: false, error: null, data: { finance, charges: charges.items, payments: payments.items } }),
      )
      .catch((error) => alive && setState({ loading: false, data: null, error }));
    return () => {
      alive = false;
    };
  }, [customerId, attempt]);

  if (state.error) return <ErrorState message={state.error.message} onRetry={load} />;
  if (!state.data)
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );

  const { finance: f, charges, payments } = state.data;
  const cur = f.currency;
  const sub = f.currentSubscription;
  const months = [...f.months].reverse(); // newest first

  return (
    <div className="space-y-4">
      {f.otherCurrencies?.length ? (
        <InlineAlert tone="warning">Amounts in {f.otherCurrencies.join(', ')} are not included: only {cur} is reported for now.</InlineAlert>
      ) : null}
      <Section
        title="Revenue"
        action={
          canWrite ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setDialog('charge')}>
                <Plus /> Add charge / pack
              </Button>
              <Button size="sm" onClick={() => setDialog('payment')}>
                <Receipt /> Record payment
              </Button>
            </div>
          ) : null
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Current subscription:</span>
          {sub ? (
            <span className="font-medium">
              {sub.plan ? sub.plan.name : 'Custom'} · {sub.amountMinor ? `${formatMoney(sub.amountMinor, sub.currency)} ${INTERVAL_SUFFIX[sub.interval] || ''}` : '₹0'}
            </span>
          ) : (
            <span>None</span>
          )}
          {f.flags.map((flag) => (
            <FlagChip key={flag} flag={flag} />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Tile label="MRR" value={formatMoney(f.mrrMinor, cur)} hint={`ARR ${formatMoney(f.arrMinor, cur)}`} />
          <Tile label="Billed to date" value={formatMoney(f.billedToDateMinor, cur)} hint={`${formatMoney(f.billedToDateInclTaxMinor, cur)} incl. GST`} />
          <Tile label="Collected to date" value={formatMoney(f.collectedToDateMinor, cur)} hint="incl. GST" />
          <Tile
            label="Outstanding"
            value={<span className={f.outstandingMinor > 0 ? 'text-red-700' : ''}>{formatMoney(f.outstandingMinor, cur)}</span>}
            hint={f.outstandingMinor < 0 ? 'In credit' : 'incl. GST'}
          />
          <Tile label="Recognised this month" value={formatMoney(f.months.at(-1)?.recognizedMinor ?? 0, cur)} hint={monthLabelUtc(f.months.at(-1)?.month)} />
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Outstanding = subscription periods started + charges, plus 18 % GST, minus payments.
        </p>
      </Section>

      <CostSection f={f} />


      <Section title="Revenue by month">
        <div className="relative -m-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr className="text-xs text-muted-foreground">
                <th className="px-3 py-2 text-left font-medium" title={UTC_MONTH_HINT}>Month (UTC) ⓘ</th>
                <th className="px-3 py-2 text-right font-medium">Subscription</th>
                <th className="px-3 py-2 text-right font-medium">Charges</th>
                <th className="px-3 py-2 text-right font-medium">Recognised</th>
                <th className="px-3 py-2 text-right font-medium">Billed (excl. GST)</th>
                <th className="px-3 py-2 text-right font-medium">Collected (incl. GST)</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {months.map((m) => (
                <tr key={m.month} className="border-t border-border">
                  <td className="whitespace-nowrap px-3 py-2 font-medium" title={UTC_MONTH_HINT}>{monthLabelUtc(m.month)}</td>
                  <td className="px-3 py-2 text-right">{formatMoney(m.subscriptionMinor, cur)}</td>
                  <td className="px-3 py-2 text-right">{formatMoney(m.chargesMinor, cur)}</td>
                  <td className="px-3 py-2 text-right font-medium">{formatMoney(m.recognizedMinor, cur)}</td>
                  <td className="px-3 py-2 text-right">{formatMoney(m.billedMinor, cur)}</td>
                  <td className="px-3 py-2 text-right">{formatMoney(m.collectedMinor, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Section title="Payments">
          {payments.length ? (
            <ul className="-my-2 divide-y divide-border">
              {payments.map((p) => (
                <li key={p.id} className={cn('flex items-start justify-between gap-3 py-2', p.status === 'VOIDED' && 'opacity-60')}>
                  <div className="min-w-0 text-sm">
                    <p className={cn('font-medium tabular-nums', p.status === 'VOIDED' && 'line-through')}>
                      {formatMoney(p.amountMinor, p.currency, { exact: true })}{' '}
                      <span className="text-xs font-normal text-muted-foreground">incl. {formatMoney(p.taxMinor, p.currency, { exact: true })} GST</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatLocalDateTime(p.receivedAt)} · {PAYMENT_METHOD_LABELS[p.method] || p.method}
                      {p.reference ? ` · ${p.reference}` : ''}
                    </p>
                    {p.status === 'VOIDED' ? (
                      <p className="text-xs text-muted-foreground">Voided {formatLocalDate(p.voidedAt)} by {p.voidedBy?.name || 'staff'}: {p.voidReason}</p>
                    ) : p.note ? (
                      <p className="text-xs text-muted-foreground">{p.note}</p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <StatusPill status={p.status} />
                    {canWrite && p.status !== 'VOIDED' ? (
                      <Button size="sm" variant="ghost" aria-label={`Void payment ${p.id}`} onClick={() => setVoidTarget({ kind: 'payment', id: p.id, label: `${formatMoney(p.amountMinor, p.currency, { exact: true })} on ${formatLocalDate(p.receivedAt)}` })}>
                        <Ban />
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No payments yet" description={canWrite ? 'Record bank transfers, UPI or Razorpay link payments here.' : undefined} />
          )}
        </Section>
        <Section title="Charges and credits">
          {charges.length ? (
            <ul className="-my-2 divide-y divide-border">
              {charges.map((c) => (
                <li key={c.id} className={cn('flex items-start justify-between gap-3 py-2', c.status === 'VOIDED' && 'opacity-60')}>
                  <div className="min-w-0 text-sm">
                    <p className={cn('font-medium', c.status === 'VOIDED' && 'line-through')}>
                      <span className="tabular-nums">{formatMoney(c.amountMinor, c.currency)}</span> · {c.description}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {CHARGE_KIND_LABELS[c.kind] || c.kind} · {monthLabelUtc(c.recognizeMonth)} · added {formatLocalDate(c.createdAt)}
                    </p>
                    {c.status === 'VOIDED' ? (
                      <p className="text-xs text-muted-foreground">Voided {formatLocalDate(c.voidedAt)} by {c.voidedBy?.name || 'staff'}: {c.voidReason}</p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <StatusPill status={c.status} />
                    {canWrite && c.status !== 'VOIDED' ? (
                      <Button size="sm" variant="ghost" aria-label={`Void charge ${c.id}`} onClick={() => setVoidTarget({ kind: 'charge', id: c.id, label: `${formatMoney(c.amountMinor, c.currency)} · ${c.description}` })}>
                        <Ban />
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No charges" description="Add-on packs, setup fees and credits show here." />
          )}
        </Section>
      </div>

      <RecordPaymentDialog open={dialog === 'payment'} onOpenChange={(o) => !o && setDialog(null)} customerId={customerId} onDone={load} />
      <AddChargeDialog open={dialog === 'charge'} onOpenChange={(o) => !o && setDialog(null)} customerId={customerId} onDone={load} />
      <VoidDialog target={voidTarget} onOpenChange={(o) => !o && setVoidTarget(null)} onDone={load} />
    </div>
  );
}
