'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { customerApi, describeError } from '@/lib/customer-detail';
import { Section } from '@/components/customers/detail/overview-tab';

const OPTIONS = [
  { value: 'default', label: 'Environment default' },
  { value: 'on', label: 'On (pilot)' },
  { value: 'off', label: 'Off' },
];

const toValue = (setting) => (setting === true ? 'on' : setting === false ? 'off' : 'default');
const toSetting = (value) => (value === 'on' ? true : value === 'off' ? false : null);

/**
 * Slice CA (CA19): the per-customer pilot toggle for custom actions (the AI calls the
 * customer's own lookup API). "Environment default" = on outside production, off in
 * production. The global CUSTOM_ACTIONS_ENABLED flag must be on as well.
 */
export function CustomActionsPilot({ customer, canEdit, onUpdated }) {
  const state = customer.customActions;
  const [busy, setBusy] = useState(false);
  if (!state) return null;

  const change = async (event) => {
    const enabled = toSetting(event.target.value);
    setBusy(true);
    try {
      const updated = await customerApi.setCustomActions(customer.id, { enabled });
      onUpdated?.(updated);
      toast.success('Custom actions setting saved');
    } catch (error) {
      toast.error(describeError(error).message || 'Could not save the setting');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Features">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Custom actions</p>
          <p className="text-xs text-muted-foreground">
            The AI employee looks things up in the customer&apos;s own API.{' '}
            {state.enabled ? (
              <span className="font-medium text-emerald-600">On for this customer.</span>
            ) : (
              <span className="font-medium text-muted-foreground">Off for this customer.</span>
            )}
            {!state.globalEnabled && ' Switched off for every customer on this server (CUSTOM_ACTIONS_ENABLED).'}
          </p>
        </div>
        <label className="sr-only" htmlFor="custom-actions-pilot">
          Custom actions setting
        </label>
        <select
          id="custom-actions-pilot"
          className="h-9 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
          value={toValue(state.setting)}
          onChange={change}
          disabled={!canEdit || busy}
        >
          {OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    </Section>
  );
}
