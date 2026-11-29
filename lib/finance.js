/**
 * Slice FIN-A (revenue) helpers: API wrappers, money formatting and UTC month labels
 * (api-contracts §13). Money is integer minor units (paise) with a currency (F1); INR only for
 * now, so the UI refuses other currencies. Month buckets are UTC calendar months (F9): label
 * them "(UTC)" and explain the IST boundary. Timestamps are shown in the viewer's local time.
 */
import { api, apiDownload } from '@/lib/api';

const enc = encodeURIComponent;

export const financeApi = {
  plans: ({ includeInactive = false } = {}) =>
    api(`/plans${includeInactive ? '?includeInactive=true' : ''}`),
  createPlan: (body) => api('/plans', { method: 'POST', body }),
  updatePlan: (id, body) => api(`/plans/${enc(id)}`, { method: 'PUT', body }),

  customer: (id, months = 6) => api(`/customers/${enc(id)}/finance?months=${months}`),
  charges: (id) => api(`/customers/${enc(id)}/charges`),
  createCharge: (id, body) => api(`/customers/${enc(id)}/charges`, { method: 'POST', body }),
  voidCharge: (chargeId, reason) =>
    api(`/charges/${enc(chargeId)}/void`, { method: 'POST', body: { reason } }),
  payments: (id) => api(`/customers/${enc(id)}/payments`),
  createPayment: (id, body) => api(`/customers/${enc(id)}/payments`, { method: 'POST', body }),
  voidPayment: (paymentId, reason) =>
    api(`/payments/${enc(paymentId)}/void`, { method: 'POST', body: { reason } }),

  summary: ({ from, to } = {}) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return api(`/finance/summary${qs ? `?${qs}` : ''}`);
  },
  downloadCsv: ({ from, to } = {}) => {
    const params = new URLSearchParams();
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return apiDownload(`/finance/summary.csv?${params}`, { fallbackName: 'revenue.csv' });
  },
  /** Slice FIN-B: rebuild org_cost_daily for UTC days [from, to] (≤ 92). Returns { jobId }. */
  costRollup: (from, to) => api('/finance/cost-rollup', { method: 'POST', body: { from, to } }),

  /** Slice FIN-C: platform expenses and provider bills (`?month=` or from/to, UTC months). */
  expenses: ({ month, from, to } = {}) => {
    const params = new URLSearchParams();
    if (month) params.set('month', month);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return api(`/finance/expenses${qs ? `?${qs}` : ''}`);
  },
  createExpense: (body) => api('/finance/expenses', { method: 'POST', body }),
  voidExpense: (expenseId, reason) =>
    api(`/finance/expenses/${enc(expenseId)}/void`, { method: 'POST', body: { reason } }),
};

// ------------------------------------------------------------------ FIN-C expenses

export const EXPENSE_CATEGORY_LABELS = {
  PROVIDER_BILL: 'Provider bill',
  HOSTING: 'Hosting',
  SALARIES: 'Salaries',
  TOOLS: 'Tools & software',
  MARKETING: 'Marketing',
  OTHER: 'Other',
};
/** Providers a bill may name, with the cost components its bill replaces (backend net.ts). */
export const EXPENSE_PROVIDERS = [
  { key: 'OPENAI', label: 'OpenAI', components: ['LLM_REPLY', 'LLM_INTERNAL', 'EMBEDDING'] },
  { key: 'ELEVENLABS', label: 'ElevenLabs', components: ['VOICE_AGENT', 'STT'] },
  { key: 'META', label: 'Meta (WhatsApp)', components: ['WHATSAPP_META'] },
];
export const PROVIDER_LABEL = Object.fromEntries(EXPENSE_PROVIDERS.map((p) => [p.key, p.label]));
/** Currencies an expense may be entered in: the reporting currency and those with an FX pair. */
export const EXPENSE_CURRENCIES = ['INR', 'USD'];

export const NET_HINT =
  'Gross margin of all customers − fixed expenses − (provider bills − the estimates they replace). Expenses are never split across customers.';

// ------------------------------------------------------------------ FIN-B costs

/** Fixed order = dataviz categorical slots 1–6 (never cycled; colour follows the component). */
export const COST_COMPONENTS = [
  { key: 'LLM_REPLY', label: 'AI replies', color: '#2a78d6' },
  { key: 'LLM_INTERNAL', label: 'Internal AI', color: '#eb6834' },
  { key: 'EMBEDDING', label: 'Embeddings', color: '#1baf7a' },
  { key: 'STT', label: 'Transcription', color: '#eda100' },
  { key: 'VOICE_AGENT', label: 'Voice agent', color: '#e87ba4' },
  { key: 'WHATSAPP_META', label: 'WhatsApp (Meta)', color: '#008300' },
];
export const COMPONENT_LABEL = Object.fromEntries(COST_COMPONENTS.map((c) => [c.key, c.label]));
export const SOURCE_LABELS = {
  PROVIDER: 'Provider-reported',
  ESTIMATE: 'Estimate (tokens × list price)',
  RATE_CARD: 'Rate card (quantity × our rate)',
};
export const UNIT_LABELS = { tokens: 'tokens', minutes: 'min', messages: 'msgs' };

export const COSTS_HINT =
  'Costs are rebuilt nightly at 01:30 UTC for the last 4 days, so this month is at most a day behind. Embedding costs are recorded when they happen.';

/** 12.5 → "12.5%"; null → "—". */
export function formatPct(value) {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%` : '—';
}

/** Minor units that may carry fractions (cost per reply): 16.88 → "₹0.17", 0.42 → "₹0.0042". */
export function formatUnitCost(minor, currency = 'INR') {
  if (typeof minor !== 'number') return '—';
  const major = minor / 100;
  const digits = Math.abs(major) >= 1 ? 2 : Math.abs(major) >= 0.01 ? 3 : 4;
  return `${SYMBOL[currency] ?? `${currency} `}${major.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
}

/** Same order as the backend: lowest margin % first; a loss without revenue first, idle last. */
export function marginSortValue(row) {
  if (typeof row.grossMarginPct === 'number') return row.grossMarginPct;
  return (row.grossMarginMinor ?? 0) < 0 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
}

/** "Wed 29 Nov" style UTC day for inputs: `YYYY-MM-DD`. */
export function utcDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export const CURRENCIES = ['INR'];
export const GST_RATE = 0.18;

export const INTERVAL_LABELS = { MONTH: 'Monthly', YEAR: 'Yearly', PERIOD: 'Whole period' };
export const INTERVAL_SUFFIX = { MONTH: '/ month', YEAR: '/ year', PERIOD: 'for the period' };
export const META_FEES_LABELS = {
  CUSTOMER: 'Customer pays Meta',
  PASS_THROUGH: 'We pay and bill it on',
  INCLUDED: 'We pay (included)',
};
export const CHARGE_KIND_LABELS = {
  ADDON: 'Add-on pack',
  SETUP_FEE: 'Setup fee',
  OVERAGE: 'Overage',
  META_PASS_THROUGH: 'Meta fees (pass-through)',
  CREDIT: 'Credit / refund',
  OTHER: 'Other',
};
export const PAYMENT_METHOD_LABELS = {
  BANK_TRANSFER: 'Bank transfer',
  UPI: 'UPI',
  RAZORPAY_LINK: 'Razorpay link',
  CARD: 'Card',
  CASH: 'Cash',
  OTHER: 'Other',
};

const SYMBOL = { INR: '₹' };

/** 249900, 'INR' → "₹2,499" (no paise when whole) / "₹2,499.50". */
export function formatMoney(minor, currency = 'INR', { exact = false } = {}) {
  if (typeof minor !== 'number' || Number.isNaN(minor)) return '—';
  const major = minor / 100;
  const whole = Number.isInteger(major);
  const text = Math.abs(major).toLocaleString('en-IN', {
    minimumFractionDigits: whole && !exact ? 0 : 2,
    maximumFractionDigits: 2,
  });
  const sign = minor < 0 ? '−' : '';
  return `${sign}${SYMBOL[currency] ?? `${currency} `}${text}`;
}

/** Compact for tiles: ₹1.2L, ₹3.4Cr (Indian units). */
export function formatMoneyShort(minor, currency = 'INR') {
  if (typeof minor !== 'number') return '—';
  const major = Math.abs(minor / 100);
  const sign = minor < 0 ? '−' : '';
  const s = SYMBOL[currency] ?? `${currency} `;
  if (major >= 1e7) return `${sign}${s}${(major / 1e7).toFixed(2)}Cr`;
  if (major >= 1e5) return `${sign}${s}${(major / 1e5).toFixed(2)}L`;
  return formatMoney(minor, currency);
}

/** "2499.5" → 249950; '' → null; invalid → NaN. At most 2 decimals. */
export function parseMajor(text) {
  const raw = String(text ?? '').replace(/[,\s₹]/g, '');
  if (raw === '') return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) return Number.NaN;
  const [whole, frac = ''] = raw.replace('-', '').split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return raw.startsWith('-') ? -minor : minor;
}

/** 249950 → "2499.50" for an input. */
export function minorToInput(minor) {
  if (typeof minor !== 'number') return '';
  const abs = Math.abs(minor);
  const text = abs % 100 === 0 ? String(abs / 100) : (abs / 100).toFixed(2);
  return minor < 0 ? `-${text}` : text;
}

/** The GST part of a gross amount that includes 18 % GST (rounded to the paisa). */
export function gstPartOf(grossMinor) {
  return Math.round(grossMinor - grossMinor / (1 + GST_RATE));
}

export function monthLabel(month) {
  if (!/^\d{4}-\d{2}$/.test(month || '')) return month || '—';
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "Nov 2026 (UTC)" */
export function monthLabelUtc(month) {
  return `${monthLabel(month)} (UTC)`;
}

export const UTC_MONTH_HINT =
  'Months are UTC calendar months, like the usage limits. Activity between 00:00 and 05:30 IST on the 1st counts toward the previous month.';

/** Current UTC month `YYYY-MM`. */
export function currentUtcMonth(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

export function addMonth(month, n) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** Local date + time of an ISO instant (viewer's time zone). */
export function formatLocalDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatLocalDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Price text of a subscription `pricing` block: "₹6,999 / month". */
export function priceText(pricing) {
  if (!pricing) return '—';
  if (!pricing.amountMinor) return 'Free / unpriced';
  return `${formatMoney(pricing.amountMinor, pricing.currency)} ${INTERVAL_SUFFIX[pricing.interval] || ''}`.trim();
}

export const FLAG_META = {
  unpriced: {
    label: 'Unpriced',
    tone: 'warning',
    hint: 'A current subscription at ₹0 that is not a trial. Set its price on the Subscription tab.',
  },
  overdue: {
    label: 'Overdue',
    tone: 'danger',
    hint: 'Billed (incl. GST) more than 15 days ago and not covered by payments.',
  },
  trial: { label: 'Trial', tone: 'info', hint: 'Free, ending within 31 days of its start.' },
  negative_margin: {
    label: 'Negative margin',
    tone: 'danger',
    hint: 'Direct cost is higher than recognised revenue this month.',
  },
  thin_margin: {
    label: 'Thin margin',
    tone: 'warning',
    hint: 'Gross margin is below the margin warning setting (default 30 %).',
  },
  estimate_gap: {
    label: 'Estimate gap',
    tone: 'notice',
    hint: 'Some cost is guessed: AI runs on a model without a list price, voice calls without a provider cost, or the fallback FX rate was used.',
  },
  upsell: {
    label: 'Upsell',
    tone: 'info',
    hint: 'Used 80 % or more of the AI-reply or voice limit two months in a row.',
  },
};

export const FINANCE_FIELD_COPY = {
  unknown_plan: 'That plan does not exist.',
  plan_inactive: 'That plan is no longer offered.',
  currency_not_supported: 'Only INR is supported for now.',
  currency_mismatch: "The currency must match the plan's.",
  period_needs_end: 'A whole-period price needs an end date.',
  required: 'Required.',
  credit_must_be_negative: 'A credit is entered as a positive number and saved as a reduction.',
  must_be_positive: 'Enter an amount above zero.',
  month_out_of_range: 'Pick a month from 2020 up to two years ahead.',
  tax_exceeds_amount: 'GST cannot be more than the amount received.',
  in_future: 'The date cannot be in the future.',
  too_old: 'That date is too far in the past.',
  unknown_subscription: 'That subscription does not belong to this customer.',
  plan_code_taken: 'A plan with this code already exists.',
  from_after_to: 'The start must be on or before the end.',
  range_too_long: 'Pick at most 92 days.',
  provider_required: 'Pick the provider this bill is from.',
  provider_only_for_bills: 'Only provider bills name a provider.',
  month_or_range: 'Pick one month or a range, not both.',
};
