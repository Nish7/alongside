import { PluginSettingTab, Setting, type Plugin } from 'obsidian';
import type { Split } from './document.ts';

export interface Preferences {
  pdf: 'right' | 'left' | 'center';
  width: number;
  wide: boolean;
  gap: number;
  spacing: number;
  font: number;
  paragraph: number;
  lineHeight: number;
}
export const initial: Preferences = {
  pdf: 'right',
  width: 45,
  wide: true,
  gap: 24,
  spacing: 28,
  font: 100,
  paragraph: 8,
  lineHeight: 1.4,
};
const ranges: [Exclude<keyof Preferences, 'wide' | 'pdf'>, string, number, number, number, string][] = [
  ['width', 'Default width for writing', 20, 80, 1, '%'],
  ['lineHeight', 'Line height', 1, 2.2, 0.05, ''],
  ['font', 'Font size', 75, 130, 5, '%'],
  ['paragraph', 'Paragraph spacing', 0, 24, 1, ' px'],
  ['spacing', 'Space between pages', 4, 80, 2, ' px'],
  ['gap', 'Space between columns', 12, 60, 2, ' px'],
];
export function options(input?: unknown): Preferences {
  const saved = { ...initial };
  if (!input || typeof input !== 'object') return saved;
  const values = input as Record<string, unknown>;
  if (values.pdf === 'left' || values.pdf === 'center') saved.pdf = values.pdf;
  if (values.wide === false) saved.wide = false;
  for (const [key, , min, max] of ranges) {
    const n = values[key];
    if (typeof n === 'number' && Number.isFinite(n)) saved[key] = Math.max(min, Math.min(max, n));
  }
  return saved;
}
export const startingSplit = (prefs: Preferences): Split =>
  prefs.pdf === 'center'
    ? { percent: prefs.width, side: 'right', centered: true }
    : { percent: prefs.width, side: prefs.pdf };
export class Settings extends PluginSettingTab {
  constructor(
    private readonly plugin: Plugin,
    private prefs: Preferences,
    private commit: () => void,
  ) {
    super(plugin.app, plugin);
  }
  display() {
    const root = this.containerEl;
    root.replaceChildren();
    const setting = (name: string) => new Setting(root).setName(name);
    const p = this.prefs;
    new Setting(root).setName('New PDFs').setHeading();
    setting('PDF position').addDropdown((d) =>
      d
        .addOptions({ right: 'Right', left: 'Left', center: 'Center' })
        .setValue(p.pdf)
        .onChange((v) => {
          p.pdf = v === 'left' || v === 'center' ? v : 'right';
          this.commit();
        }),
    );
    for (const [key, label, min, max, step, unit] of ranges) {
      if (key === 'lineHeight') {
        new Setting(root).setName('Appearance').setHeading();
        setting('Use the full pane width')
          .setDesc('Keep the usual line length for surrounding Markdown.')
          .addToggle((t) =>
            t.setValue(p.wide).onChange((v) => {
              p.wide = v;
              this.commit();
            }),
          );
      }
      const row = setting(label).setDesc(p[key] + unit);
      row.addSlider((s) =>
        s
          .setLimits(min, max, step)
          .setDynamicTooltip()
          .setValue(p[key])
          .onChange((v) => {
            p[key] = v;
            row.setDesc(v + unit);
            this.commit();
          }),
      );
    }
    setting('Reset appearance and insertion defaults').addButton((b) =>
      b.setButtonText('Reset').onClick(() => {
        Object.assign(p, initial);
        this.commit();
        this.display();
      }),
    );
    root.createEl('p', {
      cls: 'setting-item-description',
      text: 'Alongside by ' + this.plugin.manifest.author,
    });
  }
}
