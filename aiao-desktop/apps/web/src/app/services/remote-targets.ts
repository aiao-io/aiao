import { computed, inject, Injectable } from '@angular/core';
import { Preferences } from '../data/preferences';

export const TARGET_CAPABILITIES = ['coding', 'terminal', 'overlay', 'files'] as const;
export type TargetCapability = (typeof TARGET_CAPABILITIES)[number];
export interface RemoteTarget {
  readonly id: string;
  readonly name: string;
  readonly system: string;
  readonly address: string;
  readonly capabilities: readonly TargetCapability[];
}
interface Registration {
  [field: string]: unknown;
  name: string;
  system: string;
  address: string;
  capabilities: readonly string[];
  authorized: boolean;
}
const capability = (value: unknown): value is TargetCapability => TARGET_CAPABILITIES.some(item => item === value);
const label = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 100;
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** 只接受已规范化的 HTTP(S) 回环来源，不把局域网地址当成本机。 */
export function isLoopbackGatewayOrigin(origin: string): boolean {
  const url = URL.parse(origin);
  return (
    !!url && url.origin === origin && ['http:', 'https:'].includes(url.protocol) && loopbackHosts.has(url.hostname)
  );
}

function gatewayOrigin(address: string): string {
  const url = URL.parse(address);
  if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('address');
  const local = loopbackHosts.has(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('address');
  return url.origin;
}

function stored(value: unknown): value is RemoteTarget {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<RemoteTarget>;
  return (
    label(row.id) &&
    label(row.name) &&
    label(row.system) &&
    typeof row.address === 'string' &&
    row.address === gatewayOrigin(row.address) &&
    Array.isArray(row.capabilities) &&
    row.capabilities.length > 0 &&
    row.capabilities.every(capability)
  );
}

function readTargets(value: unknown): readonly RemoteTarget[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(stored)) throw new Error('corrupt');
  return value;
}

/** 从用户确认的输入生成唯一登记记录。 */
export function registerTarget(existing: unknown, submission: Registration): readonly RemoteTarget[] {
  const rows = readTargets(existing);
  const { name, system, capabilities, authorized } = submission;
  if (!authorized || !label(name) || !label(system) || !capabilities.length || !capabilities.every(capability))
    throw new Error('invalid');
  const address = gatewayOrigin(submission.address.trim());
  if (rows.some(target => target.address === address)) throw new Error('duplicate');
  return [
    ...rows,
    {
      id: crypto.randomUUID(),
      name: name.trim(),
      system: system.trim(),
      address,
      capabilities: [...new Set(capabilities)]
    }
  ];
}

const key = 'remote.targets.v1';
const present = (value: unknown): value is unknown => value !== undefined;

@Injectable()
export class RemoteTargets {
  private readonly preferences = inject(Preferences);
  readonly entries = computed(() => readTargets(this.preferences.get(key, present)));

  register(submission: Registration): Promise<void> {
    return this.preferences.update(key, present, previous => registerTarget(previous, submission));
  }
}
