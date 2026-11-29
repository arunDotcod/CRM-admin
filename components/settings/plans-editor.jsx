'use client';

/**
 * Settings → Plans (Slice FIN-A, FIN15; api-contracts §13.2). SUPER_ADMIN (admin.finance.write).
 * Plans are never deleted: switch "Offered" off. Editing a plan never changes existing
 * subscriptions: each keeps the price agreed when it was created (F2). INR only for now.
 */
import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { STAFF_PERMISSIONS, useAuth } from '@/lib/auth';
import { CHANNELS, CHANNEL_LABELS, formatNumber } from '@/lib/customers';
import { financeApi, formatMoney, minorToInput, parseMajor } from '@/lib/finance';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/common/states';
import { FormDialog, useSubmit } from '@/components/customers/detail/dialog-kit';
import { FieldError, LIMIT_FIELDS } from '@/components/subscriptions/subscription-form';
import { resetPlansCache } from '@/components/subscriptions/pricing-fields';

function blankPlan() {
  return {
    code: '',
    name: '',
    description: '',
    monthly: '',
    annual: '',
    aiMonthlyReplies: '1000',
    voiceMonthlyMinutes: '0',
    maxAiEmployees: '1',
    maxSeats: '2',
    channels: ['WHATSAPP', 'WEBCHAT'],
    isActive: true,
    sortOrder: '0',
  };
}

function valuesOf(plan) {
  return {
    code: plan.code,
    name: plan.name,
    description: plan.description || '',
    monthly: minorToInput(plan.pricing?.monthlyPriceMinor ?? undefined),
    annual: minorToInput(plan.pricing?.annualPriceMinor ?? undefined),
    aiMonthlyReplies: String(plan.limits.aiMonthlyReplies),
    voiceMonthlyMinutes: String(plan.limits.voiceMonthlyMinutes),
    maxAiEmployees: String(plan.limits.maxAiEmployees),
    maxSeats: String(plan.limits.maxSeats),
    channels: [...plan.limits.channels],
    isActive: plan.isActive,
    sortOrder: String(plan.sortOrder),
  };
}

function PlanDialog({ open, onOpenChange, plan, onDone }) {
  const [v, setV] = useState(null);
  const [errors, setErrors] = useState({});
  const submit = useSubmit();
  useEffect(() => {
    if (open) {
      setV(plan ? valuesOf(plan) : blankPlan());
      setErrors({});
      submit.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, plan?.id]);
  if (!v) return null;
  const set = (patch) => setV((cur) => ({ ...cur, ...patch }));

  const onSubmit = async () => {
    const e = {};
    if (!plan && !/^[A-Z][A-Z0-9_]{1,39}$/.test(v.code)) e.code = 'Capital letters, digits and _ (e.g. STARTER).';
    if (!v.name.trim()) e.name = 'Required.';
    const monthly = parseMajor(v.monthly);
    const annual = parseMajor(v.annual);
    if (Number.isNaN(monthly) || monthly < 0) e.monthlyPriceMinor = 'Enter rupees, or leave empty.';
    if (Number.isNaN(annual) || annual < 0) e.annualPriceMinor = 'Enter rupees, or leave empty.';
    for (const f of LIMIT_FIELDS) {
      const n = Number(v[f.key]);
      if (v[f.key] === '' || !Number.isInteger(n) || n < f.min || n > f.max) e[`limits.${f.key}`] = `Between ${f.min} and ${f.max.toLocaleString('en-IN')}.`;
    }
    setErrors(e);
    if (Object.keys(e).length) return;
    const body = {
      name: v.name.trim(),
      description: v.description.trim() || null,
      currency: 'INR',
      monthlyPriceMinor: monthly,
      annualPriceMinor: annual,
      limits: {
        aiMonthlyReplies: Number(v.aiMonthlyReplies),
        voiceMonthlyMinutes: Number(v.voiceMonthlyMinutes),
        maxAiEmployees: Number(v.maxAiEmployees),
        maxSeats: Number(v.maxSeats),
        channels: CHANNELS.filter((c) => v.channels.includes(c)),
      },
      isActive: v.isActive,
      sortOrder: Number(v.sortOrder) || 0,
    };
    const result = await submit.run(() =>
      plan ? financeApi.updatePlan(plan.id, body) : financeApi.createPlan({ code: v.code, ...body }),
    );
    if (!result) return;
    resetPlansCache();
    toast.success(plan ? 'Plan saved' : 'Plan created', { description: 'Existing subscriptions keep their agreed price.' });
    onOpenChange(false);
    onDone();
  };
  const err = { ...submit.fieldErrors, ...errors };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={plan ? `Edit plan ${plan.code}` : 'New plan'}
      description="Prices exclude GST, in ₹. Changes apply to new subscriptions only."
      submitLabel={plan ? 'Save plan' : 'Create plan'}
      busy={submit.busy}
      error={submit.error}
      onSubmit={onSubmit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="plan-code" className="text-xs">Code</Label>
          <Input id="plan-code" value={v.code} disabled={Boolean(plan)} onChange={(e) => set({ code: e.target.value.toUpperCase() })} aria-invalid={err.code ? true : undefined} />
          <FieldError>{err.code}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="plan-name" className="text-xs">Name</Label>
          <Input id="plan-name" maxLength={80} value={v.name} onChange={(e) => set({ name: e.target.value })} aria-invalid={err.name ? true : undefined} />
          <FieldError>{err.name}</FieldError>
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="plan-desc" className="text-xs">Description (staff only)</Label>
          <Input id="plan-desc" maxLength={500} value={v.description} onChange={(e) => set({ description: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="plan-monthly" className="text-xs">Monthly price (₹)</Label>
          <Input id="plan-monthly" inputMode="decimal" placeholder="Not sold monthly" value={v.monthly} onChange={(e) => set({ monthly: e.target.value })} aria-invalid={err.monthlyPriceMinor ? true : undefined} />
          <FieldError>{err.monthlyPriceMinor}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="plan-annual" className="text-xs">Annual price (₹)</Label>
          <Input id="plan-annual" inputMode="decimal" placeholder="Not sold annually" value={v.annual} onChange={(e) => set({ annual: e.target.value })} aria-invalid={err.annualPriceMinor ? true : undefined} />
          <FieldError>{err.annualPriceMinor}</FieldError>
        </div>
        {LIMIT_FIELDS.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`plan-${f.key}`} className="text-xs">{f.label}</Label>
            <Input id={`plan-${f.key}`} type="number" inputMode="numeric" min={f.min} max={f.max} value={v[f.key]} onChange={(e) => set({ [f.key]: e.target.value })} aria-invalid={err[`limits.${f.key}`] ? true : undefined} />
            <FieldError>{err[`limits.${f.key}`]}</FieldError>
          </div>
        ))}
        <fieldset className="space-y-2 sm:col-span-2">
          <legend className="text-xs font-medium">Channels</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {CHANNELS.map((c) => (
              <label key={c} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--brand))]" checked={v.channels.includes(c)} onChange={(e) => set({ channels: e.target.checked ? [...v.channels, c] : v.channels.filter((x) => x !== c) })} />
                {CHANNEL_LABELS[c]}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--brand))]" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} />
          Offered for new subscriptions
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="plan-sort" className="text-xs">Sort order</Label>
          <Input id="plan-sort" type="number" min={0} max={10000} value={v.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
        </div>
      </div>
    </FormDialog>
  );
}

export function PlansEditor() {
  const { can } = useAuth();
  const allowed = can(STAFF_PERMISSIONS.FINANCE_WRITE);
  const [state, setState] = useState({ loading: true, plans: [], error: null });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = new, plan = edit
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (!allowed) return undefined;
    let alive = true;
    financeApi
      .plans({ includeInactive: true })
      .then((data) => alive && setState({ loading: false, plans: data.items, error: null }))
      .catch((error) => alive && setState({ loading: false, plans: [], error }));
    return () => {
      alive = false;
    };
  }, [allowed, attempt]);

  if (!allowed) return null;
  return (
    <Card className="mt-6">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-base">Plans</CardTitle>
          <CardDescription>
            The catalog the subscription form&apos;s Plan dropdown uses. Prices exclude GST. Editing a plan never changes existing subscriptions.
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
          <Plus /> New plan
        </Button>
      </CardHeader>
      <CardContent>
        {state.error ? (
          <ErrorState message={state.error.message} onRetry={reload} />
        ) : state.loading ? (
          <Skeleton className="h-32 w-full" />
        ) : (
          <div className="-mx-6 overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-sm">
              <thead className="border-y border-border bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="px-6 py-2 text-left font-medium">Plan</th>
                  <th className="px-3 py-2 text-right font-medium">Monthly</th>
                  <th className="px-3 py-2 text-right font-medium">Annual</th>
                  <th className="px-3 py-2 text-left font-medium">Limits</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-6 py-2" />
                </tr>
              </thead>
              <tbody>
                {state.plans.map((p) => (
                  <tr key={p.id} className="border-t border-border">
                    <td className="px-6 py-2">
                      <p className="font-medium">{p.name}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{p.code}</p>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.pricing?.monthlyPriceMinor != null ? formatMoney(p.pricing.monthlyPriceMinor, p.pricing.currency) : '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{p.pricing?.annualPriceMinor != null ? formatMoney(p.pricing.annualPriceMinor, p.pricing.currency) : '—'}</td>
                    <td className="px-3 py-2 text-xs">
                      {formatNumber(p.limits.aiMonthlyReplies)} replies · {formatNumber(p.limits.voiceMonthlyMinutes)} voice min · {p.limits.maxAiEmployees} employees · {p.limits.maxSeats} seats
                      <p className="text-muted-foreground">{p.limits.channels.map((c) => CHANNEL_LABELS[c] || c).join(', ')}</p>
                    </td>
                    <td className="px-3 py-2 text-xs">{p.isActive ? 'Offered' : <span className="text-muted-foreground">Not offered</span>}</td>
                    <td className="px-6 py-2 text-right">
                      <Button size="sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>
                        <Pencil />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
      <PlanDialog open={editing !== undefined} onOpenChange={(o) => !o && setEditing(undefined)} plan={editing || null} onDone={reload} />
    </Card>
  );
}
