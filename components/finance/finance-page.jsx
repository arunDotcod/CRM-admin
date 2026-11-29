'use client';

/**
 * Finance page (Slice FIN-A FIN14 + FIN-B FIN26; plan §7.1, api-contracts §15.7 / §15.10).
 * KPI tiles for the selected UTC month (revenue, direct cost, gross margin, collected,
 * outstanding), a 12-month revenue vs direct cost chart, the cost mix by component with the
 * estimated share, and the customers table (default: lowest margin % first) with flags.
 * Super admins can rebuild costs for a date range (cost rollup).
 *
 * FIN-C (FIN35, plan §7.1): a "Net after expenses" tile (finance.read) and, for SUPER_ADMIN
 * (admin.finance.write; the API sends `providers` only to them), the Provider reconciliation
 * panel: estimated vs billed per provider and UTC month, variance beyond ±15 % highlighted.
 *
 * Chart colours: dataviz categorical slots in fixed order (revenue = slot 1, cost = slot 2;
 * cost components = slots 1–6 via COST_COMPONENTS). One y-axis per chart; margin % is in the
 * tooltip and the tables, never on a second scale. The tables carry every number, so colour is
 * never the only channel.
 */
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Download, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { STAFF_PERMISSIONS, useAuth } from '@/lib/auth';
import { customerDetailPath } from '@/lib/customers';
import {
  COMPONENT_LABEL,
  COSTS_HINT,
  COST_COMPONENTS,
  FINANCE_FIELD_COPY,
  FLAG_META,
  INTERVAL_SUFFIX,
  NET_HINT,
  PROVIDER_LABEL,
  UTC_MONTH_HINT,
  addMonth,
  currentUtcMonth,
  financeApi,
  formatLocalDateTime,
  formatMoney,
  formatMoneyShort,
  formatPct,
  marginSortValue,
  monthLabel,
  monthLabelUtc,
  utcDay,
} from '@/lib/finance';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/common/states';
import { FlagChip } from '@/components/customers/detail/finance-tab';
import { FormDialog, useSubmit } from '@/components/customers/detail/dialog-kit';
import { FieldError } from '@/components/subscriptions/subscription-form';

const REVENUE = '#2a78d6';
const COST = '#eb6834';

function Delta({ now, before, invert = false, pct: asPct = false }) {
  if (typeof before !== 'number' || before === now)
    return <span className="text-[11px] text-muted-foreground">no change</span>;
  const up = now > before;
  const good = invert ? !up : up;
  const pct = !asPct && before ? Math.round(((now - before) / Math.abs(before)) * 100) : null;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-[11px]', good ? 'text-emerald-700' : 'text-red-700')}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {asPct ? `${Math.abs(Math.round((now - before) * 10) / 10)} pts` : formatMoneyShort(Math.abs(now - before))}
      {pct !== null ? ` (${pct > 0 ? '+' : ''}${pct}%)` : ''} vs last month
    </span>
  );
}

function Kpi({ label, value, title, children }) {
  return (
    <div className="rounded-xl border border-border bg-background px-4 py-3" title={title}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      <div className="mt-0.5 min-h-[16px]">{children}</div>
    </div>
  );
}

function niceMax(value) {
  if (value <= 0) return 100;
  const pow = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 2.5, 5, 10].find((s) => s * pow >= value) * pow;
}

const shortMonth = (month) => monthLabel(month).replace(' 20', " '");

function TrendChart({ months, currency }) {
  const [hover, setHover] = useState(null);
  const W = 720;
  const H = 220;
  const pad = { l: 64, r: 8, t: 10, b: 26 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const max = niceMax(Math.max(...months.map((m) => Math.max(m.recognizedMinor, m.directCostMinor ?? 0)), 0));
  const slot = iw / Math.max(months.length, 1);
  const bw = Math.min(18, slot * 0.32);
  const y = (v) => pad.t + ih - (Math.max(v, 0) / max) * ih;
  const ticks = [0, max / 2, max];
  if (!months.some((m) => m.recognizedMinor || m.directCostMinor))
    return <p className="py-10 text-center text-sm text-muted-foreground">No revenue or costs in this range yet.</p>;
  const h = hover !== null ? months[hover] : null;
  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap gap-4 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: REVENUE }} />
          Recognised revenue (excl. GST)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: COST }} />
          Direct cost
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label="Recognised revenue and direct cost per UTC month"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={pad.l}
              x2={W - pad.r}
              y1={y(t)}
              y2={y(t)}
              stroke="currentColor"
              className="text-border"
              strokeWidth="1"
            />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[10px]">
              {formatMoneyShort(t, currency)}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const cx = pad.l + slot * i + slot / 2;
          const cost = m.directCostMinor ?? 0;
          return (
            <g key={m.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill="transparent" />
              <rect
                x={cx - bw - 1}
                y={y(m.recognizedMinor)}
                width={bw}
                height={pad.t + ih - y(m.recognizedMinor)}
                rx="2"
                fill={REVENUE}
                opacity={hover === null || hover === i ? 1 : 0.45}
              />
              <rect
                x={cx + 1}
                y={y(cost)}
                width={bw}
                height={pad.t + ih - y(cost)}
                rx="2"
                fill={COST}
                opacity={hover === null || hover === i ? 1 : 0.45}
              />
              <text x={cx} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[10px]">
                {shortMonth(m.month)}
              </text>
            </g>
          );
        })}
      </svg>
      {h ? (
        <div className="pointer-events-none absolute right-2 top-0 rounded-md border border-border bg-background px-3 py-2 text-xs shadow-sm">
          <p className="font-medium">{monthLabelUtc(h.month)}</p>
          <p>Recognised {formatMoney(h.recognizedMinor, currency)}</p>
          <p>Direct cost {formatMoney(h.directCostMinor ?? 0, currency)}</p>
          <p>
            Gross margin {formatMoney(h.grossMarginMinor ?? 0, currency)} ({formatPct(h.grossMarginPct)})
          </p>
          <p className="text-muted-foreground">Collected {formatMoney(h.collectedMinor, currency)}</p>
        </div>
      ) : null}
    </div>
  );
}

/** Stacked bars: each month's direct cost by component (2px surface gap between segments). */
function CostMixChart({ months, currency }) {
  const [hover, setHover] = useState(null);
  const W = 720;
  const H = 200;
  const pad = { l: 64, r: 8, t: 10, b: 26 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const parts = (m) =>
    COST_COMPONENTS.map((c) => ({
      ...c,
      value: m.costs?.components?.find((x) => x.component === c.key)?.inDirectCostMinor ?? 0,
    }));
  const max = niceMax(Math.max(...months.map((m) => m.directCostMinor ?? 0), 0));
  const slot = iw / Math.max(months.length, 1);
  const bw = Math.min(26, slot * 0.5);
  const scale = (v) => (Math.max(v, 0) / max) * ih;
  const present = COST_COMPONENTS.filter((c) => months.some((m) => parts(m).find((p) => p.key === c.key).value));
  if (!present.length)
    return <p className="py-10 text-center text-sm text-muted-foreground">No costs recorded in this range yet.</p>;
  const h = hover !== null ? months[hover] : null;
  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap gap-4 text-xs">
        {present.map((c) => (
          <span key={c.key} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: c.color }} />
            {c.label}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label="Direct cost per UTC month by component"
      >
        {[0, max / 2, max].map((t) => (
          <g key={t}>
            <line
              x1={pad.l}
              x2={W - pad.r}
              y1={pad.t + ih - scale(t)}
              y2={pad.t + ih - scale(t)}
              stroke="currentColor"
              className="text-border"
              strokeWidth="1"
            />
            <text
              x={pad.l - 6}
              y={pad.t + ih - scale(t) + 4}
              textAnchor="end"
              className="fill-muted-foreground text-[10px]"
            >
              {formatMoneyShort(t, currency)}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const cx = pad.l + slot * i + slot / 2;
          let base = pad.t + ih;
          return (
            <g
              key={m.month}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              opacity={hover === null || hover === i ? 1 : 0.45}
            >
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill="transparent" />
              {parts(m)
                .filter((p) => p.value > 0)
                .map((p) => {
                  const height = scale(p.value);
                  base -= height;
                  return (
                    <rect
                      key={p.key}
                      x={cx - bw / 2}
                      y={base}
                      width={bw}
                      height={Math.max(height - 2, 0.5)}
                      fill={p.color}
                    />
                  );
                })}
              <text x={cx} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[10px]">
                {shortMonth(m.month)}
              </text>
            </g>
          );
        })}
      </svg>
      {h ? (
        <div className="pointer-events-none absolute right-2 top-0 rounded-md border border-border bg-background px-3 py-2 text-xs shadow-sm">
          <p className="font-medium">{monthLabelUtc(h.month)}</p>
          {parts(h)
            .filter((p) => p.value)
            .map((p) => (
              <p key={p.key}>
                {p.label} {formatMoney(p.value, currency)}
              </p>
            ))}
          <p className="font-medium">Direct cost {formatMoney(h.directCostMinor ?? 0, currency)}</p>
          <p className="text-muted-foreground">{formatPct(h.costs?.estimatedSharePct)} estimated</p>
        </div>
      ) : null}
    </div>
  );
}

function RebuildCostsDialog({ open, onOpenChange }) {
  const [v, setV] = useState({ from: '', to: '' });
  const [errors, setErrors] = useState({});
  const submit = useSubmit();
  useEffect(() => {
    if (open) {
      const today = utcDay();
      setV({ from: `${today.slice(0, 7)}-01`, to: today });
      setErrors({});
      submit.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const onSubmit = async () => {
    const e = {};
    if (!v.from) e.from = 'Pick a start day.';
    if (!v.to) e.to = 'Pick an end day.';
    if (v.from && v.to && v.from > v.to) e.from = FINANCE_FIELD_COPY.from_after_to;
    else if (v.from && v.to && (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 + 1 > 92)
      e.from = FINANCE_FIELD_COPY.range_too_long;
    setErrors(e);
    if (Object.keys(e).length) return;
    const result = await submit.run(() => financeApi.costRollup(v.from, v.to));
    if (!result) return;
    toast.success('Cost rebuild queued', {
      description: `${result.days} day(s), job ${result.jobId}. Figures update within a few minutes.`,
    });
    onOpenChange(false);
  };
  const err = { ...submit.fieldErrors, ...errors };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Rebuild costs"
      description="Recomputes AI, transcription, voice and WhatsApp costs for these UTC days with the current rate card. Use it after changing cost rates. Embedding costs are kept as recorded."
      submitLabel="Queue rebuild"
      busy={submit.busy}
      error={submit.error}
      onSubmit={onSubmit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="rollup-from" className="text-xs">
            From (UTC day)
          </Label>
          <Input
            id="rollup-from"
            type="date"
            value={v.from}
            max={utcDay()}
            onChange={(e) => setV((c) => ({ ...c, from: e.target.value }))}
            aria-invalid={err.from ? true : undefined}
          />
          <FieldError>{FINANCE_FIELD_COPY[err.from] || err.from}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rollup-to" className="text-xs">
            To (UTC day)
          </Label>
          <Input
            id="rollup-to"
            type="date"
            value={v.to}
            max={utcDay()}
            onChange={(e) => setV((c) => ({ ...c, to: e.target.value }))}
            aria-invalid={err.to ? true : undefined}
          />
          <FieldError>{FINANCE_FIELD_COPY[err.to] || err.to}</FieldError>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">At most 92 days, not in the future.</p>
    </FormDialog>
  );
}

const COLUMNS = [
  { key: 'name', label: 'Customer', align: 'left' },
  { key: 'plan', label: 'Plan', align: 'left' },
  { key: 'mrrMinor', label: 'MRR' },
  { key: 'revenueMinor', label: 'Revenue' },
  { key: 'directCostMinor', label: 'Cost' },
  { key: 'grossMarginMinor', label: 'Margin' },
  { key: 'grossMarginPct', label: 'Margin %' },
  { key: 'aiUsedPct', label: 'AI used' },
  { key: 'voiceUsedPct', label: 'Voice used' },
  { key: 'outstandingMinor', label: 'Outstanding' },
];

/** FIN-C: estimated vs billed per provider × UTC month (SUPER_ADMIN; `months[].providers`). */
function ProviderReconciliation({ months, currency, warnPct }) {
  const rows = [...months]
    .reverse()
    .flatMap((m) =>
      (m.providers || [])
        .filter((p) => p.billedMinor !== null || p.estimatedMinor > 0)
        .map((p) => ({ ...p, month: m.month })),
    );
  const outside = rows.filter((r) => r.outsideTolerance).length;
  return (
    <section className="rounded-xl border border-border bg-background" aria-labelledby="recon-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h2 id="recon-title" className="text-sm font-semibold">
          Provider reconciliation (UTC)
        </h2>
        <p className="text-xs text-muted-foreground">
          Our cost estimates vs the provider bills in Settings → Expenses. Beyond ±{warnPct}% means the rates need
          adjusting.{outside ? ` ${outside} outside tolerance.` : ''}
        </p>
      </div>
      {!rows.length ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">
          No estimated provider costs or bills in this range.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-left font-medium" title={UTC_MONTH_HINT}>
                  Month (UTC)
                </th>
                <th className="px-3 py-2 text-left font-medium">Provider</th>
                <th className="px-3 py-2 text-right font-medium">Estimated</th>
                <th className="px-3 py-2 text-right font-medium">Billed</th>
                <th className="px-3 py-2 text-right font-medium">Variance</th>
                <th className="px-4 py-2 text-right font-medium">Variance %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={`${r.month}-${r.provider}`}
                  className={cn('border-t border-border', r.outsideTolerance && 'bg-amber-50/70')}
                >
                  <td className="whitespace-nowrap px-4 py-2">{monthLabelUtc(r.month)}</td>
                  <td className="px-3 py-2">
                    <p className="font-medium">{PROVIDER_LABEL[r.provider] || r.provider}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {r.components.map((c) => COMPONENT_LABEL[c] || c).join(', ')}
                    </p>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatMoney(r.estimatedMinor, currency)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {r.billedMinor === null ? (
                      <span className="text-xs text-muted-foreground">No bill entered</span>
                    ) : (
                      formatMoney(r.billedMinor, currency)
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {r.varianceMinor === null
                      ? '—'
                      : `${r.varianceMinor > 0 ? '+' : ''}${formatMoney(r.varianceMinor, currency)}`}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">
                    {r.billedMinor === null ? (
                      '—'
                    ) : (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1',
                          r.outsideTolerance && 'font-semibold text-amber-900',
                        )}
                      >
                        {r.outsideTolerance ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                        {r.variancePct === null
                          ? 'nothing estimated'
                          : `${r.variancePct > 0 ? '+' : ''}${formatPct(r.variancePct)}`}
                        {r.outsideTolerance ? <span className="sr-only"> (beyond ±{warnPct}%)</span> : null}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function sortValue(row, key) {
  if (key === 'plan') return row.plan?.name || 'zzz';
  if (key === 'name') return row.name.toLowerCase();
  if (key === 'grossMarginPct') return marginSortValue(row);
  if (key === 'aiUsedPct' || key === 'voiceUsedPct') return row[key] ?? -1;
  return row[key] ?? 0;
}

const FLAG_FILTERS = [
  ['negative_margin', 'negativeMargin'],
  ['thin_margin', 'thinMargin'],
  ['estimate_gap', 'estimateGap'],
  ['upsell', 'upsell'],
  ['unpriced', 'unpriced'],
  ['overdue', 'overdue'],
  ['trial', null],
];

export function FinancePage() {
  const { can } = useAuth();
  const canWrite = can(STAFF_PERMISSIONS.FINANCE_WRITE);
  const [to, setTo] = useState(currentUtcMonth());
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [sort, setSort] = useState({ key: 'grossMarginPct', dir: 'asc' });
  const [flag, setFlag] = useState('all');
  const [downloading, setDownloading] = useState(false);
  const [rebuild, setRebuild] = useState(false);
  const from = addMonth(to, -11);

  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    financeApi
      .summary({ from, to })
      .then((data) => alive && setState({ loading: false, data, error: null }))
      .catch((error) => alive && setState({ loading: false, data: null, error }));
    return () => {
      alive = false;
    };
  }, [from, to, attempt]);

  const rows = useMemo(() => {
    const list = (state.data?.customers || []).filter((c) => flag === 'all' || c.flags.includes(flag));
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const va = sortValue(a, sort.key);
      const vb = sortValue(b, sort.key);
      return (va > vb ? 1 : va < vb ? -1 : 0) * dir || a.name.localeCompare(b.name);
    });
  }, [state.data, sort, flag]);

  const download = async () => {
    setDownloading(true);
    try {
      const name = await financeApi.downloadCsv({ from, to });
      toast.success('CSV downloaded', { description: name });
    } catch (error) {
      toast.error("Couldn't download the CSV", { description: error.message });
    } finally {
      setDownloading(false);
    }
  };

  const d = state.data;
  const cur = d?.currency || 'INR';
  const last = d?.months?.at(-1);
  const prev = d?.months?.at(-2);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="fin-month" className="text-xs" title={UTC_MONTH_HINT}>
            Month (UTC) ⓘ
          </Label>
          <Input
            id="fin-month"
            type="month"
            className="w-44"
            value={to}
            max={currentUtcMonth()}
            onChange={(e) => e.target.value && setTo(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {d ? (
            <p className="text-xs text-muted-foreground" title={COSTS_HINT}>
              As of {formatLocalDateTime(d.asOf)} (your time) · costs rebuilt nightly 01:30 UTC
              {d.costsUpdatedAt ? `, last written ${formatLocalDateTime(d.costsUpdatedAt)}` : ', not yet built'} ⓘ
            </p>
          ) : null}
          {canWrite ? (
            <Button variant="outline" size="sm" onClick={() => setRebuild(true)}>
              <RefreshCw /> Rebuild costs
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={download} disabled={downloading}>
            <Download /> {downloading ? 'Downloading…' : 'CSV'}
          </Button>
        </div>
      </div>

      {state.error ? (
        <ErrorState message={state.error.message} onRetry={() => setAttempt((n) => n + 1)} />
      ) : !d ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {Array.from({ length: 9 }, (_, i) => (
              <Skeleton key={i} className="h-20 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-60 rounded-xl" />
          <TableSkeleton rows={6} cols={10} />
        </div>
      ) : (
        <>
          {d.otherCurrencies?.length ? (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Amounts in {d.otherCurrencies.join(', ')} are left out: they have no FX rate to {cur}. Add one in Settings
              → FX rates.
            </p>
          ) : null}
          {last?.costs?.fxFallback ? (
            <p className="rounded-md border border-yellow-300 bg-yellow-50 px-3 py-2 text-sm text-yellow-900">
              {monthLabelUtc(last.month)} has no FX rate yet, so the fallback was used (
              {last.costs.fx
                .filter((x) => x.fallback)
                .map((x) => `${x.pair} ${x.rate}`)
                .join(', ')}
              ). Set the month&apos;s rate in Settings → FX rates.
            </p>
          ) : null}
          {last?.netFx?.fxFallback || last?.netFx?.missingFx?.length ? (
            <p className="rounded-md border border-yellow-300 bg-yellow-50 px-3 py-2 text-sm text-yellow-900">
              {last.netFx.fxFallback
                ? `Expenses in ${monthLabelUtc(last.month)} were converted with the fallback FX rate (${last.netFx.fx
                    .filter((x) => x.fallback)
                    .map((x) => `${x.pair} ${x.rate}`)
                    .join(', ')}). `
                : ''}
              {last.netFx.missingFx?.length
                ? `Expenses in ${last.netFx.missingFx.join(', ')} have no FX rate and are left out of the net. `
                : ''}
              Set the month&apos;s rate in Settings → FX rates.
            </p>
          ) : null}
          <div className={cn('grid grid-cols-2 gap-3 md:grid-cols-3', state.loading && 'opacity-60')}>
            <Kpi label="MRR (now)" value={formatMoney(d.mrrMinor, cur)}>
              <span className="text-[11px] text-muted-foreground">
                {d.counts.paying} paying · ARR {formatMoneyShort(d.arrMinor, cur)}
              </span>
            </Kpi>
            <Kpi
              label={`Recognised · ${monthLabelUtc(to)}`}
              value={formatMoney(last?.recognizedMinor ?? 0, cur)}
              title={UTC_MONTH_HINT}
            >
              <Delta now={last?.recognizedMinor ?? 0} before={prev?.recognizedMinor} />
            </Kpi>
            <Kpi
              label={`Direct cost · ${monthLabel(to)}`}
              value={formatMoney(last?.directCostMinor ?? 0, cur)}
              title={COSTS_HINT}
            >
              <Delta now={last?.directCostMinor ?? 0} before={prev?.directCostMinor} invert />
            </Kpi>
            <Kpi
              label={`Gross margin · ${monthLabel(to)}`}
              value={
                <span className={(last?.grossMarginMinor ?? 0) < 0 ? 'text-red-700' : ''}>
                  {formatPct(last?.grossMarginPct)}{' '}
                  <span className="text-sm font-normal text-muted-foreground">
                    {formatMoneyShort(last?.grossMarginMinor ?? 0, cur)}
                  </span>
                </span>
              }
              title="Recognised revenue − direct cost. Fixed costs are not included (platform level)."
            >
              {typeof last?.grossMarginPct === 'number' && typeof prev?.grossMarginPct === 'number' ? (
                <Delta now={last.grossMarginPct} before={prev.grossMarginPct} pct />
              ) : (
                <span className="text-[11px] text-muted-foreground">warn below {d.marginWarnPct}%</span>
              )}
            </Kpi>
            <Kpi
              label={`Net after expenses · ${monthLabel(to)}`}
              value={
                <span className={(last?.netMinor ?? 0) < 0 ? 'text-red-700' : ''}>
                  {formatMoney(last?.netMinor ?? 0, cur)}
                </span>
              }
              title={NET_HINT}
            >
              <span className="text-[11px] text-muted-foreground">
                fixed expenses {formatMoneyShort(last?.fixedExpensesMinor ?? 0, cur)}
                {typeof last?.providerBillsMinor === 'number'
                  ? ` · bills ${formatMoneyShort(last.providerBillsMinor, cur)}`
                  : ''}
              </span>
            </Kpi>
            <Kpi
              label={`Billed · ${monthLabel(to)}`}
              value={formatMoney(last?.billedMinor ?? 0, cur)}
              title="Subscription periods starting in the month + the month's charges, excl. GST"
            >
              <Delta now={last?.billedMinor ?? 0} before={prev?.billedMinor} />
            </Kpi>
            <Kpi
              label={`Collected · ${monthLabel(to)}`}
              value={formatMoney(last?.collectedMinor ?? 0, cur)}
              title="Payments received in the month, incl. GST"
            >
              <Delta now={last?.collectedMinor ?? 0} before={prev?.collectedMinor} />
            </Kpi>
            <Kpi
              label="Outstanding (now)"
              value={
                <span className={d.outstandingMinor > 0 ? 'text-red-700' : ''}>
                  {formatMoney(d.outstandingMinor, cur)}
                </span>
              }
              title="Billed to date + 18 % GST − payments, all customers"
            >
              <span className="text-[11px] text-muted-foreground">{d.counts.overdue} overdue</span>
            </Kpi>
            <Kpi
              label={`Estimated share · ${monthLabel(to)}`}
              value={formatPct(last?.costs?.estimatedSharePct)}
              title="Share of direct cost that is an estimate (tokens × list price) or from our rate card, not reported by the provider"
            >
              <span className="text-[11px] text-muted-foreground">
                {typeof last?.costs?.estimatedSharePct === 'number'
                  ? `${formatPct(Math.round((100 - last.costs.estimatedSharePct) * 10) / 10)} provider-reported`
                  : 'no costs yet'}
              </span>
            </Kpi>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="rounded-xl border border-border bg-background">
              <div className="border-b border-border px-4 py-3">
                <h2 className="text-sm font-semibold">Revenue vs direct cost, last 12 months (UTC)</h2>
              </div>
              <div className="p-4">
                <TrendChart months={d.months} currency={cur} />
              </div>
            </section>
            <section className="rounded-xl border border-border bg-background">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
                <h2 className="text-sm font-semibold">Cost mix (UTC)</h2>
                {typeof last?.costs?.estimatedSharePct === 'number' ? (
                  <p className="text-xs text-muted-foreground">
                    {monthLabel(to)}: {formatPct(last.costs.estimatedSharePct)} estimated,{' '}
                    {formatPct(Math.round((100 - last.costs.estimatedSharePct) * 10) / 10)} provider-reported
                  </p>
                ) : null}
              </div>
              <div className="p-4">
                <CostMixChart months={d.months} currency={cur} />
                {last?.costs?.metaFeesMinor ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Meta fees {monthLabel(to)}: {formatMoney(last.costs.metaFeesMinor, cur)}, of which only customers
                    where we pay Meta count as cost.
                  </p>
                ) : null}
              </div>
            </section>
          </div>

          {canWrite && d.months.some((m) => Array.isArray(m.providers)) ? (
            <ProviderReconciliation months={d.months} currency={cur} warnPct={d.varianceWarnPct ?? 15} />
          ) : null}

          <section className="rounded-xl border border-border bg-background">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <h2 className="text-sm font-semibold">Customers · {monthLabelUtc(to)}</h2>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by flag">
                {[
                  ['all', `All (${d.customers.length})`],
                  ...FLAG_FILTERS.map(([value, countKey]) => [
                    value,
                    `${FLAG_META[value].label}${countKey ? ` (${d.counts[countKey] ?? 0})` : ''}`,
                  ]),
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={flag === value}
                    title={FLAG_META[value]?.hint}
                    onClick={() => setFlag(value)}
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-xs',
                      flag === value
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border hover:bg-muted',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {rows.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1100px] border-collapse text-sm">
                  <thead className="border-b border-border bg-muted/40">
                    <tr>
                      {COLUMNS.map((c) => {
                        const active = sort.key === c.key;
                        return (
                          <th
                            key={c.key}
                            className={cn(
                              'whitespace-nowrap px-3 py-2 text-xs font-medium text-muted-foreground',
                              c.align === 'left' ? 'text-left' : 'text-right',
                            )}
                            aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                          >
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 hover:text-foreground"
                              onClick={() =>
                                setSort({
                                  key: c.key,
                                  dir: active
                                    ? sort.dir === 'desc'
                                      ? 'asc'
                                      : 'desc'
                                    : c.key === 'grossMarginPct'
                                      ? 'asc'
                                      : 'desc',
                                })
                              }
                            >
                              {c.label}
                              {active ? (
                                sort.dir === 'asc' ? (
                                  <ArrowUp className="h-3 w-3" />
                                ) : (
                                  <ArrowDown className="h-3 w-3" />
                                )
                              ) : null}
                            </button>
                          </th>
                        );
                      })}
                      <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">Flags</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {rows.map((r) => (
                      <tr key={r.id} className="border-t border-border hover:bg-muted/30">
                        <td className="px-3 py-2">
                          <Link
                            href={`${customerDetailPath(r.id)}&tab=finance`}
                            className="font-medium hover:underline"
                          >
                            {r.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2">
                          {r.plan ? (
                            r.plan.name
                          ) : r.subscriptionId ? (
                            'Custom'
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                          {r.interval && r.interval !== 'MONTH' ? (
                            <span className="ml-1 text-xs text-muted-foreground">{INTERVAL_SUFFIX[r.interval]}</span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-right">{formatMoney(r.mrrMinor, cur)}</td>
                        <td className="px-3 py-2 text-right">{formatMoney(r.revenueMinor, cur)}</td>
                        <td className="px-3 py-2 text-right">{formatMoney(r.directCostMinor ?? 0, cur)}</td>
                        <td className={cn('px-3 py-2 text-right', (r.grossMarginMinor ?? 0) < 0 && 'text-red-700')}>
                          {formatMoney(r.grossMarginMinor ?? 0, cur)}
                        </td>
                        <td className={cn('px-3 py-2 text-right', (r.grossMarginPct ?? 0) < 0 && 'text-red-700')}>
                          {formatPct(r.grossMarginPct)}
                        </td>
                        <td className="px-3 py-2 text-right">{formatPct(r.aiUsedPct)}</td>
                        <td className="px-3 py-2 text-right">{formatPct(r.voiceUsedPct)}</td>
                        <td className={cn('px-3 py-2 text-right', r.outstandingMinor > 0 && 'text-red-700')}>
                          {formatMoney(r.outstandingMinor, cur)}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            {r.flags.map((f) => (
                              <FlagChip key={f} flag={f} />
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title={flag === 'all' ? 'No customers with subscriptions or costs yet' : 'No customers with this flag'}
                className="m-4"
              />
            )}
          </section>

          <section className="rounded-xl border border-border bg-background">
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-sm font-semibold">By month (UTC)</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-sm">
                <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium" title={UTC_MONTH_HINT}>
                      Month (UTC) ⓘ
                    </th>
                    <th className="px-3 py-2 text-right font-medium">Subscriptions</th>
                    <th className="px-3 py-2 text-right font-medium">Charges</th>
                    <th className="px-3 py-2 text-right font-medium">Recognised</th>
                    <th className="px-3 py-2 text-right font-medium">Direct cost</th>
                    <th className="px-3 py-2 text-right font-medium">Gross margin</th>
                    <th className="px-3 py-2 text-right font-medium">Margin %</th>
                    <th className="px-3 py-2 text-right font-medium">Estimated</th>
                    <th className="px-3 py-2 text-right font-medium">Billed (excl. GST)</th>
                    <th className="px-3 py-2 text-right font-medium">Collected (incl. GST)</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {[...d.months].reverse().map((m) => (
                    <tr key={m.month} className="border-t border-border">
                      <td className="px-3 py-2 font-medium" title={UTC_MONTH_HINT}>
                        {monthLabelUtc(m.month)}
                        {m.costs?.fxFallback ? (
                          <span className="ml-1 text-xs font-normal text-yellow-800" title="Fallback FX rate used">
                            · FX fallback
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right">{formatMoney(m.subscriptionMinor, cur)}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(m.chargesMinor, cur)}</td>
                      <td className="px-3 py-2 text-right font-medium">{formatMoney(m.recognizedMinor, cur)}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(m.directCostMinor ?? 0, cur)}</td>
                      <td className={cn('px-3 py-2 text-right', (m.grossMarginMinor ?? 0) < 0 && 'text-red-700')}>
                        {formatMoney(m.grossMarginMinor ?? 0, cur)}
                      </td>
                      <td className="px-3 py-2 text-right">{formatPct(m.grossMarginPct)}</td>
                      <td className="px-3 py-2 text-right">{formatPct(m.costs?.estimatedSharePct)}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(m.billedMinor, cur)}</td>
                      <td className="px-3 py-2 text-right">{formatMoney(m.collectedMinor, cur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      <RebuildCostsDialog open={rebuild} onOpenChange={setRebuild} />
    </div>
  );
}
