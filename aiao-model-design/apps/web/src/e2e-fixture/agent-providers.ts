import type { Provider } from '@angular/core';
import { AGENT_GATEWAY } from '../app/model-designer/interfaces/designer.interface';
import { AGENT_TRANSPORT_FACTORY } from '../app/model-designer/services/agent-transport';
import { ScriptedAgentGateway, ScriptedAgentTransport } from './scripted-agent';

/**
 * `build-agent-fixture` 构建里替换 `app/agent-providers.ts` 的夹具：网关与会话传输都换成脚本化的智能体，
 * 不需要 Worker、Trigger.dev 与模型密钥就能在浏览器里走完 AI 面板的完整流程（发送、工具写入 AI 分支、
 * 提问作答、报错重试、停止、合并与丢弃）。只用于浏览器测试与本地预览，从不部署。
 */
export const AGENT_PROVIDERS: Provider[] = [
  { provide: AGENT_GATEWAY, useFactory: () => new ScriptedAgentGateway() },
  { provide: AGENT_TRANSPORT_FACTORY, useValue: () => new ScriptedAgentTransport() }
];
