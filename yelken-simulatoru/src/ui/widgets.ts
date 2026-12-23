import { clamp } from '../physics/math';
import { h } from './dom';

export const ICON: Record<string, string> = {
  pause: 'M7 4h4v16H7zM13 4h4v16h-4z', play: 'M7 4l13 8-13 8z', close: 'M6 6l12 12M18 6L6 18', check: 'M5 12.5l4.5 4.5L19 7', alert: 'M12 6v8M12 17.5v.5', back: 'M14 5l-7 7 7 7', next: 'M10 5l7 7-7 7', restart: 'M5 5v5h5M5.6 14a7 7 0 1 0 1.6-7.6L5 9', help: 'M9 9.2a3 3 0 1 1 4.2 2.9c-.8.4-1.2 1-1.2 2M12 17.6v.4', cam: 'M4 8h10v8H4zM14 11l6-3v8l-6-3', map: 'M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14', gear: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1', sound: 'M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6', full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', wind: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3',
};
export const icon = (n: string) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); if (n === 'pause' || n === 'play') s.classList.add('solid'); const p = document.createElementNS(s.namespaceURI!, 'path') as SVGPathElement; p.setAttribute('d', ICON[n]); s.append(p); return s; };
export const button = (cls: string, label: string, on: () => void, ic?: string, key?: string) => { const b = h(`button${cls ? '.' + cls : ''}`, { type: 'button', onclick: (e: Event) => { on(); (e.currentTarget as HTMLElement).blur(); }, title: key ? `${label} (${key})` : undefined }, ic ? icon(ic) : null, label && h('span', {}, label), key ? h('kbd', {}, key) : null) as HTMLButtonElement; return b; };
export const iconButton = (label: string, ic: string, on: () => void, key?: string) => h('button.icon', { type: 'button', 'aria-label': label, title: key ? `${label} (${key})` : label, onclick: (e: Event) => { on(); (e.currentTarget as HTMLElement).blur(); } }, icon(ic)) as HTMLButtonElement;

export interface SliderOpts { id: string; label: string; min: number; max: number; ends?: [string, string]; step?: number; get(): number; set(v: number): void; /** where the control should be, drawn as a green notch */ ideal?(): number | null; text(v: number): string; keys?: string; release?(): void; centre?: boolean }
/** Rope-like slider that works with mouse, touch and keyboard. */
export class Slider {
  readonly el: HTMLElement; private track: HTMLElement; private thumb: HTMLElement; private fill: HTMLElement; private notch: HTMLElement; private val: HTMLElement; private lastV = NaN; private lastI: number | null = NaN; dragging = false;
  constructor(private o: SliderOpts) {
    this.val = h('output'); this.fill = h('i.fill'); this.notch = h('i.notch'); this.thumb = h('i.thumb'); this.track = h('div.track', { role: 'slider', tabindex: 0, id: `ctl-${o.id}`, 'aria-label': o.label, 'aria-valuemin': o.min, 'aria-valuemax': o.max }, this.fill, o.centre ? h('i.mid') : null, this.notch, this.thumb);
    this.el = h('div.slider', { 'data-ctl': o.id }, h('div.head', {}, h('b', {}, o.label), o.keys ? h('kbd', {}, o.keys) : null, this.val), this.track, o.ends ? h('div.ends', {}, h('span', {}, o.ends[0]), h('span', {}, o.ends[1])) : null);
    const at = (e: PointerEvent) => { const r = this.track.getBoundingClientRect(); o.set(o.min + clamp((e.clientX - r.left - 14) / (r.width - 28), 0, 1) * (o.max - o.min)); };
    this.track.onpointerdown = (e) => { e.preventDefault(); this.track.setPointerCapture(e.pointerId); this.dragging = true; at(e); }; this.track.onpointermove = (e) => { if (this.dragging) at(e); }; this.track.onpointerup = this.track.onpointercancel = () => { if (!this.dragging) return; this.dragging = false; o.release?.(); };
    this.track.onkeydown = (e) => { const d = ({ ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 } as Record<string, number>)[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); o.set(clamp(o.get() + d * (o.step ?? (o.max - o.min) / 40), o.min, o.max)); };
  }
  refresh() {
    const o = this.o, v = o.get(), i = o.ideal?.() ?? null, f = (x: number) => clamp((x - o.min) / (o.max - o.min), 0, 1);
    if (Math.abs(v - this.lastV) > (o.max - o.min) / 1500 || Number.isNaN(this.lastV)) { this.lastV = v; const p = f(v); this.thumb.style.left = `calc(14px + (100% - 28px) * ${p.toFixed(4)})`; if (o.centre) { const c = f(0); this.fill.style.left = `calc(14px + (100% - 28px) * ${Math.min(c, p).toFixed(4)})`; this.fill.style.width = `calc((100% - 28px) * ${Math.abs(p - c).toFixed(4)})`; } else this.fill.style.width = `calc(14px + (100% - 28px) * ${p.toFixed(4)})`; this.val.textContent = o.text(v); this.track.setAttribute('aria-valuenow', v.toFixed(2)); this.track.setAttribute('aria-valuetext', o.text(v)); }
    if (i !== this.lastI) { this.lastI = i; this.notch.style.display = i === null ? 'none' : ''; if (i !== null) this.notch.style.left = `calc(14px + (100% - 28px) * ${f(i).toFixed(4)})`; }
  }
}
export function segment(id: string, label: string, opts: [string | number, string][], get: () => string | number, set: (v: any) => void) {
  const btns = opts.map(([v, t]) => h('button', { type: 'button', onclick: (e: Event) => { set(v); refresh(); (e.currentTarget as HTMLElement).blur(); } }, t)); const el = h('div.seg', { 'data-ctl': id, role: 'group', 'aria-label': label }, h('b', {}, label), h('div.opts', {}, ...btns)); const refresh = () => { const g = get(); opts.forEach(([v], i) => btns[i].setAttribute('aria-pressed', String(v === g))); }; refresh(); return { el, refresh };
}
export function toggle(id: string, label: string, note: string, get: () => boolean, set: (v: boolean) => void) { const b = h('button.switch', { type: 'button', role: 'switch', id: `set-${id}`, 'aria-checked': String(get()), onclick: () => { set(!get()); b.setAttribute('aria-checked', String(get())); } }, h('span', {}, h('b', {}, label), note ? h('small', {}, note) : null), h('i')); return b; }
