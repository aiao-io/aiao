import { StrictMode } from 'react';
import * as ReactDOM from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { bindWorkbenchDescription } from './app/i18n/workbench-i18n';
import { routes } from './app/router';
import { navigatorFor } from './app/shell/router-navigator';
import { bindWorkbenchNavigator, workbenchShell } from './app/shell/workbench-shell';
import { getRootElement } from './main-root';

import './styles.css';

const basename = import.meta.env.BASE_URL;

const router = createBrowserRouter(routes, { basename });

bindWorkbenchNavigator(navigatorFor(router));
// 首次渲染之前就绑定浏览器：主题、布局变量在第一帧就位，避免闪烁
workbenchShell.attach();
const stopDescription = bindWorkbenchDescription(workbenchShell.i18n, document);

const root = ReactDOM.createRoot(getRootElement(document));

root.render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    stopDescription();
    root.unmount();
    workbenchShell.destroy();
  });
}
