import { PageHeader, RequirePermission } from '@/components/shell/page';
import { FinancePage } from '@/components/finance/finance-page';

export const metadata = { title: 'Finance' };

export default function Page() {
  return (
    <RequirePermission permission="admin.finance.read">
      <PageHeader
        title="Finance"
        description="Revenue, direct cost and gross margin per customer: MRR, recognised revenue, costs by component, collected and outstanding. Months are UTC; amounts exclude GST unless marked."
      />
      <FinancePage />
    </RequirePermission>
  );
}
