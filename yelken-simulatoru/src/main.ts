import './ui/style.css';
import { App } from './app';
import { Bay } from './world/bay';

const $ = (id: string) => document.getElementById(id)!;
const say = (t: string, f: number) => { $('load-text').textContent = t; $('load-bar').style.width = `${(f * 100).toFixed(0)}%`; };
const paint = () => new Promise<void>((r) => { let done = false; const go = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(() => setTimeout(go)); setTimeout(go, 120); });

async function boot() {
  const probe = document.createElement('canvas').getContext('webgl2'); if (!probe) throw new Error('This browser has no WebGL 2, which the 3D view needs. Try a current version of Chrome, Edge, Firefox or Safari, with hardware acceleration on.'); probe.getExtension('WEBGL_lose_context')?.loseContext();
  say('Charting the bay', 0.02); await paint(); const bay = await Bay.create((f) => say('Charting the bay', 0.02 + f * 0.4)); say('Rigging the yacht', 0.45); await paint(); const app = new App(bay, $('app')); app.menu(); say('Painting the sky', 0.6); await paint();
  for (let i = 0; i < 600; i++) { let f = 0; app.stage.onProgress = (p) => (f = p); if (app.stage.bakeStep(2)) break; say('Painting the sky', 0.6 + f * 0.38); if (i % 2) await paint(); }
  app.stage.onProgress = () => {}; $('load').remove(); (window as unknown as { sailing: App }).sailing = app; requestAnimationFrame(app.frame);
}
boot().catch((e: Error) => { console.error(e); $('load-text').textContent = e.message || 'The simulator could not start.'; $('load-bar').parentElement!.hidden = true; });
