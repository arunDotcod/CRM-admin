import { PageHeader, RequirePermission } from '@/components/shell/page';
import { SettingsForm } from '@/components/settings/settings-form';
import { PlansEditor } from '@/components/settings/plans-editor';
import { CostSettingsEditor } from '@/components/settings/cost-settings-editor';
import { ExpensesEditor } from '@/components/settings/expenses-editor';

export const metadata = { title: 'Settings' };

export default function Page() {
  return (
    <RequirePermission permission="admin.settings.manage">
      <PageHeader title="Settings" description="Platform settings: signup alerts, default limits, grace days, seat caps, plans, cost rates, FX rates and expenses." />
      <SettingsForm />
      {/* Slice FIN-A: the plan catalog (admin.finance.write). */}
      <PlansEditor />
      {/* Slice FIN-B: cost rates, FX rates, margin warning. */}
      <CostSettingsEditor />
      {/* Slice FIN-C: fixed costs and provider bills per UTC month (admin.finance.write). */}
      <ExpensesEditor />
    </RequirePermission>
  );
}
