import {
  MINIMAX_ASR_MAX_DURATION_MS,
  validateMediaCapabilityCatalog,
  type MediaCapabilityOperation
} from '@aiao-media/api-contracts';
import { structuralEqual, type EntityFormData, type FormValidationResult } from '@aiao/rxdb-model';
import { EntityFormComponent } from '@aiao/rxdb-model-angular';
import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  capabilityData,
  capabilityDefaults,
  capabilityFields,
  capabilityTarget,
  operations,
  publicFields,
  type CapabilitySummary
} from './admin-capability-fields';

export interface CapabilityCommand {
  action: 'create' | 'update' | 'delete';
  entry: Record<string, unknown>;
}

/** 去掉接口路径首尾空白与末尾的 `/`，与服务端解析能力目录同一口径：`/speech_to_text/` 就是 `/speech_to_text`。 */
function canonicalPath(value: string): string {
  return value.trim().replace(/(?<=.)\/+$/, '');
}

@Component({
  selector: 'app-admin-capability-editor',
  imports: [EntityFormComponent, FormsModule],
  template: `
    <section class="rounded-box border-base-300 grid gap-4 border p-4" aria-labelledby="capability-editor-title">
      <h3 id="capability-editor-title">{{ row() ? '编辑能力' : '新增媒体能力' }}</h3>
      @if (!row()) {
        <label
          >能力类型
          <select class="select" [ngModel]="operation()" (ngModelChange)="select($event)" name="operation">
            @for (option of options; track option[0]) {
              <option [value]="option[0]">{{ option[1] }}</option>
            }
          </select>
        </label>
      }
      <rxdb-entity-form
        #form
        [data]="data()"
        [fields]="fields()"
        [mode]="row() ? 'edit' : 'create'"
        [showActions]="false"
        (fieldChanged)="correctField($event.field)"
        (formSubmitted)="submit($event)"
        (validationErrors)="showValidation($event)"
      />
      @if (operation() === 'text-to-speech') {
        <fieldset class="grid gap-2">
          <legend>音色</legend>
          @for (voice of voices; track voice) {
            <div class="flex flex-wrap items-end gap-2">
              <label>音色 ID <input class="input" [(ngModel)]="voice.id" /></label>
              <label>音色名称 <input class="input" [(ngModel)]="voice.label" /></label>
              <button class="btn btn-sm" (click)="voices.splice($index, 1)" type="button">移除音色</button>
            </div>
          }
          <button class="btn btn-sm w-fit" (click)="voices.push({ id: '', label: '' })" type="button">添加音色</button>
        </fieldset>
      }
      @if (row(); as current) {
        <p>{{ current.credentialsConfigured ? '密钥已配置' : '尚未配置密钥' }}</p>
        <label><input class="checkbox" [(ngModel)]="replaceConnection" type="checkbox" /> 更换供应商连接</label>
        @if (!replaceConnection) {
          <label><input class="checkbox" [(ngModel)]="replaceKey" type="checkbox" /> 更换 API Key</label>
        }
      }
      @if (!row() || replaceConnection) {
        <fieldset class="grid gap-2">
          <legend>供应商连接</legend>
          <label
            >协议
            <select class="select" [(ngModel)]="protocol">
              <option value="minimax">MiniMax</option>
              <option value="openai">OpenAI 兼容</option>
            </select></label
          >
          <label>供应商地址 <input class="input" [(ngModel)]="baseUrl" name="providerBase" type="url" /></label>
          <label>接口路径 <input class="input" [(ngModel)]="path" name="providerPath" /></label>
          <label>上游模型 <input class="input" [(ngModel)]="model" name="upstreamModel" /></label>
        </fieldset>
      }
      @if (!row() || replaceKey || replaceConnection) {
        <label
          >API Key
          <input class="input" [(ngModel)]="key" autocomplete="new-password" name="providerKey" type="password"
        /></label>
      }
      @if (error(); as message) {
        <p class="text-error" role="alert">{{ message }}</p>
      }
      <div class="flex gap-2">
        <button class="btn btn-primary" (click)="form.onSubmit()" type="button">保存能力</button>
        <button class="btn" (click)="cancelled.emit()" type="button">取消</button>
      </div>
    </section>
  `
})
export class AdminCapabilityEditorComponent {
  private readonly invalidInputs = new Map<string, string>();
  readonly row = input<CapabilitySummary | null>(null);
  readonly saved = output<CapabilityCommand>();
  readonly cancelled = output<void>();
  readonly options = Object.entries(operations);
  readonly operation = signal<MediaCapabilityOperation>('speech-to-text');
  readonly fields = computed(() => capabilityFields(this.operation()));
  readonly data = signal<EntityFormData>({});
  readonly error = signal('');
  voices: { id: string; label: string }[] = [];
  replaceConnection = false;
  replaceKey = false;
  protocol = '';
  baseUrl = '';
  path = '';
  model = '';
  key = '';

  constructor() {
    effect(() => {
      const row = this.row();
      untracked(() => this.select(row?.operation ?? 'speech-to-text', row));
    });
  }

  select(operation: MediaCapabilityOperation, row: CapabilitySummary | null = null): void {
    const native = operation === 'speech-to-text' || operation === 'text-to-speech';
    this.invalidInputs.clear();
    this.operation.set(operation);
    this.data.set(row ? capabilityData(row) : capabilityDefaults(operation));
    this.voices =
      row?.operation === 'text-to-speech' ?
        structuredClone(row.parameters.voices)
      : [{ id: 'male-qn-qingse', label: '青涩青年' }];
    this.protocol = native ? 'minimax' : 'openai';
    this.baseUrl = !row && native ? 'https://api.minimaxi.com/v1' : '';
    this.model =
      row ? ''
      : operation === 'speech-to-text' ? 'asr-1.0'
      : operation === 'text-to-speech' ? 'speech-2.8-hd'
      : '';
    const paths = {
      'speech-to-text': '/speech_to_text',
      'text-to-speech': '/t2a_v2',
      'text-to-music': '/audio/music',
      'text-to-video': '/video/generations'
    };
    this.path = row ? '' : paths[operation];
    this.key = '';
    this.replaceKey = false;
    this.replaceConnection = false;
    this.error.set('');
  }

  showValidation(result: FormValidationResult): void {
    for (const error of result.errors) {
      if (error.reason?.kind === 'parse') this.invalidInputs.set(error.field, error.message);
    }
    this.error.set(result.errors[0].message);
  }

  correctField(field: string): void {
    this.invalidInputs.delete(field);
    this.error.set(this.invalidInputs.values().next().value ?? '');
  }

  submit(data: EntityFormData): void {
    if (this.invalidInputs.size) {
      this.error.set([...this.invalidInputs.values()].join('；'));
      return;
    }
    const row = this.row();
    const fields = publicFields(this.operation(), data, this.voices);
    const modelId = row?.modelId ?? this.model.trim();
    try {
      validateMediaCapabilityCatalog({
        revision: 1,
        capabilities: [
          {
            ...fields,
            modelId,
            providerInstanceId: row?.providerInstanceId ?? crypto.randomUUID(),
            providerRevision: row?.providerRevision ?? 1
          }
        ]
      });
    } catch {
      this.error.set('请检查能力名称、模型、积分、输入输出上限和可选参数。');
      return;
    }
    const changes: Record<string, unknown> = {};
    if (row) {
      const original = publicFields(
        row.operation,
        capabilityData(row),
        row.operation === 'text-to-speech' ? row.parameters.voices : []
      );
      for (const [name, value] of Object.entries(fields)) {
        if (!structuralEqual(value, original[name as keyof typeof original])) changes[name] = value;
      }
    } else Object.assign(changes, fields, { modelId });
    if (
      (!row || this.replaceConnection) &&
      this.operation() === 'speech-to-text' &&
      this.protocol === 'minimax' &&
      canonicalPath(this.path).endsWith('/speech_to_text') &&
      Number(data['maxDurationMs']) > MINIMAX_ASR_MAX_DURATION_MS
    ) {
      this.error.set('MiniMax 语音转文字最长支持 500 秒，请降低输入时长上限。');
      return;
    }
    if (!row || this.replaceConnection) {
      const url = URL.parse(this.baseUrl.trim());
      if (
        !url ||
        url.protocol !== 'https:' ||
        url.search ||
        url.hash ||
        url.username ||
        url.password ||
        !/^\/[a-zA-Z0-9._~!$&'()*+,;=:@%/-]{1,180}$/.test(this.path.trim()) ||
        !/^[a-zA-Z0-9._:-]{1,128}$/.test(this.model.trim())
      ) {
        this.error.set('请填写 HTTPS 供应商地址、以 / 开头的接口路径和上游模型。');
        return;
      }
      Object.assign(changes, {
        protocol: this.protocol,
        baseUrl: url.href.replace(/\/+$/, ''),
        path: canonicalPath(this.path),
        model: this.model.trim()
      });
    }
    if (!row || this.replaceKey || this.replaceConnection) {
      if (!this.key.trim()) {
        this.error.set('请填写本次连接使用的 API Key。');
        return;
      }
      changes['apiKey'] = this.key.trim();
    }
    if (!Object.keys(changes).length) {
      this.error.set('尚未修改能力。');
      return;
    }
    this.error.set('');
    this.saved.emit(
      row ?
        { action: 'update', entry: { target: capabilityTarget(row), changes } }
      : { action: 'create', entry: changes }
    );
  }
}
