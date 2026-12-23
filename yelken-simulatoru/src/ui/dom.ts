type Kid = Node | string | null | undefined | false;
/** Tiny element helper: h('button.main', {onclick}, 'Text'). Strings become text nodes, never markup. */
export function h<K extends string>(sel: K, props: Record<string, any> = {}, ...kids: Kid[]): HTMLElement {
  const [tag, ...cls] = sel.split('.'), e = document.createElement(tag || 'div'); if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) { if (v === undefined || v === null || v === false) continue; if (k.startsWith('on')) (e as any)[k] = v; else if (k === 'html') e.innerHTML = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : String(v)); }
  for (const c of kids) if (c) e.append(c); return e;
}
export const $ = (id: string) => document.getElementById(id)!;
export const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(`sail.${k}`); return v ? (JSON.parse(v) as T) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(`sail.${k}`, JSON.stringify(v)); } catch { /* private mode: progress lasts for this visit */ } },
};
