import angular from '@analogjs/vite-plugin-angular';
import { adminShellBrowserConfig } from '../../modules/admin-shell-cases/vitest-config.mjs';

export default adminShellBrowserConfig({
  root: import.meta.dirname,
  name: 'rx-admin-angular',
  plugins: [angular({ jit: true, tsconfig: `${import.meta.dirname}/tsconfig.spec.json` })]
});
