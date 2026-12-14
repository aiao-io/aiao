import { afterNextRender, Component, ElementRef, inject, Injector, signal, viewChild } from '@angular/core';
import { Button } from '@ui-sdk/angular/button';

import { useCodingI18n } from '../../../i18n/coding-catalog';
import { useTargetCatalog } from '../../../i18n/targets-catalog';
import { CladuePairing } from '../../../services/cladue-pairing';
import { RemoteTargets, TARGET_CAPABILITIES } from '../../../services/remote-targets';
import { Icon } from '../../../shared/icon';
import { CODING_SESSION } from '../../coding/coding-session';

@Component({
  selector: 'app-remote-target-pane',
  imports: [Button, Icon],
  providers: [RemoteTargets, CladuePairing],
  templateUrl: './remote-target-pane.html',
  styleUrl: './remote-target-pane.scss'
})
export class RemoteTargetPane {
  private readonly injector = inject(Injector);
  private readonly targetName = viewChild<ElementRef<HTMLInputElement>>('targetName');
  private readonly pairCode = viewChild<ElementRef<HTMLInputElement>>('pairCode');
  private readonly addButton = viewChild<ElementRef<HTMLButtonElement>>('addButton');
  private readonly pairing = inject(CladuePairing);

  protected readonly i18n = useTargetCatalog();
  protected readonly coding = useCodingI18n();
  protected readonly chat = inject(CODING_SESSION);
  protected readonly registry = inject(RemoteTargets);
  protected readonly capKeys = {
    coding: 'targets.coding',
    terminal: 'targets.terminal',
    overlay: 'targets.overlay',
    files: 'targets.files'
  };
  protected readonly capabilities = TARGET_CAPABILITIES;
  protected readonly adding = signal(false);
  protected readonly pairingTarget = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly error = signal('');

  protected statusText(status: string): string {
    return this.coding.t(`apps.coding.${status}`);
  }

  protected toggleRegistration(): void {
    if (this.saving()) return;
    this.error.set('');
    this.adding.update(open => !open);
    this.focusAfterRender(this.adding() ? this.targetName : this.addButton);
  }

  protected togglePairing(id: string, trigger: HTMLButtonElement): void {
    if (this.pairingTarget() === id) {
      this.pairingTarget.set(null);
      trigger.focus();
      return;
    }
    this.pairingTarget.set(id);
    this.focusAfterRender(this.pairCode);
  }

  protected connect(id: string, input: HTMLInputElement): void {
    if (!this.chat.canSwitchSession() || this.chat.status() === 'connecting') return;
    const code = input.value.trim();
    if (!code) return;
    input.value = '';
    this.chat.attachPairing(this.pairing);
    void this.chat.connectTarget(this.registry, id, code);
  }

  protected disconnect(): void {
    this.pairingTarget.set(null);
    this.chat.disconnectAndForget();
  }

  protected async register(form: HTMLFormElement): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    const data = new FormData(form);
    try {
      await this.registry.register({
        name: String(data.get('name')),
        system: String(data.get('system')),
        address: String(data.get('address')),
        capabilities: data.getAll('cap').map(String),
        authorized: data.has('authorized')
      });
      this.adding.set(false);
      this.focusAfterRender(this.addButton);
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      const keys: Record<string, string> = {
        address: 'targets.addressError',
        invalid: 'targets.invalid',
        duplicate: 'targets.duplicate'
      };
      this.error.set(keys[reason] ?? 'targets.saveError');
    } finally {
      this.saving.set(false);
    }
  }

  private focusAfterRender(ref: () => ElementRef<HTMLElement> | undefined): void {
    afterNextRender(() => ref()?.nativeElement.focus(), { injector: this.injector });
  }
}
