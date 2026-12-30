import { describeAdminShell, type AdminShellHost } from '@modules/admin-shell-cases';
import type { ReactElement, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminLayout, AdminShellProvider, useAdminStore } from '../../index.js';
import './shell.css';

function Page({ menu, url }: Pick<AdminShellHost<ReactNode>, 'menu' | 'url'>): ReactElement {
  return (
    <AdminLayout menu={menu} url={useAdminStore(url)}>
      <p>页面内容</p>
    </AdminLayout>
  );
}

describeAdminShell<ReactNode>('React', ({ shell, menu, url, container }) => {
  const root = createRoot(container);
  root.render(
    <AdminShellProvider shell={shell}>
      <Page menu={menu} url={url} />
    </AdminShellProvider>
  );
  return () => root.unmount();
});
