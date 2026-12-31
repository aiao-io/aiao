import react from '@vitejs/plugin-react';
import { adminShellBrowserConfig } from '../../modules/admin-shell-cases/vitest-config.mjs';

export default adminShellBrowserConfig({ root: import.meta.dirname, name: 'rx-admin-react', plugins: [react()] });
