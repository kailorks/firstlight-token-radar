// Renders the three screenshots from a built output folder (run main.ts first):
//   node tools/shoot.mjs [outDir=out]  ->  screenshots/1-board.png, 2-detail.png, 3-filtered.png
// Serves outDir on a local port, opens each view in headless Chrome at 1440x900 over the DevTools
// protocol, waits for body[data-ready], and saves a PNG (JPEG if a PNG would pass the 350 KB target).
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
const root = resolve(process.argv[2] ?? join(repo, 'out'));
const dest = join(repo, 'screenshots');
const chromePath = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const W = 1440, H = 900, TARGET = 350 * 1024;
const SHOTS = JSON.parse(readFileSync(join(repo, 'tools', 'shots.json'), 'utf8'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = resolve(join(root, path));
  if (!file.startsWith(root + sep) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
}).listen(0);
const origin = `http://127.0.0.1:${server.address().port}`;
const port = 9400 + (process.pid % 400);
const profile = join(tmpdir(), `firstlight-shots-${process.pid}`);
const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${W},${H}`, '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });

async function socketUrl() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await pause(150);
  }
  throw new Error('chrome did not start');
}

const ws = new WebSocket(await socketUrl());
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
});
const send = (method, params = {}) => new Promise((r) => { seq += 1; waiting.set(seq, r); ws.send(JSON.stringify({ id: seq, method, params })); });

await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
mkdirSync(dest, { recursive: true });
for (const shot of SHOTS) {
  await send('Page.navigate', { url: `${origin}/dashboard/index.html${shot.query}` });
  for (let i = 0; i < 150; i += 1) {
    const r = await send('Runtime.evaluate', { expression: 'document.body && document.body.dataset.ready', returnByValue: true });
    if (r.result?.result?.value === '1') break;
    await pause(100);
  }
  if (shot.scroll) await send('Runtime.evaluate', { expression: shot.scroll });
  await pause(300);
  let shotRes = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
  let buf = Buffer.from(shotRes.result.data, 'base64');
  let name = `${shot.name}.png`;
  if (buf.length > TARGET) {
    for (const quality of [92, 88, 84, 80]) {
      shotRes = await send('Page.captureScreenshot', { format: 'jpeg', quality, clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
      buf = Buffer.from(shotRes.result.data, 'base64');
      name = `${shot.name}.jpg`;
      if (buf.length <= TARGET) break;
    }
  }
  for (const ext of ['.png', '.jpg']) if (existsSync(join(dest, shot.name + ext))) rmSync(join(dest, shot.name + ext));
  writeFileSync(join(dest, name), buf);
  console.log(`${name}: ${(buf.length / 1024).toFixed(0)} KB  (${shot.query})`);
}
ws.close();
chrome.kill();
server.close();
setTimeout(() => { try { rmSync(profile, { recursive: true, force: true }); } catch {} process.exit(0); }, 400);
