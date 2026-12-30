import vue from '@vitejs/plugin-vue';
import { adminShellBrowserConfig } from '../../modules/admin-shell-cases/vitest-config.mjs';

export default adminShellBrowserConfig({ root: import.meta.dirname, name: 'rx-admin-vue', plugins: [vue()] });
