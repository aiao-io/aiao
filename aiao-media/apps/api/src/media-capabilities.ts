import {
  validateMediaCapabilityCatalog,
  type MediaCapability,
  type MediaCapabilityCatalog,
  type MediaCapabilityOperation
} from '@aiao-media/api-contracts';
import { platformConfigurationEnvironment, readPlatformConfiguration } from './platform-config.ts';
import { reject } from './product-http.ts';
import { base, providerAllowlist } from './relay-input.ts';
import type { WorkerEnv } from './worker-env.ts';

export type PrivateMediaCapability = MediaCapability & {
  protocol: 'openai' | 'minimax';
  baseUrl: string;
  model: string;
  secret: string;
  path?: string;
};
/** 已注入上游凭据值的私有能力配置，只允许服务端内部使用。 */
export type ConfiguredMediaCapability = PrivateMediaCapability & { credential: string };
interface MediaCapabilityConfig {
  revision: number;
  capabilities: PrivateMediaCapability[];
}
export interface MediaCapabilitySelection {
  providerInstanceId: string;
  providerRevision: number;
  modelId: string;
  operation: MediaCapabilityOperation;
}
const privateKeys = new Set(['protocol', 'baseUrl', 'model', 'secret', 'path']);
const upstreamModel = /^[a-zA-Z0-9._:-]{1,128}$/;
const secretName = /^[A-Z][A-Z0-9_]{0,79}$/;
const pathValue = /^\/[a-zA-Z0-9._~!$&'()*+,;=:@%/-]{1,180}$/;

/**
 * 去掉接口路径末尾的 `/`，与 `base()` 去掉供应商地址末尾 `/` 同一口径。
 *
 * MiniMax 原生协议按路径后缀识别（`/t2a_v2`、`/speech_to_text`），`/t2a_v2/` 与 `/t2a_v2` 是同一个接口；
 * 不规范化就会按 OpenAI 兼容协议发出请求，并绕过 MiniMax 转写的 500 秒上限。
 */
function canonicalPath(value: string): string {
  return value.replace(/(?<=.)\/+$/, '');
}

function publicCapability(value: PrivateMediaCapability): MediaCapability {
  const publicValue = { ...value } as Record<string, unknown>;
  for (const key of privateKeys) Reflect.deleteProperty(publicValue, key);
  return publicValue as unknown as MediaCapability;
}
function parseConfig(env: WorkerEnv): MediaCapabilityConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(env.MEDIA_PLATFORM_CAPABILITIES ?? '{"revision":1,"capabilities":[]}');
  } catch {
    reject(503, '媒体能力目录配置无效。');
  }
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const revision = input?.['revision'] ?? 1;
  const values = Array.isArray(raw) ? raw : input?.['capabilities'];
  if (!Number.isSafeInteger(revision) || (revision as number) <= 0 || !Array.isArray(values) || values.length > 200)
    reject(503, '媒体能力目录配置无效。');
  let allowlist: Set<string>;
  try {
    allowlist = providerAllowlist(env);
  } catch {
    reject(503, '媒体能力供应商允许列表无效。');
  }
  const privateCapabilities: PrivateMediaCapability[] = [];
  const publicCapabilities: MediaCapability[] = [];
  for (const rawValue of values) {
    if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) reject(503, '媒体能力目录配置无效。');
    const value = rawValue as Record<string, unknown>;
    if (
      typeof value['protocol'] !== 'string' ||
      !['openai', 'minimax'].includes(value['protocol']) ||
      typeof value['baseUrl'] !== 'string' ||
      typeof value['model'] !== 'string' ||
      !upstreamModel.test(value['model']) ||
      typeof value['secret'] !== 'string' ||
      !secretName.test(value['secret']) ||
      (value['path'] !== undefined && (typeof value['path'] !== 'string' || !pathValue.test(value['path'])))
    )
      reject(503, '媒体能力目录配置无效。');
    let baseUrl: string;
    try {
      baseUrl = base(value['baseUrl']);
    } catch {
      reject(503, '媒体能力目录配置无效。');
    }
    if (!allowlist.has(baseUrl) || typeof env[value['secret']] !== 'string' || !(env[value['secret']] as string).length)
      reject(503, '媒体能力供应商或凭据尚未就绪。');
    const publicValue = { ...value } as Record<string, unknown>;
    for (const key of privateKeys) delete publicValue[key];
    let capability: MediaCapability;
    try {
      capability = validateMediaCapabilityCatalog({ revision: revision as number, capabilities: [publicValue] })
        .capabilities[0];
    } catch {
      reject(503, '媒体能力目录配置无效。');
    }
    const privateValue = {
      ...capability,
      protocol: value['protocol'] as 'openai' | 'minimax',
      baseUrl,
      model: value['model'],
      secret: value['secret'],
      ...(value['path'] !== undefined ? { path: canonicalPath(value['path'] as string) } : {})
    } as PrivateMediaCapability;
    privateCapabilities.push(privateValue);
    publicCapabilities.push(publicCapability(privateValue));
  }
  try {
    validateMediaCapabilityCatalog({ revision: revision as number, capabilities: publicCapabilities });
  } catch {
    reject(503, '媒体能力目录配置无效。');
  }
  return { revision: revision as number, capabilities: privateCapabilities };
}

/** 返回经过服务端策略裁剪的公开媒体能力目录。 */
export function mediaCapabilityCatalog(env: WorkerEnv): MediaCapabilityCatalog {
  const config = parseConfig(env);
  return validateMediaCapabilityCatalog({
    revision: config.revision,
    capabilities: config.capabilities.map(publicCapability)
  });
}

export async function configuredMediaCapabilityCatalog(env: WorkerEnv): Promise<MediaCapabilityCatalog> {
  const document = await readPlatformConfiguration(env);
  return mediaCapabilityCatalog(platformConfigurationEnvironment(env, document));
}

/** 只返回服务端内部使用的能力配置，调用方不得把私有字段写入响应或任务快照。 */
export function mediaCapability(env: WorkerEnv, selection: MediaCapabilitySelection): PrivateMediaCapability {
  const config = parseConfig(env);
  const value = config.capabilities.find(
    capability =>
      capability.providerInstanceId === selection.providerInstanceId &&
      capability.providerRevision === selection.providerRevision &&
      capability.modelId === selection.modelId &&
      capability.operation === selection.operation
  );
  if (!value) reject(400, '媒体能力不存在或已停用。');
  return value;
}

export async function configuredMediaCapability(
  env: WorkerEnv,
  selection: MediaCapabilitySelection
): Promise<ConfiguredMediaCapability> {
  const document = await readPlatformConfiguration(env);
  const runtime = platformConfigurationEnvironment(env, document);
  const capability = mediaCapability(runtime, selection);
  return { ...capability, credential: runtime[capability.secret] as string };
}
