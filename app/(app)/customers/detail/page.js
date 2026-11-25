import { Suspense } from 'react';
import { RequirePermission } from '@/components/shell/page';
import { CustomerDetailFromQuery } from './customer-detail';

export const metadata = { title: 'Customer' };

// Static export: one page serves every customer; the id comes from `?id=` (customerDetailPath),
// and useSearchParams needs this Suspense boundary to prerender.
export default function CustomerDetailPage() {
  return (
    <RequirePermission permission="admin.customers.read">
      <Suspense fallback={null}>
        <CustomerDetailFromQuery />
      </Suspense>
    </RequirePermission>
  );
}
