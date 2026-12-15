/**
 * @fileoverview 协作界面用到的 ui-sdk 自定义元素登记。
 *
 * 各入口导入即登记对应标签（服务端导入什么都不做）。助手 {@link ./elements.js} 创建这些元素，面板挂载前先加载本模块；
 * 用例里每个新窗口重新加载一遍，见 `ui-sdk-dom.testing.ts`。
 */
import '@ui-sdk/web/checkbox';
import '@ui-sdk/web/dialog';
import '@ui-sdk/web/field';
import '@ui-sdk/web/input';
import '@ui-sdk/web/select';
import '@ui-sdk/web/switch';
import '@ui-sdk/web/textarea';
import '@ui-sdk/web/toast';
