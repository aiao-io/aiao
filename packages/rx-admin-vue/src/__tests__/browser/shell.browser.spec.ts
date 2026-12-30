import { describeAdminShell } from '@modules/admin-shell-cases';
import { createApp, defineComponent, h, type Component } from 'vue';
import { AdminLayout, AdminShellProvider, useAdminStore } from '../../index.js';
import './shell.css';

describeAdminShell<Component>('Vue', ({ shell, menu, url, container }) => {
  const Host = defineComponent({
    setup() {
      const current = useAdminStore(url);
      return () =>
        h(AdminShellProvider, { shell }, () => h(AdminLayout, { menu, url: current.value }, () => h('p', '页面内容')));
    }
  });
  const app = createApp(Host);
  app.mount(container);
  return () => app.unmount();
});
