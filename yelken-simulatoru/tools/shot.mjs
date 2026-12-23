// node tools/shot.mjs out.png "query" [width height]
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
const [out, query, w = '1280', h = '720', base = 'http://127.0.0.1:5199/dev.html'] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }); const p = await b.newPage({ viewport: { width: +w, height: +h } });
const log = []; p.on('console', (m) => { if (m.type() !== 'debug') log.push(m.text().slice(0, 1500)); }); p.on('pageerror', (e) => log.push('ERR ' + e.message));
const t = Date.now(); await p.goto(`${base}?${query}`); try { await p.waitForFunction('window.__done', null, { timeout: 170000 }); } catch { log.push('timeout'); }
console.log('ready', Date.now() - t, 'ms; frame', await p.evaluate('window.__ms')); await p.screenshot({ path: out }); console.log([...new Set(log)].slice(0, 12).join('\n')); await b.close();
