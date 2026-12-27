// Gate 6b: Real Headless Edge CDP Dual-Viewport & Dual-Tab P2P E2E Verification (Blackjack)
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'bjk-edge-'));
const debugPort = 9400 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  try { await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }); } catch {}
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  const watchErrors = (client, label) => {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  };

  // ---- 1. Desktop 1280x800 dual-pane ----
  const desk = await openTab(url + '?lang=zh-TW');
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(700);

  const dInfo = await desk.client.eval(`(() => {
    const tableRect = document.querySelector('.pane-table').getBoundingClientRect();
    const topbarRect = document.querySelector('.topbar').getBoundingClientRect();
    const sideRect = document.querySelector('.pane-side').getBoundingClientRect();
    const arenaRect = document.querySelector('.bj-arena').getBoundingClientRect();
    const dealerRect = document.getElementById('dealerZone').getBoundingClientRect();
    const seatsRect = document.getElementById('seatsArc').getBoundingClientRect();
    const dCard = document.querySelector('#dealerCards svg.pcard-svg')?.getBoundingClientRect();
    const hCard = document.querySelector('#seatsArc svg.pcard-svg')?.getBoundingClientRect();
    const evalPill = document.getElementById('evalStatusTag');
    return {
      lang: document.documentElement.lang,
      version: document.getElementById('version')?.textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      hasSide: getComputedStyle(document.querySelector('.pane-side')).display !== 'none',
      mobileTabsHidden: getComputedStyle(document.querySelector('.mobile-tabs')).display === 'none',
      tableTop: Math.round(tableRect.top),
      tableHeight: Math.round(tableRect.height),
      tableRight: Math.round(tableRect.right),
      topbarTop: Math.round(topbarRect.top),
      topbarLeft: Math.round(topbarRect.left),
      topbarWidth: Math.round(topbarRect.width),
      sideWidth: Math.round(sideRect.width),
      arenaOverflowY: Math.round(seatsRect.bottom - arenaRect.bottom),
      dealerTopClip: dealerRect.top < arenaRect.top - 1,
      dealerCardW: dCard ? Math.round(dCard.width) : 0,
      heroCardW: hCard ? Math.round(hCard.width) : 0,
      dealerSvgs: document.querySelectorAll('#dealerCards svg.pcard-svg').length,
      seatSvgs: document.querySelectorAll('#seatsArc svg.pcard-svg').length,
      undoText: document.getElementById('undoBtn')?.textContent,
      fwdText: document.getElementById('redoBtn')?.textContent,
      moreAppsHref: document.getElementById('moreAppsLink')?.getAttribute('href'),
      trackerCols: document.querySelectorAll('#rankGrid .rk-col').length,
      levelHiddenOnSolo: document.getElementById('levelSelect')?.hidden === true,
      evalPillTag: evalPill?.tagName,
      evalPillPressed: evalPill?.getAttribute('aria-pressed'),
      evalPillText: evalPill?.textContent
    };
  })()`);
  assert.equal(dInfo.lang, 'zh-TW');
  assert.match(dInfo.version, /^v\d{3,} by TaiOne$/);
  assert.equal(dInfo.overflow, false, 'Desktop horizontal overflow!');
  assert.equal(dInfo.hasSide, true);
  assert.equal(dInfo.mobileTabsHidden, true);
  assert.ok(dInfo.tableTop <= dInfo.topbarTop + 2, `Left table must align to top (table=${dInfo.tableTop}, topbar=${dInfo.topbarTop})`);
  assert.ok(dInfo.topbarLeft >= dInfo.tableRight - 2, `Topbar must sit inside right column (topbarLeft=${dInfo.topbarLeft}, tableRight=${dInfo.tableRight})`);
  assert.ok(dInfo.sideWidth >= 306 && dInfo.sideWidth <= 348, `Right sidebar width out of range: ${dInfo.sideWidth}`);
  assert.ok(dInfo.tableHeight >= 760, `Left table should span full height (got ${dInfo.tableHeight})`);
  assert.ok(dInfo.arenaOverflowY <= 2 && !dInfo.dealerTopClip, `Arena vertical clip detected (seatsBottomDelta=${dInfo.arenaOverflowY}, dealerTopClip=${dInfo.dealerTopClip})`);
  assert.ok(dInfo.dealerCardW >= 80 && dInfo.heroCardW >= 82, `Desktop cards should scale larger (dealer=${dInfo.dealerCardW}, hero=${dInfo.heroCardW})`);
  assert.equal(dInfo.evalPillTag, 'BUTTON', '#evalStatusTag must be a clickable <button>, not a fake <span>');
  assert.equal(dInfo.evalPillPressed, 'false');
  assert.equal(dInfo.levelHiddenOnSolo, true, 'levelSelect must hide on 1-seat solo table');
  assert.equal(dInfo.dealerSvgs, 2, 'Dealer must show 2 SVG cards (1 up + 1 hole back)');
  assert.equal(dInfo.seatSvgs, 2, 'Hero seat must show 2 SVG cards');
  assert.equal(dInfo.trackerCols, 13, 'Tracker must display all 13 A-K rank columns');
  assert.match(dInfo.undoText, /悔棋/);
  assert.match(dInfo.fwdText, /前進/);
  assert.doesNotMatch(dInfo.fwdText, /重做/);
  assert.equal(dInfo.moreAppsHref, 'https://peterkuo.github.io/webApps/');

  // Load puzzle p1-16-vs-10, toggle ◎ Eval via clickable #evalStatusTag pill button, verify exact EV table renders
  await desk.client.eval(`window.BlackjackApp.loadPuzzle('p1-16-vs-10')`);
  await wait(200);
  await desk.client.eval(`document.getElementById('sideTabEval').click(); document.getElementById('evalStatusTag').click()`);
  await wait(250);
  const evalCheck = await desk.client.eval(`({
    txt: document.getElementById('evalBody').textContent,
    pressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    pillTxt: document.getElementById('evalStatusTag').textContent,
    togglePressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed')
  })`);
  assert.match(evalCheck.txt, /-0\.5000/, 'Eval panel must show exact Surrender EV -0.5000');
  assert.equal(evalCheck.pressed, 'true');
  assert.equal(evalCheck.togglePressed, 'true');
  assert.equal(evalCheck.pillTxt, '開啟');
  // Toggle back off via #evalStatusTag and verify it turns off, then turn on via #evalToggleBtn
  await desk.client.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'false');
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').textContent`), '關閉');
  await desk.client.eval(`document.getElementById('evalToggleBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true');

  // Share dialog QR <svg> check
  await desk.client.eval(`document.getElementById('shareBtn').click()`);
  await wait(200);
  const qrCheck = await desk.client.eval(`(() => {
    const svg = document.querySelector('#shareQrBox svg');
    if (!svg) return { ok: false };
    const r = svg.getBoundingClientRect();
    return { ok: r.width >= 100 && r.height >= 100 && !!svg.querySelector('path'), w: r.width, h: r.height };
  })()`);
  assert.equal(qrCheck.ok, true, 'QR <svg> must render visibly');
  await desk.client.eval(`document.getElementById('shareDialog').close()`);

  // Surrender -> Test × close button on #roundResult -> Undo -> Forward symmetry + Post-round Review & Bet Adjustment (zero deadlock)
  await desk.client.eval(`document.getElementById('surrenderBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`window.BlackjackApp.getState().phase`), 'resolved');
  const closeBtnCheck = await desk.client.eval(`(() => {
    const btn = document.getElementById('resultCloseBtn');
    const ov = document.getElementById('roundResult');
    if (!btn || ov.hidden) return { ok: false, reason: 'missing or hidden' };
    const r = btn.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const hitOk = hit === btn || btn.contains(hit);
    btn.click();
    return { ok: hitOk && ov.hidden, hitTag: hit?.id || hit?.tagName, hiddenAfter: ov.hidden };
  })()`);
  assert.equal(closeBtnCheck.ok, true, '#resultCloseBtn must be clickable and hide #roundResult: ' + JSON.stringify(closeBtnCheck));
  const reviewCheck = await desk.client.eval(`(() => {
    const betHidden = document.getElementById('betControls').hidden;
    const before = window.BlackjackApp.getState().pendingBet;
    document.querySelector('.chip-btn[data-chip="25"]').click();
    const after = window.BlackjackApp.getState().pendingBet;
    return { betHidden, before, after, dealDisabled: document.getElementById('dealBtn').disabled };
  })()`);
  assert.equal(reviewCheck.betHidden, false, 'Post-round betControls must stay visible after closing result');
  assert.equal(reviewCheck.dealDisabled, false, 'Next Round button must stay enabled after closing result');
  assert.equal(reviewCheck.after, reviewCheck.before + 25, 'Chip adjustment must work in resolved phase');
  await desk.client.eval(`document.getElementById('undoBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.BlackjackApp.getState().phase`), 'playing');
  await desk.client.eval(`document.getElementById('redoBtn').click()`);
  await wait(150);
  assert.equal(await desk.client.eval(`window.BlackjackApp.getState().phase`), 'resolved');

  // Record Export -> Paste Import roundtrip (#ioDialog)
  await desk.client.eval(`document.getElementById('ioBtn').click()`);
  await wait(150);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^BLACKJACK-RECORD v1/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(200);
  assert.equal(await desk.client.eval(`document.getElementById('ioDialog').open`), false);

  // 4-seat multiplayer solo check: consistent seat compass labels ("玩家 1（你）") + 0px overflow
  await desk.client.eval(`document.getElementById('modeBtn').click(); document.getElementById('rPlayerCount').value = '4'; document.getElementById('applyModeBtn').click();`);
  await wait(600);
  const seat4Check = await desk.client.eval(`({
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    seatNames: Array.from(document.querySelectorAll('#seatsArc .seat-name')).map(el => el.textContent),
    sbNames: Array.from(document.querySelectorAll('#scoreboardGrid .sb-name')).map(el => el.textContent),
    selfTxt: document.getElementById('selfSummary').textContent
  })`);
  assert.equal(seat4Check.overflow, false, '4-seat desktop horizontal overflow!');
  assert.equal(seat4Check.seatNames[0], '玩家 1（你）', 'Hero seat must show numbered seat label matching AI seats');
  assert.match(seat4Check.seatNames[1], /^電腦 2/);
  assert.equal(seat4Check.sbNames[0], '玩家 1（你）', 'Scoreboard must match seat label');
  assert.match(seat4Check.selfTxt, /^玩家 1（你）/);

  // Center hit-test check on visible enabled desktop controls
  const deskHitCheck = await desk.client.eval(`(() => {
    const fails = [];
    for (const btn of document.querySelectorAll('button:not([disabled])')) {
      const r = btn.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right < 0 || r.bottom < 0 || r.left > window.innerWidth || r.top > window.innerHeight) continue;
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (top !== btn && !btn.contains(top)) fails.push((btn.id || btn.textContent.trim()) + ' covered by ' + (top?.id || top?.tagName));
    }
    return fails;
  })()`);
  assert.deepEqual(deskHitCheck, [], 'Covered buttons on desktop: ' + deskHitCheck.join('; '));

  // Pass & Play anti-peek curtain check (allFaceUp = false)
  await desk.client.eval(`window.BlackjackApp.startPassPlay(2, false)`);
  await wait(200);
  const curtainVisible = await desk.client.eval(`!document.getElementById('passCurtain').hidden`);
  assert.equal(curtainVisible, true, 'Pass & Play (hidden mode) must show anti-peek curtain');
  await desk.client.eval(`document.getElementById('curtainRevealBtn').click()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('passCurtain').hidden`), true);

  // German (long words) & Arabic (RTL) desktop overflow checks
  for (const lang of ['de', 'ar']) {
    const tTab = await openTab(url + '?lang=' + lang);
    watchErrors(tTab.client, 'desk-' + lang);
    await tTab.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(450);
    const lOv = await tTab.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(lOv <= 0, `Desktop ${lang} overflow: ${lOv}px`);
    tTab.client.close();
  }

  // ---- 2. Mobile 390x844 full-viewport + 4 bottom tabs + 0px horizontal overflow ----
  const mob = await openTab(url + '?lang=zh-TW');
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(600);
  await mob.client.eval(`window.BlackjackApp.loadPuzzle('p4-a7-vs-6')`);
  await wait(200);
  const mOv0 = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(mOv0 <= 0, `Mobile table overflow: ${mOv0}px`);
  const mobTopCheck = await mob.client.eval(`({
    topbarBottom: Math.round(document.querySelector('.topbar').getBoundingClientRect().bottom),
    tableTop: Math.round(document.querySelector('.pane-table').getBoundingClientRect().top)
  })`);
  assert.ok(mobTopCheck.tableTop >= mobTopCheck.topbarBottom - 2, 'Mobile table must sit below topbar');
  const mobToolVisible = await mob.client.eval(`getComputedStyle(document.getElementById('mobileToolStrip')).display !== 'none'`);
  assert.equal(mobToolVisible, true, 'Mobile quick toolbar (Mode/Undo/Eval) must be visible on Table tab');
  const mobTabsCount = await mob.client.eval(`document.querySelectorAll('.mobile-tabs .tab-btn').length`);
  assert.equal(mobTabsCount, 4, 'Mobile must have 4 bottom tabs (Table/Tracker/Record/Eval)');
  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabId}').click()`);
    await wait(120);
    const ov = await mob.client.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(ov <= 0, `Mobile ${tabId} overflow: ${ov}px`);
  }

  // ---- 3. Dual-window same-browser P2P (Host + Guest Mental Poker SRA!) ----
  const host = await openTab(url + '?lang=en');
  const guest = await openTab(url + '?lang=en');
  watchErrors(host.client, 'p2p-host');
  watchErrors(guest.client, 'p2p-guest');
  await wait(400);
  await host.client.eval(`window.BlackjackApp.startLocalP2P({ isHost: true, roomCode: 'BJ99', role: 'player' })`);
  await wait(900); // wait for SRA multi-deck encryption
  await guest.client.eval(`window.BlackjackApp.startLocalP2P({ isHost: false, roomCode: 'BJ99', role: 'player' })`);
  await wait(550);
  const p2pH = await host.client.eval(`window.BlackjackApp.getState()`);
  const p2pG = await guest.client.eval(`window.BlackjackApp.getState()`);
  assert.equal(p2pH.room, 'BJ99');
  assert.equal(p2pG.room, 'BJ99');
  assert.equal(p2pH.cryptoVerified, true, 'Host P2P round must pass SRA proof verification');
  assert.equal(p2pG.cryptoVerified, true, 'Guest P2P state must reflect SRA verified status');

  // ---- 3b. R163 shell swatches + dark tokens + Online Lobby + resizer + R168/R154 ----
  const r163 = await desk.client.eval(`(() => {
    const sw = document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="pineDark"]');
    if (!sw) return { ok: false, reason: 'missing swatch' };
    sw.click();
    const tone = document.documentElement.dataset.themeTone;
    const shell = document.documentElement.dataset.shell;
    const evalBg = getComputedStyle(document.querySelector('#paneSide .side-card')).backgroundColor;
    document.querySelector('#helpShellSwatches .shell-swatch[data-swatch="warm"]').click();
    const resizer = document.getElementById('paneResizer');
    resizer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const resizedW = Math.round(document.getElementById('paneSide').getBoundingClientRect().width);
    resizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    return {
      ok: true, tone, shell, evalBg, resizedW,
      lobbyTitle: document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '',
      langInHelp: Boolean(document.querySelector('#helpDialog #language')),
      firstDialog: document.querySelector('dialog')?.id || '',
      toastDisplay: getComputedStyle(document.getElementById('appToast')).display
    };
  })()`);
  assert.equal(r163.ok, true, r163.reason);
  assert.equal(r163.tone, 'dark');
  assert.equal(r163.shell, 'pineDark');
  assert.notEqual(r163.evalBg, 'rgb(251, 249, 244)');
  assert.ok(r163.resizedW >= 344, 'Sidebar resizer must widen panel, got ' + r163.resizedW);
  assert.ok(r163.lobbyTitle.length > 0, 'Online Lobby title must exist');
  assert.equal(r163.langInHelp, true, '#language must be inside #helpDialog');
  assert.equal(r163.firstDialog, 'helpDialog', 'First <dialog> must be #helpDialog');
  assert.equal(r163.toastDisplay, 'none', '#appToast must default to display:none');

  // ---- 4. Standalone offline.html (file://) smoke ----
  const offlineUrl = 'file:///' + join(rootDir, 'offline.html').replaceAll('\\', '/');
  const off = await openTab(offlineUrl);
  watchErrors(off.client, 'offline');
  await wait(450);
  assert.equal(await off.client.eval(`document.querySelectorAll('#dealerCards svg.pcard-svg').length`), 2);

  assert.equal(errors.length, 0, 'Browser errors:\n' + errors.join('\n'));
  console.log(`PASS e2e-edge: desktop(1280x800)=0px(tableTop=${dInfo.tableTop},sideW=${dInfo.sideWidth},cards=${dInfo.dealerCardW}/${dInfo.heroCardW}), eval-pill-btn=OK, result-close-x=OK, 4-seat-labels=OK, de/ar=0px, mobile(390x844)=${mOv0}px, 4-tabs=OK, curtain=OK, qr-svg=${qrCheck.w}x${qrCheck.h}, undo/fwd/io=OK, p2p-sra-dual-tab=OK, offline-file=OK, errors=0`);
  desk.client.close(); mob.client.close(); host.client.close(); guest.client.close(); off.client.close();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  try { proc.kill('SIGKILL'); } catch { /* ignore */ }
  server.closeAllConnections?.();
  server.close();
  await wait(250);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(process.exitCode || 0);
}
