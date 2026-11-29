'use client';

/**
 * Settings → Expenses (Slice FIN-C FIN35; plan §4.6, §7.4, api-contracts §15.11). Fixed costs
 * (hosting, salaries, tools, marketing…) and real provider bills per UTC month, for
 * admin.finance.write (SUPER_ADMIN). They feed "Net after expenses" and the provider
 * reconciliation on the Finance page and are never split across customers (F6). Nothing is
 * deleted: a wrong row is voided with a reason. Months are UTC; timestamps local.
 */
import { useCallback, useEffect, useState } from 'react';
import { Ban, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { STAFF_PERMISSIONS, useAuth } from '@/lib/auth';
import {
  COMPONENT_LABEL,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_CURRENCIES,
  EXPENSE_PROVIDERS,
  PROVIDER_LABEL,
  UTC_MONTH_HINT,
  addMonth,
  currentUtcMonth,
  financeApi,
  formatLocalDateTime,
  formatMoney,
  monthLabelUtc,
  parseMajor,
} from '@/lib/finance';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/common/states';
import { FormDialog, useSubmit } from '@/components/customers/detail/dialog-kit';
import { FieldError } from '@/components/subscriptions/subscription-form';

const selectClass =
  'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

const MONTH_RANGE_COPY = 'Pick a month from Jan 2020 up to next month.';

function AddExpenseDialog({ open, onOpenChange, month, onDone }) {
  const [v, setV] = useState(null);
  const [errors, setErrors] = useState({});
  const submit = useSubmit();
  useEffect(() => {
    if (open) {
      setV({ month, category: 'HOSTING', provider: '', amount: '', currency: 'INR', note: '' });
      setErrors({});
      submit.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!v) return null;
  const set = (patch) => {
    setV((cur) => ({ ...cur, ...patch }));
    // A field the user just changed no longer shows its old error.
    setErrors((cur) => {
      const next = { ...cur };
      if ('provider' in patch || 'category' in patch) delete next.provider;
      if ('amount' in patch) delete next.amountMinor;
      if ('month' in patch) delete next.month;
      return next;
    });
  };
  const bill = v.category === 'PROVIDER_BILL';
  const provider = EXPENSE_PROVIDERS.find((p) => p.key === v.provider);

  const onSubmit = async () => {
    const e = {};
    const minor = parseMajor(v.amount);
    if (!/^\d{4}-\d{2}$/.test(v.month)) e.month = 'Pick a month.';
    if (!minor || Number.isNaN(minor) || minor <= 0) e.amountMinor = 'Enter an amount above zero.';
    if (bill && !v.provider) e.provider = 'Pick the provider this bill is from.';
    setErrors(e);
    if (Object.keys(e).length) return;
    const body = {
      month: v.month,
      category: v.category,
      ...(bill ? { provider: v.provider } : {}),
      amountMinor: minor,
      currency: v.currency,
      ...(v.note.trim() ? { note: v.note.trim() } : {}),
    };
    const result = await submit.run(() => financeApi.createExpense(body));
    if (!result) return;
    toast.success(bill ? 'Provider bill added' : 'Expense added', {
      description: `${formatMoney(result.amountMinor, result.currency)} · ${monthLabelUtc(result.month)}`,
    });
    onOpenChange(false);
    onDone(result.month);
  };
  const fieldErrors = { ...submit.fieldErrors };
  if (fieldErrors.month) fieldErrors.month = MONTH_RANGE_COPY;
  const err = { ...fieldErrors, ...errors };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add expense"
      description="A fixed cost or a real provider bill for one UTC month. Expenses are never split across customers."
      submitLabel={bill ? 'Add bill' : 'Add expense'}
      busy={submit.busy}
      error={submit.error}
      onSubmit={onSubmit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="exp-month" className="text-xs" title={UTC_MONTH_HINT}>
            Month (UTC) ⓘ
          </Label>
          <Input
            id="exp-month"
            type="month"
            value={v.month}
            max={addMonth(currentUtcMonth(), 1)}
            onChange={(e) => set({ month: e.target.value })}
            aria-invalid={err.month ? true : undefined}
          />
          <FieldError>{err.month}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="exp-category" className="text-xs">
            Category
          </Label>
          <select
            id="exp-category"
            className={selectClass}
            value={v.category}
            onChange={(e) => set({ category: e.target.value, provider: '' })}
          >
            {Object.entries(EXPENSE_CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {bill ? (
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="exp-provider" className="text-xs">
              Provider <span className="text-destructive">*</span>
            </Label>
            <select
              id="exp-provider"
              className={selectClass}
              value={v.provider}
              onChange={(e) => set({ provider: e.target.value })}
              aria-invalid={err.provider ? true : undefined}
            >
              <option value="">Pick a provider…</option>
              {EXPENSE_PROVIDERS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
            {err.provider ? (
              <FieldError>{err.provider}</FieldError>
            ) : (
              <p className="text-xs text-muted-foreground">
                {provider
                  ? `Replaces the estimate for ${provider.components.map((c) => COMPONENT_LABEL[c]).join(', ')} in the net.`
                  : 'The bill replaces the matching cost estimate in "Net after expenses".'}
              </p>
            )}
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="exp-amount" className="text-xs">
            Amount
          </Label>
          <Input
            id="exp-amount"
            inputMode="decimal"
            value={v.amount}
            onChange={(e) => set({ amount: e.target.value })}
            aria-invalid={err.amountMinor ? true : undefined}
          />
          <FieldError>{err.amountMinor}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="exp-currency" className="text-xs">
            Currency
          </Label>
          <select
            id="exp-currency"
            className={selectClass}
            value={v.currency}
            onChange={(e) => set({ currency: e.target.value })}
            aria-invalid={err.currency ? true : undefined}
          >
            {EXPENSE_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {err.currency ? (
            <FieldError>{err.currency}</FieldError>
          ) : v.currency !== 'INR' ? (
            <p className="text-xs text-muted-foreground">Converted to INR with the month&apos;s FX rate.</p>
          ) : null}
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="exp-note" className="text-xs">
            Note (staff only)
          </Label>
          <Input
            id="exp-note"
            maxLength={500}
            placeholder={bill ? 'Invoice number' : 'e.g. AWS, Nov'}
            value={v.note}
            onChange={(e) => set({ note: e.target.value })}
          />
        </div>
      </div>
    </FormDialog>
  );
}

function VoidExpenseDialog({ target, onOpenChange, onDone }) {
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const submit = useSubmit({ onStale: onDone });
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
    const result = await submit.run(() => financeApi.voidExpense(target.id, reason.trim()));
    if (!result) return;
    toast.success('Expense voided');
    onOpenChange(false);
    onDone();
  };
  return (
    <FormDialog
      open={Boolean(target)}
      onOpenChange={onOpenChange}
      title="Void expense"
      description={`${target.label}. Nothing is deleted: the row stays, marked voided, and leaves the net.`}
      submitLabel="Void"
      destructive
      busy={submit.busy}
      error={submit.error}
      onSubmit={onSubmit}
    >
      <div className="space-y-1.5">
        <Label htmlFor="exp-void-reason" className="text-xs">
          Reason (staff only) <span className="text-destructive">*</span>
        </Label>
        <Textarea
          id="exp-void-reason"
          rows={3}
          maxLength={500}
          value={reason}
          aria-invalid={missing ? true : undefined}
          onChange={(e) => {
            setReason(e.target.value);
            setMissing(false);
          }}
        />
        <FieldError>{missing ? 'Add a reason.' : submit.fieldErrors.reason}</FieldError>
      </div>
    </FormDialog>
  );
}

/** Totals of the active rows, per currency (never added across currencies, F1). */
function totalsByCurrency(items, predicate) {
  const totals = new Map();
  for (const item of items)
    if (item.status === 'ACTIVE' && predicate(item))
      totals.set(item.currency, (totals.get(item.currency) ?? 0) + item.amountMinor);
  return [...totals.entries()];
}

export function ExpensesEditor() {
  const { can } = useAuth();
  const allowed = can(STAFF_PERMISSIONS.FINANCE_WRITE);
  const [month, setMonth] = useState(currentUtcMonth());
  const [state, setState] = useState({ loading: true, items: [], error: null });
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [voidTarget, setVoidTarget] = useState(null);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (!allowed) return undefined;
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    financeApi
      .expenses({ month })
      .then((data) => alive && setState({ loading: false, items: data.items, error: null }))
      .catch((error) => alive && setState({ loading: false, items: [], error }));
    return () => {
      alive = false;
    };
  }, [allowed, month, attempt]);

  if (!allowed) return null;
  const fixed = totalsByCurrency(state.items, (i) => i.category !== 'PROVIDER_BILL');
  const bills = totalsByCurrency(state.items, (i) => i.category === 'PROVIDER_BILL');
  const totalText = (list) =>
    list.length ? list.map(([currency, minor]) => formatMoney(minor, currency)).join(' + ') : formatMoney(0);

  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-base">Expenses</CardTitle>
          <CardDescription>
            Fixed costs and real provider bills per UTC month. They feed &quot;Net after expenses&quot; and the provider
            reconciliation on the Finance page, and are never split across customers.
          </CardDescription>
        </div>
        <div className="flex items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="exp-list-month" className="text-xs" title={UTC_MONTH_HINT}>
              Month (UTC) ⓘ
            </Label>
            <Input
              id="exp-list-month"
              type="month"
              className="w-40"
              value={month}
              max={addMonth(currentUtcMonth(), 1)}
              onChange={(e) => e.target.value && setMonth(e.target.value)}
            />
          </div>
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus /> Add expense
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {state.error ? (
          <ErrorState message={state.error.message} onRetry={reload} />
        ) : state.loading && !state.items.length ? (
          <Skeleton className="h-24 w-full" />
        ) : !state.items.length ? (
          <EmptyState
            title={`No expenses for ${monthLabelUtc(month)}`}
            description="Add hosting, salaries, tools or a provider bill."
          />
        ) : (
          <>
            <p className="mb-3 text-sm text-muted-foreground">
              {monthLabelUtc(month)}: fixed{' '}
              <span className="font-medium text-foreground tabular-nums">{totalText(fixed)}</span> · provider bills{' '}
              <span className="font-medium text-foreground tabular-nums">{totalText(bills)}</span>
            </p>
            <div className={cn('-mx-6 overflow-x-auto', state.loading && 'opacity-60')}>
              <table className="w-full min-w-[720px] border-collapse text-sm">
                <thead className="border-y border-border bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-6 py-2 text-left font-medium">Category</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <th className="px-3 py-2 text-left font-medium">Note</th>
                    <th className="px-3 py-2 text-left font-medium">Added</th>
                    <th className="px-6 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {state.items.map((item) => {
                    const voided = item.status === 'VOIDED';
                    const label = `${EXPENSE_CATEGORY_LABELS[item.category] || item.category}${item.provider ? ` · ${PROVIDER_LABEL[item.provider] || item.provider}` : ''}`;
                    return (
                      <tr key={item.id} className={cn('border-t border-border', voided && 'text-muted-foreground')}>
                        <td className="px-6 py-2">
                          <p className={cn('font-medium', voided && 'line-through')}>{label}</p>
                          {voided ? (
                            <p className="text-[11px]">
                              Voided {formatLocalDateTime(item.voidedAt)} by {item.voidedBy?.name || '—'}:{' '}
                              {item.voidReason}
                            </p>
                          ) : null}
                        </td>
                        <td className={cn('px-3 py-2 text-right tabular-nums', voided && 'line-through')}>
                          {formatMoney(item.amountMinor, item.currency, { exact: true })}
                        </td>
                        <td className="max-w-[16rem] truncate px-3 py-2 text-xs" title={item.note || undefined}>
                          {item.note || '—'}
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {formatLocalDateTime(item.createdAt)}
                          <p className="text-muted-foreground">{item.createdBy?.name || '—'}</p>
                        </td>
                        <td className="px-6 py-2 text-right">
                          {voided ? (
                            <span className="rounded-full border border-slate-300 px-2 py-0.5 text-[11px]">Voided</span>
                          ) : (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Void ${label}`}
                              onClick={() =>
                                setVoidTarget({
                                  id: item.id,
                                  label: `${label}, ${formatMoney(item.amountMinor, item.currency, { exact: true })}, ${monthLabelUtc(item.month)}`,
                                })
                              }
                            >
                              <Ban /> Void
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
      <AddExpenseDialog
        open={adding}
        onOpenChange={setAdding}
        month={month}
        onDone={(m) => {
          if (m && m !== month) setMonth(m);
          else reload();
        }}
      />
      <VoidExpenseDialog target={voidTarget} onOpenChange={(o) => !o && setVoidTarget(null)} onDone={reload} />
    </Card>
  );
}
