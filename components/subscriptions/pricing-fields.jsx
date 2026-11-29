'use client';

/**
 * Plan + price part of the subscription form (Slice FIN-A, FIN13; api-contracts §13.3).
 *
 * - Plan dropdown (every role that edits subscriptions): picking a plan prefills the limits.
 * - Price, billing interval and "Meta fees paid by" need `admin.finance.write` (SUPER_ADMIN).
 *   Picking a plan also prefills its list price; the discount against the list price is shown.
 * - With `admin.finance.read` only (OPS) the price is shown read-only and never sent; a renewal
 *   then carries the previous price over on the server.
 * The form values carry `financeWrite`, so toPricingInput knows whether to send pricing.
 */
import { useEffect, useState } from 'react';
import { STAFF_PERMISSIONS, useAuth } from '@/lib/auth';
import {
  INTERVAL_LABELS,
  INTERVAL_SUFFIX,
  META_FEES_LABELS,
  financeApi,
  formatMoney,
  minorToInput,
  parseMajor,
} from '@/lib/finance';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const selectClass =
  'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

let plansCache = null;

/**
 * Every plan, inactive included (prices only for finance.read), cached for the page's lifetime.
 * The dropdown lists active plans plus the one already selected: a customer may renew a plan
 * that is no longer offered to new customers (the API allows the customer's current plan).
 */
export function usePlans(enabled = true) {
  const [state, setState] = useState({
    loading: enabled && !plansCache,
    plans: plansCache || [],
    error: null,
  });
  useEffect(() => {
    if (!enabled || plansCache) return undefined;
    let alive = true;
    financeApi
      .plans({ includeInactive: true })
      .then((data) => {
        plansCache = data?.items || [];
        if (alive) setState({ loading: false, plans: plansCache, error: null });
      })
      .catch((error) => alive && setState({ loading: false, plans: [], error }));
    return () => {
      alive = false;
    };
  }, [enabled]);
  return state;
}

export function resetPlansCache() {
  plansCache = null;
}

export function listPriceOf(plan, interval) {
  if (!plan?.pricing) return null;
  if (interval === 'MONTH') return plan.pricing.monthlyPriceMinor ?? null;
  if (interval === 'YEAR') return plan.pricing.annualPriceMinor ?? null;
  return null;
}

/** Default pricing values of a new form (unpriced, custom). */
export function pricingDefaults() {
  return {
    planCode: '',
    interval: 'MONTH',
    price: '',
    listMinor: null,
    metaFeesPaidBy: 'CUSTOMER',
    financeWrite: false,
  };
}

/** Form values from a subscription's `pricing` block (edit, renewal carry-over). */
export function pricingFromSubscription(pricing) {
  if (!pricing) return pricingDefaults();
  return {
    planCode: pricing.plan?.code || '',
    interval: pricing.interval || 'MONTH',
    price: pricing.amountMinor ? minorToInput(pricing.amountMinor) : '',
    listMinor: pricing.listAmountMinor ?? null,
    metaFeesPaidBy: pricing.metaFeesPaidBy || 'CUSTOMER',
    financeWrite: false,
  };
}

/** Pricing keys of a SubscriptionInput (create / renew / verify / new customer), or {}. */
export function toPricingInput(values) {
  if (!values.financeWrite) return {};
  const amount = parseMajor(values.price);
  const touched =
    values.planCode || amount !== null || values.interval !== 'MONTH' || values.metaFeesPaidBy !== 'CUSTOMER';
  if (!touched) return {};
  const out = {};
  if (values.planCode) out.planCode = values.planCode;
  out.pricing = { interval: values.interval, currency: 'INR' };
  if (amount !== null) out.pricing.amountMinor = amount;
  else if (!values.planCode) out.pricing.amountMinor = 0;
  out.metaFeesPaidBy = values.metaFeesPaidBy;
  return out;
}

/** PUT body keys for changed pricing (edit), or {}. */
export function pricingChanges(values, before) {
  if (!values.financeWrite) return {};
  const out = {};
  if (values.planCode !== before.planCode) out.planCode = values.planCode || null;
  const pricing = {};
  if (values.interval !== before.interval) pricing.interval = values.interval;
  const amount = parseMajor(values.price) ?? 0;
  if (amount !== (parseMajor(before.price) ?? 0)) pricing.amountMinor = amount;
  if (Object.keys(pricing).length) out.pricing = pricing;
  if (values.metaFeesPaidBy !== before.metaFeesPaidBy) out.metaFeesPaidBy = values.metaFeesPaidBy;
  return out;
}

export function validatePricing(values) {
  const errors = {};
  if (values.financeWrite) {
    const amount = parseMajor(values.price);
    if (Number.isNaN(amount) || (amount !== null && amount < 0))
      errors['pricing.amountMinor'] = 'Enter an amount in rupees, e.g. 6999 or 6999.50.';
    if (values.planCode && amount === null && values.interval === 'PERIOD')
      errors['pricing.amountMinor'] = 'Enter the price for the whole period.';
  }
  if (values.interval === 'PERIOD' && values.openEnded) errors.endsAt = 'A whole-period price needs an end date.';
  return errors;
}

function Hint({ children }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

export function PricingFields({ idPrefix, values, onChange, errors = {}, disabled }) {
  const { can } = useAuth();
  const canRead = can(STAFF_PERMISSIONS.FINANCE_READ);
  const canWrite = can(STAFF_PERMISSIONS.FINANCE_WRITE);
  const { plans, loading, error } = usePlans(true);
  const set = (patch) => onChange({ ...values, ...patch });
  const id = (name) => `${idPrefix}-${name}`;

  useEffect(() => {
    if (values.financeWrite !== canWrite) onChange({ ...values, financeWrite: canWrite });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canWrite, values.financeWrite]);

  const plan = plans.find((p) => p.code === values.planCode) || null;

  const pickPlan = (code) => {
    const next = plans.find((p) => p.code === code) || null;
    const patch = { planCode: code };
    if (next) {
      Object.assign(patch, {
        aiMonthlyReplies: String(next.limits.aiMonthlyReplies),
        voiceMonthlyMinutes: String(next.limits.voiceMonthlyMinutes),
        maxAiEmployees: String(next.limits.maxAiEmployees),
        maxSeats: String(next.limits.maxSeats),
        channels: [...next.limits.channels],
      });
      const interval = values.interval === 'PERIOD' ? 'MONTH' : values.interval;
      const list = listPriceOf(next, interval);
      Object.assign(patch, {
        interval,
        listMinor: list,
        price: list !== null ? minorToInput(list) : values.price,
      });
    } else {
      patch.listMinor = null;
    }
    set(patch);
  };

  const pickInterval = (interval) => {
    const list = listPriceOf(plan, interval);
    const followList = plan && (values.price === '' || parseMajor(values.price) === values.listMinor);
    set({
      interval,
      listMinor: list,
      ...(followList ? { price: list !== null ? minorToInput(list) : '' } : {}),
    });
  };

  const amount = parseMajor(values.price);
  const discount =
    typeof values.listMinor === 'number' && typeof amount === 'number' && amount < values.listMinor
      ? values.listMinor - amount
      : 0;

  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-3" disabled={disabled}>
      <legend className="px-1 text-xs font-medium">Plan and price</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={id('plan')} className="text-xs">
            Plan
          </Label>
          <select
            id={id('plan')}
            className={selectClass}
            value={values.planCode}
            onChange={(e) => pickPlan(e.target.value)}
            aria-invalid={errors.planCode ? true : undefined}
          >
            <option value="">Custom (no plan)</option>
            {plans
              .filter((p) => p.isActive || p.code === values.planCode)
              .map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                  {p.isActive ? '' : ' (no longer offered)'}
                  {canRead && p.pricing?.monthlyPriceMinor != null
                    ? ` · ${formatMoney(p.pricing.monthlyPriceMinor, p.pricing.currency)}/mo`
                    : ''}
                </option>
              ))}
          </select>
          {errors.planCode ? <p className="text-xs text-destructive">{errors.planCode}</p> : null}
          {error ? (
            <Hint>Couldn&apos;t load plans ({error.message}).</Hint>
          ) : loading ? (
            <Hint>Loading plans…</Hint>
          ) : (
            <Hint>
              Picking a plan fills in its limits
              {canWrite ? ' and list price' : ''}. You can still change them.
            </Hint>
          )}
        </div>

        {canWrite ? (
          <div className="space-y-1.5">
            <Label htmlFor={id('interval')} className="text-xs">
              Billing interval
            </Label>
            <select
              id={id('interval')}
              className={selectClass}
              value={values.interval}
              onChange={(e) => pickInterval(e.target.value)}
            >
              {Object.entries(INTERVAL_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <Hint>
              {values.interval === 'PERIOD'
                ? 'One price for start → end (trials, custom deals). Needs an end date.'
                : values.interval === 'YEAR'
                  ? 'Paid for 12 months; revenue is spread by day.'
                  : 'The price applies to every month.'}
            </Hint>
          </div>
        ) : null}
      </div>

      {canWrite ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={id('price')} className="text-xs">
              Agreed price (₹, excl. GST) {INTERVAL_SUFFIX[values.interval]}
            </Label>
            <Input
              id={id('price')}
              inputMode="decimal"
              placeholder="0 = free / unpriced"
              value={values.price}
              onChange={(e) => set({ price: e.target.value })}
              {...(errors['pricing.amountMinor']
                ? {
                    'aria-invalid': true,
                    'aria-describedby': `${id('price')}-error`,
                  }
                : {})}
            />
            {errors['pricing.amountMinor'] ? (
              <p id={`${id('price')}-error`} className="text-xs text-destructive">
                {errors['pricing.amountMinor']}
              </p>
            ) : typeof values.listMinor === 'number' ? (
              <Hint>
                List price {formatMoney(values.listMinor)}
                {discount > 0
                  ? ` · discount ${formatMoney(discount)} (${Math.round((discount / values.listMinor) * 100)}%)`
                  : ''}
              </Hint>
            ) : (
              <Hint>INR only for now. Leave empty or 0 for a free subscription.</Hint>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={id('meta')} className="text-xs">
              Meta fees paid by
            </Label>
            <select
              id={id('meta')}
              className={selectClass}
              value={values.metaFeesPaidBy}
              onChange={(e) => set({ metaFeesPaidBy: e.target.value })}
            >
              {Object.entries(META_FEES_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <Hint>WhatsApp fees Meta charges per message. Default: the customer&apos;s own WABA pays.</Hint>
          </div>
        </div>
      ) : canRead ? (
        <Hint>
          Price: {amount ? `${formatMoney(amount)} ${INTERVAL_SUFFIX[values.interval] || ''}` : 'not set'}. Only a Super
          Admin can change prices.
        </Hint>
      ) : null}
    </fieldset>
  );
}
