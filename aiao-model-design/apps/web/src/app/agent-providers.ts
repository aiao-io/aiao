import type { Provider } from '@angular/core';
import { HttpAgentGateway } from './adapters/agent-gateway';
import { AGENT_GATEWAY } from './model-designer/interfaces/designer.interface';

/**
 * 智能体接入：经同源 Worker 查询配置与登录状态、签发会话令牌，会话流由默认的传输工厂直连 Trigger.dev。
 *
 * `build-agent-fixture` 构建用 fileReplacements 把本文件换成 `src/e2e-fixture/agent-providers.ts`
 * 的脚本化智能体，供浏览器测试与本地预览 AI 面板；生产构建不含它。
 */
export const AGENT_PROVIDERS: Provider[] = [{ provide: AGENT_GATEWAY, useFactory: () => new HttpAgentGateway() }];
