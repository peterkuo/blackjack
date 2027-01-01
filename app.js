/*
 * Blackjack UI & Controller (Poker Family).
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function () {
  'use strict';

  const Core = window.BlackjackCore;
  const AI = window.BlackjackAI;
  const Cards = window.PokerCards;
  const MP = window.MentalPoker;
  const P2P = window.BlackjackP2P || null;
  const Locales = window.BlackjackLocales;
  const STORAGE_KEY = 'blackjack:state:v1';
  const SCHEMA_VERSION = 1;

  // Safe browser storage wrapper (prevents private-mode / quota crash)
  function safeReadStorage() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function safeWriteStorage(data) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.assign({ schemaVersion: SCHEMA_VERSION }, data)));
    } catch { /* ignore storage failure */ }
  }

  function safeRemoveStorage() {
    try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  }

  const saved = safeReadStorage() || {};
  const appState = {
    langPref: saved.langPref || 'auto',
    lang: 'en',
    felt: saved.felt || 'pine',
    aiSpeed: ['slow', 'normal', 'fast'].includes(saved.aiSpeed) ? saved.aiSpeed : 'normal',
    shellTheme: typeof saved.shellTheme === 'string' ? saved.shellTheme : 'warm',
    shellCustomColor: /^#[0-9a-f]{6}$/i.test(String(saved.shellCustomColor || '')) ? saved.shellCustomColor : '#e6dfd3',
    sideW: Number.isFinite(Number(saved.sideW)) && Number(saved.sideW) >= 300 ? Math.round(Number(saved.sideW)) : null,
    fourColor: Boolean(saved.fourColor),
    aiLevel: Math.max(1, Math.min(6, Number(saved.aiLevel) || 5)),
    mode: 'solo', // 'solo' | 'local' | 'p2p' | 'spectate' | 'puzzle'
    pendingMode: 'solo',
    evalOn: false,
    assistPolicy: 'all', // 'off' | 'all' | 'seat0'
    activeTab: 'table',
    sideTab: 'tracker',
    betSeatIdx: 0,
    rules: Core.normalizeRules(saved.rules || Core.DEFAULT_RULES),
    seatsConfig: Array.isArray(saved.seatsConfig) ? saved.seatsConfig : [
      { isHuman: true, aiLevel: 5 },
      { isHuman: false, aiLevel: 4 },
      { isHuman: false, aiLevel: 5 },
      { isHuman: false, aiLevel: 6 }
    ],
    soloScores: saved.soloScores || { hands: 0, wins: 0, losses: 0, pushes: 0, bjs: 0, net: 0 },
    multiScores: saved.multiScores || { hands: 0, wins: 0, losses: 0, pushes: 0, bjs: 0, net: 0 },
    game: null,
    aiTimer: null,
    curtainSeat: null,
    curtainClearedKey: '',
    resultDismissedRound: -1,
    transport: null,
    roomCode: '',
    isHost: false,
    mySeat: 0,
    p2pPeers: [],
    p2pSeatByPeer: new Map(),
    p2pDisconnected: new Map(),
    p2pRemoteCanUndo: false,
    p2pLastSeq: -1,
    p2pActionSeq: 0,
    actionLockKey: '',
    p2pSession: null,
    p2pLastProof: null,
    toastTimer: null,
    pendingUndoReq: null,
    pendingUndoPeer: null
  };

  function el(id) { return document.getElementById(id); }

  function t(key, vars) {
    const dict = Locales.messages[appState.lang] || Locales.messages.en;
    let s = dict[key] !== undefined ? dict[key] : (Locales.messages.en[key] || '');
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replaceAll('{' + k + '}', String(v));
    }
    return s;
  }

  function showToast(msg) {
    const toast = el('appToast');
    if (!toast) return;
    toast.textContent = msg;
    if (appState.toastTimer) clearTimeout(appState.toastTimer);
    try {
      if (typeof toast.showPopover === 'function') {
        if (!toast.matches(':popover-open')) toast.showPopover();
      } else {
        toast.classList.add('show');
      }
    } catch {
      toast.classList.add('show');
    }
    appState.toastTimer = setTimeout(() => {
      try {
        if (typeof toast.hidePopover === 'function' && toast.matches(':popover-open')) toast.hidePopover();
        else toast.classList.remove('show');
      } catch { toast.classList.remove('show'); }
    }, 1850);
  }

  function renderBoldText(node, text) {
    node.replaceChildren();
    const parts = String(text || '').split('**');
    parts.forEach((seg, idx) => {
      if (!seg) return;
      if (idx % 2 === 1) {
        const strong = document.createElement('strong');
        strong.textContent = seg;
        node.appendChild(strong);
      } else {
        node.appendChild(document.createTextNode(seg));
      }
    });
  }

  function persistPrefs() {
    safeWriteStorage({
      langPref: appState.langPref,
      felt: appState.felt,
      aiSpeed: appState.aiSpeed || 'normal',
      shellTheme: appState.shellTheme,
      shellCustomColor: appState.shellCustomColor,
      sideW: appState.sideW,
      fourColor: appState.fourColor,
      aiLevel: appState.aiLevel,
      rules: appState.rules,
      seatsConfig: appState.seatsConfig,
      soloScores: appState.soloScores,
      multiScores: appState.multiScores
    });
  }

  function isMultiplayer() {
    if (appState.mode === 'p2p' || appState.mode === 'spectate') return true;
    if (!appState.game) return false;
    return appState.game.players.filter(p => p.isHuman).length >= 2;
  }

  function canSeatUseEval(seatIdx) {
    if (!appState.evalOn) return false;
    if (appState.mode === 'solo' || appState.mode === 'puzzle') return true;
    if (appState.assistPolicy === 'off') return false;
    if (appState.assistPolicy === 'seat0') return seatIdx === 0;
    return true;
  }

  function seatDisplayName(seat) {
    if (!seat) return '';
    const playerCount = appState.game ? appState.game.players.length : 1;
    const numberedPlayer = t('seatPlayer') + ' ' + (seat.index + 1);
    if (appState.mode === 'p2p') {
      if (seat.isHuman) {
        return seat.index === appState.mySeat
          ? t('seatSelfFmt', { name: numberedPlayer, you: t('seatYou') })
          : numberedPlayer;
      }
      return t('seatAi') + ' ' + (seat.index + 1) + ' (Lv.' + seat.aiLevel + ')';
    }
    if (appState.mode === 'solo' || appState.mode === 'puzzle') {
      if (seat.index === 0 && seat.isHuman) {
        return playerCount >= 2
          ? t('seatSelfFmt', { name: numberedPlayer, you: t('seatYou') })
          : t('seatYou');
      }
      return t('seatAi') + ' ' + (seat.index + 1) + ' (Lv.' + seat.aiLevel + ')';
    }
    return seat.isHuman ? numberedPlayer : (t('seatAi') + ' ' + (seat.index + 1));
  }

  function fmtNet(v) {
    const n = Core.normZero(Core.roundChips(v));
    if (n > 0) return '+' + n;
    return String(n);
  }

  function applyLanguage() {
    const urlLang = new URLSearchParams(location.search).get('lang');
    let chosen = 'en';
    if (urlLang && Locales.normalizeTag(urlLang)) {
      chosen = Locales.normalizeTag(urlLang);
    } else if (appState.langPref && appState.langPref !== 'auto' && Locales.messages[appState.langPref]) {
      chosen = appState.langPref;
    } else {
      chosen = Locales.detectLanguage(navigator.languages, navigator.language);
    }
    appState.lang = chosen;
    document.documentElement.lang = chosen;
    document.documentElement.dir = chosen === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');

    for (const node of document.querySelectorAll('[data-text]')) {
      const k = node.dataset.text;
      if (k.startsWith('help') && k !== 'help') renderBoldText(node, t(k));
      else node.textContent = t(k);
    }
    const ver = el('version');
    if (ver && typeof RELEASE === 'string') ver.textContent = RELEASE + ' by TaiOne';

    const langSel = el('language');
    if (langSel) langSel.value = appState.langPref;
    const swatchKeys = { warm: 'shellWarm', parchment: 'shellParchment', moss: 'shellMoss', stone: 'shellStone', pineDark: 'shellPineDark', walnut: 'shellWalnut' };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    const shellGrp = el('helpShellSwatches');
    if (shellGrp && t('shellTheme')) shellGrp.setAttribute('aria-label', t('shellTheme'));
    const customLabel = el('helpShellColor')?.closest('.shell-swatch-custom');
    if (customLabel && t('shellCustom')) customLabel.title = t('shellCustom');
    const customInp = el('helpShellColor');
    if (customInp && t('shellCustom')) customInp.setAttribute('aria-label', t('shellCustom'));
    const resizer = el('paneResizer');
    if (resizer && t('resizerLabel')) { resizer.setAttribute('aria-label', t('resizerLabel')); resizer.title = t('resizerLabel'); }
    applyShellTheme();
    renderAll();
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];
  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, ratio) {
    return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio];
  }
  function relLum(rgb) {
    const f = c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = appState.shellTheme || 'warm';
    const customHex = parseHexColor(appState.shellCustomColor) ? appState.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255], black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customWrap = el('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', activeKey === 'custom');
    const customInp = el('helpShellColor');
    if (customInp) customInp.value = customHex;
  }
  function maxSideW() {
    return Math.max(300, Math.min(640, Math.floor(window.innerWidth * 0.5)));
  }
  function applySideW() {
    const shell = document.querySelector('.app-shell');
    const resizer = el('paneResizer');
    if (!shell) return;
    if (appState.sideW == null) {
      shell.style.removeProperty('--side-w');
      if (resizer) { resizer.setAttribute('aria-valuenow', '336'); resizer.setAttribute('aria-valuemax', String(maxSideW())); }
      return;
    }
    const w = Math.max(300, Math.min(maxSideW(), Math.round(appState.sideW)));
    shell.style.setProperty('--side-w', w + 'px');
    if (resizer) { resizer.setAttribute('aria-valuenow', String(w)); resizer.setAttribute('aria-valuemax', String(maxSideW())); }
  }
  function initPaneResizer() {
    const resizer = el('paneResizer');
    if (!resizer) return;
    let dragging = false;
    resizer.addEventListener('pointerdown', e => {
      if (window.innerWidth < 960) return;
      dragging = true;
      resizer.classList.add('dragging');
      try { resizer.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      e.preventDefault();
    });
    resizer.addEventListener('pointermove', e => {
      if (!dragging) return;
      appState.sideW = Math.max(300, Math.min(maxSideW(), Math.round(window.innerWidth - e.clientX - 12)));
      applySideW();
    });
    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove('dragging');
      persistPrefs();
    };
    resizer.addEventListener('pointerup', stopDrag);
    resizer.addEventListener('pointercancel', stopDrag);
    resizer.addEventListener('dblclick', () => { appState.sideW = null; applySideW(); persistPrefs(); });
    resizer.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const cur = appState.sideW != null ? appState.sideW : 336;
        appState.sideW = Math.max(300, Math.min(maxSideW(), cur + (e.key === 'ArrowLeft' ? 16 : -16)));
        applySideW(); persistPrefs(); e.preventDefault();
      } else if (e.key === 'Home') {
        appState.sideW = null; applySideW(); persistPrefs(); e.preventDefault();
      }
    });
    window.addEventListener('resize', applySideW);
    applySideW();
  }

  function applyAppearance() {
    document.documentElement.dataset.felt = appState.felt;
    const feltSel = el('feltSelect');
    if (feltSel) feltSel.value = appState.felt;
    const fcToggle = el('fourColorToggle');
    if (fcToggle) fcToggle.checked = appState.fourColor;
    const spEl = el('helpAiSpeedSelect');
    if (spEl) spEl.value = appState.aiSpeed || 'normal';
    applyShellTheme();
  }

  function populateSelectors() {
    const langSel = el('language');
    if (langSel) {
      langSel.replaceChildren();
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = Locales.LANG_NAMES.auto;
      langSel.appendChild(autoOpt);
      for (const code of Object.keys(Locales.messages)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = Locales.LANG_NAMES[code] || code;
        langSel.appendChild(opt);
      }
      langSel.value = appState.langPref;
    }
    const lvSel = el('levelSelect');
    if (lvSel) {
      lvSel.replaceChildren();
      for (let lv = 1; lv <= 6; lv++) {
        const opt = document.createElement('option');
        opt.value = String(lv);
        opt.textContent = 'Lv.' + lv;
        lvSel.appendChild(opt);
      }
      lvSel.value = String(appState.aiLevel);
    }
  }

  function cancelAiTimer() {
    if (appState.aiTimer) {
      clearTimeout(appState.aiTimer);
      appState.aiTimer = null;
    }
  }

  function buildSeatConfigs(rules, modeOverride) {
    const mode = modeOverride || appState.mode;
    const out = [];
    for (let i = 0; i < rules.playerCount; i++) {
      const prev = appState.seatsConfig[i] || { isHuman: i === 0, aiLevel: appState.aiLevel };
      if (mode === 'solo' || mode === 'puzzle') {
        out.push({ isHuman: i === 0, aiLevel: appState.aiLevel });
      } else if (mode === 'local') {
        out.push({ isHuman: prev.isHuman !== false || i === 0, aiLevel: prev.aiLevel || appState.aiLevel });
      } else {
        out.push({ isHuman: Boolean(prev.isHuman), aiLevel: prev.aiLevel || appState.aiLevel });
      }
    }
    return out;
  }

  function startNewGame(opts) {
    cancelAiTimer();
    const o = opts || {};
    if (o.rules) appState.rules = Core.normalizeRules(o.rules);
    if (o.mode) appState.mode = o.mode;
    appState.resultDismissedRound = -1;
    appState.curtainClearedKey = '';
    appState.p2pLastSeq = -1;
    appState.actionLockKey = '';
    const seats = o.seats || buildSeatConfigs(appState.rules);
    const g = Core.createGame({ rules: appState.rules, seats, seed: o.seed, shoe: o.shoe, puzzleId: o.puzzleId });
    appState.game = g;
    // Start directly into a live hand on initial load / new solo table ("1-second playable")!
    if (o.autoDeal !== false && appState.mode !== 'p2p' && appState.mode !== 'spectate') {
      const bets = seats.map((s, idx) => (!s.isHuman && s.aiLevel === 6)
        ? AI.chooseBet(Core.getVisibleState(g, idx), 6, idx)
        : appState.rules.defaultBet);
      Core.dealRound(g, { bets, skipUndo: true, keepShoe: Boolean(o.keepShoe), autoRebuy: true });
    }
    renderAll();
    scheduleAiTurn();
  }

  // One in-memory ledger per table. Snapshots never enter saved preferences.
  const soloOutcomes = new WeakMap();

  function rewindSoloOutcome(g) {
    const rounds = soloOutcomes.get(g);
    if (!rounds || appState.mode !== 'solo') return;
    const last = g.roundNo - (g.phase === 'resolved' ? 0 : 1);
    for (const [round, before] of [...rounds].reverse()) {
      if (round <= last) break;
      Object.assign(appState.soloScores, before);
      rounds.delete(round);
    }
    persistPrefs();
  }

  function recordPersistentOutcome() {
    const g = appState.game;
    if (!g || g.phase !== 'resolved' || appState.mode === 'puzzle') return;
    const p0 = g.players[0];
    if (!p0) return;
    const bucket = isMultiplayer() ? appState.multiScores : appState.soloScores;
    if (appState.mode === 'solo') {
      if (!soloOutcomes.has(g)) soloOutcomes.set(g, new Map());
      const rounds = soloOutcomes.get(g);
      if (rounds.has(g.roundNo)) return;
      rounds.set(g.roundNo, { ...bucket });
      if (rounds.size > 121) rounds.delete(rounds.keys().next().value);
    }
    for (const h of p0.hands) {
      bucket.hands++;
      if (h.net > 0) bucket.wins++;
      else if (h.net < 0) bucket.losses++;
      else bucket.pushes++;
      if (h.outcome === 'bj') bucket.bjs++;
    }
    bucket.net = Core.normZero(Core.roundChips(bucket.net + p0.roundNet));
    persistPrefs();
  }

  function maybeShowCurtain() {
    const g = appState.game;
    const curtain = el('passCurtain');
    if (!curtain || !g) return;
    const humans = g.players.filter(p => p.isHuman).length;
    const needCurtain = appState.mode === 'local' && humans >= 2 &&
      g.rules.allFaceUp === false &&
      (g.phase === 'playing' || g.phase === 'insurance');
    if (!needCurtain) {
      curtain.hidden = true;
      appState.curtainSeat = null;
      return;
    }
    const active = g.players[g.activeSeat];
    if (!active || !active.isHuman) {
      curtain.hidden = true;
      return;
    }
    const key = g.roundNo + ':' + g.activeSeat + ':' + g.phase;
    if (appState.curtainClearedKey === key) {
      curtain.hidden = true;
      return;
    }
    appState.curtainSeat = g.activeSeat;
    el('curtainTitle').textContent = t('passCurtainTitle');
    el('curtainDesc').textContent = t('passCurtainDesc', { name: seatDisplayName(active) });
    curtain.hidden = false;
  }

  function performAction(action, fromAi, netMeta) {
    const g = appState.game;
    if (!g) return false;
    if (appState.mode === 'spectate') return false;
    if (appState.mode === 'p2p' && !appState.isHost) {
      if (appState.transport) {
        const lockKey = g.roundNo + ':' + (g.seq || 0) + ':' + g.activeSeat + ':' + g.activeHand;
        if (appState.actionLockKey === lockKey) return false;
        appState.actionLockKey = lockKey;
        appState.transport.sendTo(appState.transport.hostPeerId, {
          type: 'bjk_action',
          action,
          seat: appState.mySeat,
          reqId: appState.transport.peerId + ':' + (++appState.p2pActionSeq),
          seq: g.seq || 0,
          controllerEpoch: g.controllerEpoch || 0
        });
      }
      return true;
    }
    const prevPhase = g.phase;
    const m = netMeta || {};
    const res = Core.applyAction(g, action, {
      skipUndo: Boolean(fromAi && appState.mode === 'solo' && g.players[g.activeSeat] && !g.players[g.activeSeat].isHuman),
      reqId: m.reqId,
      seq: m.seq,
      controllerEpoch: m.controllerEpoch
    });
    if (!res.ok || res.deduped || res.stale) return false;
    if (g.phase === 'resolved' && prevPhase !== 'resolved') {
      appState.resultDismissedRound = -1;
      recordPersistentOutcome();
      if (appState.mode === 'p2p' && appState.p2pSession) {
        const proof = appState.p2pSession.buildProofBundle();
        appState.p2pLastProof = proof;
        const v = MP.verifyProofBundle(proof);
        g.cryptoVerified = v.ok;
        if (appState.transport && appState.isHost) {
          appState.transport.broadcast({ type: 'bjk_proof', roundNo: g.roundNo, proof });
        }
      }
    }
    broadcastP2PState();
    renderAll();
    scheduleAiTurn();
    return true;
  }

  function dealNextHand() {
    cancelAiTimer();
    const g = appState.game;
    if (!g || appState.mode === 'spectate') return;
    if (appState.mode === 'p2p' && !appState.isHost) return;
    if (g.players[0] && g.players[0].chips < g.rules.minBet) {
      Core.freeRebuy(g, 0, g.rules.startChips);
      showToast(t('rebuyDone'));
    }
    const bets = g.players.map((p, idx) => {
      if (!p.isHuman && p.aiLevel === 6) {
        return AI.chooseBet(Core.getVisibleState(g, idx), 6, idx);
      }
      if (!p.isHuman) return Math.min(p.chips >= g.rules.minBet ? p.chips : g.rules.startChips, g.rules.defaultBet);
      return p.pendingBet;
    });
    appState.resultDismissedRound = -1;
    appState.curtainClearedKey = '';
    if (appState.mode === 'p2p') {
      dealP2PMentalPokerRound(bets);
      return;
    }
    Core.dealRound(g, { bets, autoRebuy: true });
    renderAll();
    scheduleAiTurn();
  }

  const AI_SPEED_MS = { slow: 1400, normal: 900, fast: 450 };
  function currentAiDelay() { return AI_SPEED_MS[appState.aiSpeed] || AI_SPEED_MS.normal; }
  function setAiWaitingFlag(waiting) {
    const felt = document.querySelector('.table-felt');
    if (!felt) return;
    if (waiting) felt.dataset.aiWaiting = '1';
    else delete felt.dataset.aiWaiting;
  }
  function flushPendingPacing() {
    if (appState.aiTimer && appState.aiPendingRun) {
      const fn = appState.aiPendingRun;
      cancelAiTimer();
      appState.aiPendingRun = null;
      setAiWaitingFlag(false);
      fn();
      return true;
    }
    return false;
  }

  function scheduleAiTurn() {
    cancelAiTimer();
    appState.aiPendingRun = null;
    setAiWaitingFlag(false);
    const g = appState.game;
    if (!g || appState.mode === 'spectate') return;
    if (appState.mode === 'p2p' && !appState.isHost) return;
    if (g.phase !== 'playing' && g.phase !== 'insurance') return;
    const seat = g.players[g.activeSeat];
    if (!seat || seat.isHuman) return;
    const epoch = g.controllerEpoch || 0;
    const expectedSeq = g.seq || 0;
    const roundNo = g.roundNo;
    const runMove = () => {
      appState.aiTimer = null;
      appState.aiPendingRun = null;
      setAiWaitingFlag(false);
      if (appState.game !== g || appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost)) return;
      const cur = appState.game;
      if (!cur || (cur.phase !== 'playing' && cur.phase !== 'insurance')) return;
      if ((cur.controllerEpoch || 0) !== epoch || (cur.seq || 0) !== expectedSeq || cur.roundNo !== roundNo) return;
      const s = cur.players[cur.activeSeat];
      if (!s || s.isHuman) return;
      const vs = Core.getVisibleState(cur, s.index);
      const act = AI.chooseAction(vs, s.aiLevel);
      if (act) performAction(act, true);
    };
    appState.aiPendingRun = runMove;
    setAiWaitingFlag(true);
    const timer = appState.aiTimer = setTimeout(() => {
      if (appState.aiTimer !== timer) return;
      runMove();
    }, currentAiDelay());
  }

  function handleUndoClick() {
    const g = appState.game;
    if (!g) return;
    if (appState.mode === 'p2p') {
      const canRemote = appState.isHost ? Core.canUndo(g) : appState.p2pRemoteCanUndo;
      if (!canRemote || !appState.transport) return;
      const humanPeers = appState.p2pPeers.filter(p => p.role === 'player');
      if (appState.isHost && humanPeers.length === 0) {
        // Host playing alone with AI teammates — instant unconditional undo
        cancelAiTimer();
        Core.undo(g);
        appState.resultDismissedRound = -1;
        broadcastP2PState();
        renderAll();
        return;
      }
      if (appState.isHost) {
        appState.transport.sendTo(humanPeers[0].peerId, { type: 'bjk_undo_req', seat: appState.mySeat });
      } else {
        appState.transport.sendTo(appState.transport.hostPeerId, { type: 'bjk_undo_req', seat: appState.mySeat });
      }
      showToast(t('undoRequestTitle') + '…');
      return;
    }
    if (!Core.canUndo(g)) return;
    if (isMultiplayer()) {
      const requester = g.players[g.activeSeat] || g.players[0];
      el('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(requester) });
      appState.pendingUndoReq = 'local';
      appState.pendingUndoPeer = null;
      el('undoReqDialog').showModal();
      return;
    }
    cancelAiTimer();
    Core.undo(g);
    // In solo mode, step back cleanly until it's a human decision or betting/start
    while (Core.canUndo(g) && (g.phase === 'playing' || g.phase === 'insurance') && g.players[g.activeSeat] && !g.players[g.activeSeat].isHuman) {
      Core.undo(g);
    }
    rewindSoloOutcome(g);
    appState.resultDismissedRound = -1;
    renderAll();
  }

  function handleRedoClick() {
    if (appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost)) return;
    const g = appState.game;
    if (!g || !Core.canRedo(g)) return;
    cancelAiTimer();
    Core.redo(g);
    if (appState.mode === 'solo') recordPersistentOutcome();
    appState.resultDismissedRound = -1;
    broadcastP2PState();
    renderAll();
    scheduleAiTurn();
  }

  // ---------- Mental Poker SRA + P2P Integration ----------
  function cleanup() {
    cancelAiTimer();
    if (appState.toastTimer) {
      clearTimeout(appState.toastTimer);
      appState.toastTimer = null;
    }
    closeP2P();
    appState.pendingUndoReq = null;
    appState.pendingUndoPeer = null;
  }

  function closeP2P() {
    cancelAiTimer();
    if (appState.transport) {
      try { appState.transport.close(); } catch { /* ignore */ }
      appState.transport = null;
    }
    for (const entry of appState.p2pDisconnected.values()) {
      if (entry && entry.timer) clearTimeout(entry.timer);
    }
    appState.p2pDisconnected.clear();
    appState.p2pSeatByPeer.clear();
    appState.roomCode = '';
    appState.isHost = false;
    appState.p2pPeers = [];
    appState.p2pRemoteCanUndo = false;
    appState.p2pLastSeq = -1;
    appState.actionLockKey = '';
    appState.p2pSession = null;
    appState.p2pLastProof = null;
  }

  function buildP2PSanitizedState(viewerSeat) {
    const g = appState.game;
    if (!g) return null;
    const vs = Core.getVisibleState(g, viewerSeat);
    return {
      rules: vs.rules,
      phase: vs.phase,
      roundNo: vs.roundNo,
      seq: g.seq || 0,
      controllerEpoch: g.controllerEpoch || 0,
      shoeCount: vs.shoeCount,
      dealer: {
        cards: vs.dealer.holeHidden ? [vs.dealer.visibleCards[0], null] : g.dealer.cards.slice(),
        visibleCards: vs.dealer.visibleCards,
        holeHidden: vs.dealer.holeHidden,
        result: vs.dealer.result
      },
      seenCards: vs.seenCards,
      tcHistory: vs.tcHistory,
      activeSeat: vs.activeSeat,
      activeHand: vs.activeHand,
      players: vs.players,
      canUndo: Core.canUndo(g),
      cryptoVerified: g.cryptoVerified,
      roomCode: appState.roomCode
    };
  }

  function broadcastP2PState() {
    if (appState.mode !== 'p2p' || !appState.isHost || !appState.transport) return;
    for (const [peerId, entry] of appState.transport.conns) {
      if (!entry || !entry.open) continue;
      const seatInfo = appState.p2pSeatByPeer.get(peerId);
      const viewerSeat = entry.role === 'spectator' ? -1 : (seatInfo ? seatInfo.seat : -1);
      appState.transport.sendTo(peerId, { type: 'bjk_state', state: buildP2PSanitizedState(viewerSeat) });
    }
  }

  function dealP2PMentalPokerRound(bets) {
    const g = appState.game;
    if (!g || !MP) return;
    const pids = ['host', ...appState.p2pPeers.filter(p => p.role === 'player').map(p => p.peerId)];
    if (pids.length < 2) pids.push('peer-1');
    const deckSize = g.rules.decks * 52;
    const sess = MP.runFullProtocol(pids, { deckSize, handSize: 0 });
    appState.p2pSession = sess;
    const proof = sess.buildProofBundle();
    const verification = MP.verifyProofBundle(proof);
    // Map slot card IDs back to standard 0..51 deck IDs
    const shoe = [];
    for (let i = 0; i < deckSize; i++) {
      const flipped = sess.flipNextPublicCard();
      shoe.push(Core.stdCard(flipped.card));
    }
    g.shoe = shoe;
    g.shoeIndex = 0;
    Core.dealRound(g, {
      keepShoe: true,
      bets,
      skipUndo: true,
      autoRebuy: true,
      cryptoVerified: verification.ok
    });
    appState.p2pLastProof = proof;
    broadcastP2PState();
    if (appState.transport && appState.isHost) {
      appState.transport.broadcast({ type: 'bjk_proof', roundNo: g.roundNo, proof });
    }
    renderAll();
    scheduleAiTurn();
  }

  function startP2P(opts) {
    if (!P2P) {
      showToast('P2P unavailable in offline HTML.');
      return;
    }
    closeP2P();
    const o = opts || {};
    const transportMode = o.transportMode || el('p2pTransportSelect')?.value || 'webrtc';
    const isHost = Boolean(o.isHost);
    const role = o.role || 'player';
    const roomCode = P2P.normalizeRoomCode(o.roomCode) || P2P.genRoomCode();
    appState.roomCode = roomCode;
    appState.isHost = isHost;
    appState.mode = role === 'spectator' ? 'spectate' : 'p2p';
    appState.mySeat = isHost ? 0 : 1;

    const tr = new P2P.PeerTransport({
      mode: transportMode,
      roomCode,
      isHost,
      role,
      onStatus(status) {
        updateP2PRoomUI(status);
        if (status === 'ready' && isHost) {
          const rules = Core.normalizeRules(Object.assign({}, appState.rules, {
            playerCount: Math.max(2, appState.rules.playerCount)
          }));
          appState.rules = rules;
          const seats = [];
          for (let i = 0; i < rules.playerCount; i++) {
            seats.push({ isHuman: i === 0, aiLevel: appState.aiLevel });
          }
          appState.game = Core.createGame({ rules, seats });
          dealP2PMentalPokerRound(seats.map(() => rules.defaultBet));
          showToast(t('roomCreated', { code: roomCode }));
        } else if (status === 'connected' && !isHost) {
          showToast(role === 'spectator' ? t('roomSpectate', { code: roomCode }) : t('roomJoined', { code: roomCode }));
        }
      },
      onPeerJoin(peerId, peerRole, joinMsg) {
        if (!isHost) return;
        appState.p2pPeers = appState.p2pPeers.filter(p => p.peerId !== peerId);
        appState.p2pPeers.push({ peerId, role: peerRole });
        if (peerRole === 'player' && appState.game) {
          const token = joinMsg && joinMsg.reconnectToken ? String(joinMsg.reconnectToken) : '';
          let assignedSeat = -1;
          if (token && appState.p2pDisconnected.has(token)) {
            const savedEntry = appState.p2pDisconnected.get(token);
            if (savedEntry.timer) clearTimeout(savedEntry.timer);
            appState.p2pDisconnected.delete(token);
            assignedSeat = savedEntry.seat;
          } else {
            const taken = new Set(Array.from(appState.p2pSeatByPeer.values(), v => v.seat));
            for (const entry of appState.p2pDisconnected.values()) taken.add(entry.seat);
            for (let s = 1; s < appState.game.players.length; s++) {
              if (!taken.has(s)) { assignedSeat = s; break; }
            }
          }
          if (assignedSeat > 0 && appState.game.players[assignedSeat]) {
            cancelAiTimer();
            appState.game.controllerEpoch = (appState.game.controllerEpoch || 0) + 1;
            appState.game.seq = (appState.game.seq || 0) + 1;
            appState.game.players[assignedSeat].isHuman = true;
            appState.p2pSeatByPeer.set(peerId, { seat: assignedSeat, reconnectToken: token });
            tr.sendTo(peerId, { type: 'bjk_seat_assign', seat: assignedSeat });
          } else {
            appState.p2pPeers = appState.p2pPeers.filter(p => p.peerId !== peerId);
            tr.sendTo(peerId, { type: '_rejected', reason: 'room_full' });
            return;
          }
        }
        broadcastP2PState();
        if (appState.p2pLastProof) {
          tr.sendTo(peerId, { type: 'bjk_proof', roundNo: appState.game ? appState.game.roundNo : 0, proof: appState.p2pLastProof });
        }
        updateP2PRoomUI('peer_joined');
        renderAll();
      },
      onPeerLeave(peerId, reason) {
        if (!isHost) return;
        appState.p2pPeers = appState.p2pPeers.filter(p => p.peerId !== peerId);
        const seatInfo = appState.p2pSeatByPeer.get(peerId);
        appState.p2pSeatByPeer.delete(peerId);
        if (seatInfo && appState.game && appState.game.players[seatInfo.seat]) {
          if (reason === 'voluntary') {
            cancelAiTimer();
            appState.game.controllerEpoch = (appState.game.controllerEpoch || 0) + 1;
            appState.game.seq = (appState.game.seq || 0) + 1;
            appState.game.players[seatInfo.seat].isHuman = false;
            scheduleAiTurn();
          } else {
            // 90-second reconnect window before AI takeover
            const token = seatInfo.reconnectToken || peerId;
            const seatIdx = seatInfo.seat;
            const timer = setTimeout(() => {
              appState.p2pDisconnected.delete(token);
              if (appState.game && appState.game.players[seatIdx]) {
                cancelAiTimer();
                appState.game.controllerEpoch = (appState.game.controllerEpoch || 0) + 1;
                appState.game.seq = (appState.game.seq || 0) + 1;
                appState.game.players[seatIdx].isHuman = false;
                scheduleAiTurn();
                broadcastP2PState();
                renderAll();
              }
            }, P2P.RECONNECT_WINDOW_MS || 90000);
            appState.p2pDisconnected.set(token, { seat: seatIdx, timer });
          }
        }
        broadcastP2PState();
        updateP2PRoomUI('peer_left');
      },
      onMessage(msg, fromPeer) {
        if (isHost && msg.type === 'bjk_action') {
          const seatInfo = appState.p2pSeatByPeer.get(fromPeer);
          if (seatInfo && appState.game && appState.game.activeSeat === seatInfo.seat) {
            performAction(msg.action, false, { reqId: msg.reqId, seq: msg.seq, controllerEpoch: msg.controllerEpoch });
          }
        } else if (isHost && msg.type === 'bjk_set_bet') {
          const seatInfo = appState.p2pSeatByPeer.get(fromPeer);
          if (seatInfo && appState.game && Core.setBet(appState.game, seatInfo.seat, msg.amount)) {
            broadcastP2PState();
            renderAll();
          }
        } else if (isHost && msg.type === 'bjk_handover_keys') {
          const seatInfo = appState.p2pSeatByPeer.get(fromPeer);
          if (seatInfo && appState.game && appState.game.players[seatInfo.seat]) {
            cancelAiTimer();
            appState.game.controllerEpoch = (appState.game.controllerEpoch || 0) + 1;
            appState.game.seq = (appState.game.seq || 0) + 1;
            appState.game.players[seatInfo.seat].isHuman = false;
            scheduleAiTurn();
            broadcastP2PState();
          }
        } else if (msg.type === 'bjk_undo_req') {
          const seatInfo = isHost ? appState.p2pSeatByPeer.get(fromPeer) : null;
          if (isHost && !seatInfo) return;
          const reqSeat = isHost ? seatInfo.seat : msg.seat;
          const g = appState.game;
          const requester = (g && g.players[reqSeat]) ? seatDisplayName(g.players[reqSeat]) : (t('seatPlayer') + ' ' + ((reqSeat || 0) + 1));
          el('undoReqDesc').textContent = t('undoRequestDesc', { name: requester });
          appState.pendingUndoReq = 'p2p';
          appState.pendingUndoPeer = fromPeer;
          el('undoReqDialog').showModal();
        } else if (msg.type === 'bjk_undo_resp') {
          if (isHost && !appState.p2pSeatByPeer.has(fromPeer)) return;
          if (msg.accepted) {
            if (isHost && appState.game && Core.canUndo(appState.game)) {
              cancelAiTimer();
              Core.undo(appState.game);
              appState.resultDismissedRound = -1;
              broadcastP2PState();
              renderAll();
            }
          } else {
            showToast(t('decline'));
          }
        } else if (!isHost && msg.type === 'bjk_seat_assign' && Number.isInteger(msg.seat)) {
          appState.mySeat = msg.seat;
          renderAll();
        } else if (!isHost && msg.type === 'bjk_proof' && msg.proof && MP) {
          const v = MP.verifyProofBundle(msg.proof);
          appState.p2pLastProof = msg.proof;
          if (appState.game) {
            appState.game.cryptoVerified = v.ok;
            renderAll();
          }
        } else if (!isHost && msg.type === 'bjk_state' && msg.state) {
          applyRemoteState(msg.state);
        }
      }
    });
    appState.transport = tr;
    tr.start();
    updateP2PRoomUI('connecting');
    renderAll();
  }

  function applyRemoteState(rs) {
    if (typeof rs.seq === 'number' && rs.seq < appState.p2pLastSeq) return;
    if (typeof rs.seq === 'number') appState.p2pLastSeq = rs.seq;
    appState.actionLockKey = '';
    const g = appState.game || Core.createGame({ rules: rs.rules });
    g.shoe = [];
    g.rules = Core.normalizeRules(rs.rules);
    g.phase = rs.phase;
    g.roundNo = rs.roundNo;
    g.seq = typeof rs.seq === 'number' ? rs.seq : (g.seq || 0);
    g.controllerEpoch = typeof rs.controllerEpoch === 'number' ? rs.controllerEpoch : (g.controllerEpoch || 0);
    g.shoeCount = rs.shoeCount || 1;
    g.seenCards = Array.isArray(rs.seenCards) ? rs.seenCards.slice() : [];
    g.tcHistory = Array.isArray(rs.tcHistory) ? rs.tcHistory.slice() : [0];
    g.dealer = {
      cards: Array.isArray(rs.dealer.cards) ? rs.dealer.cards.slice() : [],
      holeHidden: Boolean(rs.dealer.holeHidden),
      result: rs.dealer.result || null
    };
    g.activeSeat = rs.activeSeat;
    g.activeHand = rs.activeHand;
    g.cryptoVerified = rs.cryptoVerified;
    appState.p2pRemoteCanUndo = Boolean(rs.canUndo);
    g.players = rs.players.map(p => Object.assign({}, p, {
      hands: (p.hands || []).map(h => Object.assign({}, h, { cards: (h.cards || []).slice() }))
    }));
    appState.game = g;
    renderAll();
  }

  function updateP2PRoomUI(status) {
    const box = el('p2pRoomInfo');
    const leaveRow = el('p2pLeaveRow');
    if (!box) return;
    if (!appState.roomCode) {
      box.hidden = true;
      if (leaveRow) leaveRow.hidden = true;
      return;
    }
    box.hidden = false;
    if (leaveRow) leaveRow.hidden = false;
    const roleLabel = appState.isHost ? 'Host' : (appState.mode === 'spectate' ? 'Spectator' : 'Guest');
    box.textContent = 'Room ' + appState.roomCode + ' · ' + roleLabel + ' · ' + status + ' · ' + t('hostAiNotice');
  }

  // ---------- Rendering ----------
  function renderAll() {
    const g = appState.game;
    if (!g) return;
    const viewerSeat = (appState.mode === 'local' && g.rules.allFaceUp === false) ? g.activeSeat : 0;
    const vs = Core.getVisibleState(g, viewerSeat);

    // Mode Badge & Top Meta
    const badge = el('modeBadge');
    if (badge) {
      badge.textContent = appState.mode === 'local' ? t('modeLocal')
        : appState.mode === 'p2p' ? t('modeP2P')
        : appState.mode === 'spectate' ? t('modeSpectate')
        : appState.mode === 'puzzle' ? t('modePuzzle')
        : t('modeSolo');
    }
    el('ruleTag').textContent = Core.rulesSummaryTag(g.rules);
    el('roundTag').textContent = '#' + g.roundNo;
    el('shoeBadge').textContent = vs.shoeStats.remainingCards + '/' + vs.shoeStats.totalCards;

    // Hide AI level selector on 1-seat solo tables where no AI teammate sits at the table
    const hasAiSeat = g.players.some(p => !p.isHuman);
    const lvSel = el('levelSelect');
    if (lvSel) lvSel.hidden = !hasAiSeat;

    const cBadge = el('cryptoBadge');
    if (cBadge) {
      if (g.cryptoVerified === true) { cBadge.hidden = false; cBadge.textContent = '✓ SRA'; }
      else if (g.cryptoVerified === false) { cBadge.hidden = false; cBadge.textContent = '⚠ SRA'; }
      else { cBadge.hidden = true; }
    }
    const hBadge = el('hostAiBadge');
    if (hBadge) {
      hBadge.hidden = !(appState.mode === 'p2p' && hasAiSeat);
      hBadge.textContent = t('hostAiNotice');
    }

    const evalInfo = (appState.evalOn && canSeatUseEval(g.activeSeat))
      ? AI.evaluateState(vs)
      : null;

    const countMini = el('countMiniBadge');
    if (countMini) {
      if (appState.evalOn) {
        countMini.hidden = false;
        const tcStr = vs.shoeStats.trueCount > 0 ? '+' + vs.shoeStats.trueCount : String(vs.shoeStats.trueCount);
        countMini.textContent = 'RC ' + vs.shoeStats.runningCount + ' · TC ' + tcStr;
      } else {
        countMini.hidden = true;
      }
    }

    renderDealer(vs);
    renderSeats(vs);
    renderStatusAndControls(vs, evalInfo);
    renderPuzzleBanner(g);
    renderScoreboard(g);
    renderTracker(vs);
    renderActionLog(g);
    renderEvalPanel(vs, evalInfo);
    renderResultOverlay(g);
    maybeShowCurtain();

    // Sync Toolbar buttons (Desktop side-toolbar + Mobile quick strip)
    const isGuestOrSpec = appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost);
    const undoDisabled = appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost ? !appState.p2pRemoteCanUndo : !Core.canUndo(g));
    const redoDisabled = !Core.canRedo(g) || isGuestOrSpec;
    el('undoBtn').disabled = undoDisabled;
    el('redoBtn').disabled = redoDisabled;
    el('newRoundBtn').disabled = isGuestOrSpec;
    el('evalToggleBtn').setAttribute('aria-pressed', String(appState.evalOn));
    if (el('mUndoBtn')) el('mUndoBtn').disabled = undoDisabled;
    if (el('mRedoBtn')) el('mRedoBtn').disabled = redoDisabled;
    if (el('mNewRoundBtn')) el('mNewRoundBtn').disabled = isGuestOrSpec;
    if (el('mEvalBtn')) el('mEvalBtn').setAttribute('aria-pressed', String(appState.evalOn));
    const pill = el('evalStatusTag');
    pill.textContent = appState.evalOn ? t('evalOn') : t('evalOff');
    pill.classList.toggle('on', appState.evalOn);
    pill.setAttribute('aria-pressed', String(appState.evalOn));
  }

  function renderDealer(vs) {
    const cardsBox = el('dealerCards');
    const pill = el('dealerTotalPill');
    cardsBox.replaceChildren();
    const cards = vs.dealer.visibleCards;
    const totalSlots = vs.dealer.cardCount || cards.length;

    const wrap = document.createElement('span');
    let svgHtml = '';
    if (vs.dealer.holeHidden) {
      if (cards.length > 0) svgHtml += Cards.renderCardSVG(cards[0], { fourColor: appState.fourColor });
      if (totalSlots >= 2) svgHtml += Cards.renderCardSVG(-1, { faceDown: true, fourColor: appState.fourColor });
    } else {
      for (const c of cards) {
        svgHtml += (c === null || c === undefined)
          ? Cards.renderCardSVG(-1, { faceDown: true, fourColor: appState.fourColor })
          : Cards.renderCardSVG(c, { fourColor: appState.fourColor });
      }
    }
    wrap.innerHTML = svgHtml;
    wrap.style.display = 'contents';
    cardsBox.appendChild(wrap);

    pill.className = 'total-pill';
    if (!cards.length) {
      pill.textContent = '—';
    } else if (vs.dealer.holeHidden) {
      const up = vs.dealer.upEval;
      pill.textContent = (up.isSoft ? 'A' : String(up.total)) + ' + ?';
    } else {
      const r = vs.dealer.result || Core.evalHand(cards);
      if (r.isBlackjack) { pill.textContent = 'BJ'; pill.classList.add('bj'); }
      else if (r.isBust) { pill.textContent = r.total + ' BUST'; pill.classList.add('bust'); }
      else pill.textContent = (r.isSoft ? 'S' : '') + r.total;
    }
  }

  function renderSeats(vs) {
    const arc = el('seatsArc');
    arc.replaceChildren();
    const multi = vs.players.length >= 3;
    for (const seat of vs.players) {
      const box = document.createElement('div');
      box.className = 'seat-box' + (multi ? ' compact' : '') +
        (seat.index === 0 ? ' hero-seat' : '') +
        ((vs.phase === 'playing' || vs.phase === 'insurance') && vs.activeSeat === seat.index ? ' active-seat' : '');

      const head = document.createElement('div');
      head.className = 'seat-box-head';
      const nw = document.createElement('div');
      nw.className = 'seat-name-wrap';
      const nm = document.createElement('span');
      nm.className = 'seat-name';
      nm.textContent = seatDisplayName(seat);
      const role = document.createElement('span');
      role.className = 'seat-role-tag';
      role.textContent = seat.isHuman ? t('roleHuman') : (appState.mode === 'p2p' ? t('roleHostAi') : ('Lv.' + seat.aiLevel));
      nw.append(nm, role);
      const chips = document.createElement('span');
      chips.className = 'seat-chips';
      chips.dir = 'ltr';
      chips.textContent = String(seat.chips);
      head.append(nw, chips);
      box.appendChild(head);

      const hw = document.createElement('div');
      hw.className = 'hands-wrap';
      const hands = seat.hands.length ? seat.hands : [{ cards: [], bet: seat.pendingBet, eval: null, outcome: null }];
      hands.forEach((h, hi) => {
        const cl = document.createElement('div');
        cl.className = 'hand-cluster' +
          (vs.phase === 'playing' && vs.activeSeat === seat.index && vs.activeHand === hi ? ' active-hand' : '');

        const cr = document.createElement('div');
        cr.className = 'hand-cards';
        let html = '';
        for (const c of h.cards) {
          html += (c === null || c === undefined)
            ? Cards.renderCardSVG(-1, { faceDown: true, fourColor: appState.fourColor })
            : Cards.renderCardSVG(c, { fourColor: appState.fourColor });
        }
        cr.innerHTML = html;
        cl.appendChild(cr);

        const meta = document.createElement('div');
        meta.className = 'hand-meta';
        if (h.eval) {
          const tp = document.createElement('span');
          tp.className = 'total-pill';
          tp.dir = 'ltr';
          if (h.eval.isBlackjack) { tp.textContent = 'BJ'; tp.classList.add('bj'); }
          else if (h.eval.isFiveCardCharlie) { tp.textContent = h.eval.total + ' 5CC'; tp.classList.add('charlie'); }
          else if (h.eval.isBust) { tp.textContent = h.eval.total; tp.classList.add('bust'); }
          else tp.textContent = (h.eval.isSoft ? 'S' : '') + h.eval.total;
          meta.appendChild(tp);
        }
        const bp = document.createElement('span');
        bp.className = 'bet-pill';
        bp.dir = 'ltr';
        bp.textContent = String(h.bet || seat.pendingBet);
        meta.appendChild(bp);

        if (h.outcome) {
          const op = document.createElement('span');
          op.className = 'outcome-pill ' + h.outcome;
          const labelMap = {
            win: 'outcomeWin', lose: 'outcomeLose', push: 'outcomePush',
            bj: 'outcomeBJ', charlie: 'outcomeCharlie', bust: 'outcomeBust',
            surrender: 'outcomeSurrender', dealer_bj: 'outcomeDealerBj'
          };
          op.textContent = t(labelMap[h.outcome] || 'outcomeLose');
          meta.appendChild(op);
        }
        cl.appendChild(meta);
        hw.appendChild(cl);
      });
      box.appendChild(hw);
      arc.appendChild(box);
    }
  }

  function renderStatusAndControls(vs, evalInfo) {
    const banner = el('turnBanner');
    const betBox = el('betControls');
    const insBox = el('insuranceControls');
    const playBox = el('playControls');
    const rebuyBtn = el('rebuyBtn');
    const selfSum = el('selfSummary');
    const mobileBar = el('mobileEvalBar');

    const activeSeat = vs.players[vs.activeSeat] || vs.players[0];
    const hero = vs.players[appState.mode === 'p2p' ? appState.mySeat : 0] || vs.players[0];
    if (hero) {
      selfSum.replaceChildren();
      const s1 = document.createElement('span');
      s1.textContent = seatDisplayName(hero) + ': ';
      const st = document.createElement('strong');
      st.dir = 'ltr';
      st.textContent = String(hero.chips);
      selfSum.append(s1, st);
      if (rebuyBtn) rebuyBtn.hidden = hero.chips >= vs.rules.minBet;
    }

    const canAct = appState.mode !== 'spectate' &&
      (appState.mode !== 'p2p' || vs.activeSeat === appState.mySeat) &&
      activeSeat && activeSeat.isHuman;

    const showBetStrip = vs.phase === 'betting' || vs.phase === 'resolved';
    betBox.hidden = !showBetStrip;
    insBox.hidden = vs.phase !== 'insurance';
    playBox.hidden = vs.phase !== 'playing';

    if (showBetStrip) {
      // Determine which human seat is adjusting bet (Pass & Play multi-seat, P2P guest, or seat 0)
      const humanSeats = vs.players.filter(p => p.isHuman);
      const seatTabs = el('betSeatTabs');
      if (appState.mode === 'p2p' && !appState.isHost) {
        appState.betSeatIdx = appState.mySeat;
      } else if (appState.mode !== 'local' || humanSeats.length < 2) {
        appState.betSeatIdx = 0;
      } else if (!vs.players[appState.betSeatIdx] || !vs.players[appState.betSeatIdx].isHuman) {
        appState.betSeatIdx = humanSeats[0].index;
      }
      if (seatTabs) {
        if (appState.mode === 'local' && humanSeats.length >= 2) {
          seatTabs.hidden = false;
          seatTabs.replaceChildren();
          for (const hs of humanSeats) {
            const pillBtn = document.createElement('button');
            pillBtn.type = 'button';
            pillBtn.className = 'bet-seat-pill' + (hs.index === appState.betSeatIdx ? ' active' : '');
            pillBtn.textContent = seatDisplayName(hs) + ' (' + hs.pendingBet + ')';
            pillBtn.onclick = () => { appState.betSeatIdx = hs.index; renderAll(); };
            seatTabs.appendChild(pillBtn);
          }
        } else {
          seatTabs.hidden = true;
        }
      }
      const betSeat = vs.players[appState.betSeatIdx] || hero;
      const bi = el('betInput');
      if (bi && betSeat) {
        bi.min = String(vs.rules.minBet);
        bi.max = String(Math.min(vs.rules.maxBet, Math.max(vs.rules.minBet, betSeat.chips)));
        bi.value = String(betSeat.pendingBet);
      }
      const dealBtn = el('dealBtn');
      if (dealBtn) {
        dealBtn.textContent = vs.phase === 'resolved' ? t('nextRound') : t('dealBtn');
        dealBtn.disabled = appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost);
      }
    }

    if (vs.phase === 'betting') {
      banner.textContent = t('statusBetting');
    } else if (vs.phase === 'insurance') {
      banner.textContent = t('statusInsurance', { name: seatDisplayName(activeSeat) });
      const activeH = activeSeat && activeSeat.hands[0];
      const hasBj = activeH && activeH.eval && activeH.eval.isBlackjack;
      el('insYesBtn').textContent = hasBj ? t('evenMoney') : t('takeInsurance');
      el('insYesBtn').disabled = !canAct || !vs.legalActions.includes('insurance');
      el('insNoBtn').disabled = !canAct;
      el('insYesBtn').classList.toggle('eval-rec', Boolean(evalInfo && evalInfo.bestAction === 'insurance'));
      el('insNoBtn').classList.toggle('eval-rec', Boolean(evalInfo && evalInfo.bestAction === 'no_insurance'));
    } else if (vs.phase === 'playing') {
      banner.textContent = activeSeat.isHuman
        ? t('statusTurn', { name: seatDisplayName(activeSeat) })
        : t('statusAiTurn', { name: seatDisplayName(activeSeat), lv: activeSeat.aiLevel });
    } else if (vs.phase === 'dealer') {
      banner.textContent = t('statusDealerTurn');
    } else {
      const dr = vs.dealer.result;
      banner.textContent = dr && dr.isBlackjack ? t('dealerBJ')
        : dr && dr.isBust ? t('dealerBust')
        : t('statusResolved', { n: vs.roundNo });
    }

    const mapBtns = [
      ['hitBtn', 'hit'],
      ['standBtn', 'stand'],
      ['doubleBtn', 'double'],
      ['splitBtn', 'split'],
      ['surrenderBtn', 'surrender']
    ];
    for (const [id, act] of mapBtns) {
      const btn = el(id);
      if (!btn) continue;
      btn.disabled = !canAct || vs.phase !== 'playing' || !vs.legalActions.includes(act);
      btn.classList.toggle('eval-rec', Boolean(evalInfo && evalInfo.bestAction === act && canAct));
    }

    if (mobileBar) {
      if (evalInfo && evalInfo.bestAction) {
        mobileBar.hidden = false;
        const evStr = (evalInfo.bestEv >= 0 ? '+' : '') + evalInfo.bestEv.toFixed(3);
        mobileBar.textContent = '◎ ' + actionLabel(evalInfo.bestAction) + ' (EV ' + evStr + ')';
      } else {
        mobileBar.hidden = true;
      }
    }
  }

  function actionLabel(act) {
    const map = {
      hit: 'hit', stand: 'stand', double: 'double', split: 'split', surrender: 'surrender',
      insurance: 'takeInsurance', no_insurance: 'skipInsurance'
    };
    return t(map[act] || act);
  }

  function renderPuzzleBanner(g) {
    const bn = el('puzzleBanner');
    if (!bn) return;
    if (!g.puzzleId) { bn.hidden = true; return; }
    const pz = Core.PUZZLES.find(p => p.id === g.puzzleId);
    if (!pz) { bn.hidden = true; return; }
    bn.hidden = false;
    el('puzzleTitle').textContent = t(pz.titleKey);
    el('puzzleDesc').textContent = t(pz.descKey);
  }

  function renderScoreboard(g) {
    const grid = el('scoreboardGrid');
    grid.replaceChildren();
    for (const s of g.players) {
      const cell = document.createElement('div');
      cell.className = 'sb-cell';
      const nm = document.createElement('span');
      nm.className = 'sb-name';
      nm.textContent = seatDisplayName(s);
      const net = document.createElement('span');
      net.className = 'sb-net ' + (s.stats.netTotal > 0 ? 'pos' : s.stats.netTotal < 0 ? 'neg' : '');
      net.dir = 'ltr';
      net.textContent = fmtNet(s.stats.netTotal);
      cell.append(nm, net);
      grid.appendChild(cell);
    }
    const scope = isMultiplayer() ? appState.multiScores : appState.soloScores;
    el('scoreScopeNote').textContent = (isMultiplayer() ? t('scoreScopeMulti') : t('scoreScopeSolo')) +
      ' · ' + scope.wins + 'W/' + scope.losses + 'L/' + scope.pushes + 'P · BJ ' + scope.bjs + ' · Net ' + fmtNet(scope.net);
  }

  function renderTracker(vs) {
    const st = vs.shoeStats;
    el('trackerSummary').textContent = st.seenCount + '/' + st.totalCards + ' (' + st.remainingCards + ' left)';

    const hm = el('hiloMetrics');
    hm.replaceChildren();
    const rcCls = st.runningCount > 0 ? 'hot' : st.runningCount < 0 ? 'cold' : '';
    const tcCls = st.trueCount >= 2 ? 'hot' : st.trueCount <= -2 ? 'cold' : '';
    const items = [
      [t('runningCount'), (st.runningCount > 0 ? '+' : '') + st.runningCount, rcCls],
      [t('trueCount'), (st.trueCount > 0 ? '+' : '') + st.trueCount.toFixed(1), tcCls],
      [t('decksLeft'), st.remainingDecks.toFixed(1), '']
    ];
    for (const [label, val, cls] of items) {
      const box = document.createElement('div');
      box.className = 'hm-box';
      const sm = document.createElement('small');
      sm.textContent = label;
      const sg = document.createElement('strong');
      sg.dir = 'ltr';
      if (cls) sg.className = cls;
      sg.textContent = val;
      box.append(sm, sg);
      hm.appendChild(box);
    }

    const pct = st.totalCards > 0 ? Math.min(100, (st.seenCount / st.totalCards) * 100) : 0;
    el('penBarFill').style.width = pct.toFixed(1) + '%';
    el('penCutMark').style.left = (vs.rules.penetration * 100).toFixed(1) + '%';

    const rGrid = el('rankGrid');
    rGrid.replaceChildren();
    const maxPerRank = vs.rules.decks * 4;
    for (let r = 0; r < 13; r++) {
      const rem = st.remByRank[r];
      const col = document.createElement('div');
      col.className = 'rk-col';
      const track = document.createElement('div');
      track.className = 'rk-bar-track';
      const bar = document.createElement('div');
      const tag = (r >= 1 && r <= 5) ? 'low' : (r >= 6 && r <= 8) ? 'mid' : 'high';
      bar.className = 'rk-bar ' + tag;
      bar.style.height = Math.round((rem / maxPerRank) * 100) + '%';
      track.appendChild(bar);
      const rc = document.createElement('span');
      rc.className = 'rk-rem';
      rc.textContent = String(rem);
      const lbl = document.createElement('span');
      lbl.className = 'rk-lbl';
      lbl.textContent = Core.RANK_LABELS[r];
      const tg = document.createElement('span');
      tg.className = 'rk-tag';
      tg.textContent = tag === 'low' ? '+1' : tag === 'mid' ? '0' : '−1';
      col.append(track, rc, lbl, tg);
      rGrid.appendChild(col);
    }

    // Mini Hi-Lo True Count Sparkline SVG
    const box = el('tcChartBox');
    const hist = vs.tcHistory && vs.tcHistory.length ? vs.tcHistory : [0];
    const w = 260, h = 44;
    const minV = Math.min(-4, ...hist);
    const maxV = Math.max(4, ...hist);
    const span = Math.max(1, maxV - minV);
    const pts = hist.map((v, i) => {
      const x = hist.length === 1 ? w / 2 : (i / (hist.length - 1)) * (w - 8) + 4;
      const y = h - 4 - ((v - minV) / span) * (h - 8);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    const y0 = (h - 4 - ((0 - minV) / span) * (h - 8)).toFixed(1);
    box.innerHTML = '<svg viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">' +
      '<line x1="0" y1="' + y0 + '" x2="' + w + '" y2="' + y0 + '" stroke="#b8b0a0" stroke-dasharray="3 3" stroke-width="1"/>' +
      '<polyline fill="none" stroke="#38574a" stroke-width="2" points="' + pts + '"/></svg>';
  }

  function renderActionLog(g) {
    const ol = el('actionLog');
    ol.replaceChildren();
    for (const entry of g.log.slice(-80)) {
      const li = document.createElement('li');
      if (entry.kind === 'round_start') {
        li.className = 'log-round';
        li.textContent = t('logRound', { n: entry.roundNo }) + ' · ' + entry.bets.join('/');
      } else if (entry.kind === 'shuffle') {
        li.className = 'log-round';
        li.textContent = t('logShuffle');
      } else if (entry.kind === 'rebuy') {
        li.textContent = t('logRebuy', { name: seatDisplayName(g.players[entry.seat]), amt: entry.amount });
      } else if (entry.kind === 'dealer_bj') {
        li.textContent = t('logDealerBj');
      } else if (entry.kind === 'dealer_hit') {
        li.textContent = t('logDealerHit', { card: Cards.cardLabel(entry.card), tot: entry.total });
      } else if (entry.kind === 'settle') {
        li.textContent = t('logSettle', { tot: entry.dealerBust ? 'BUST' : entry.dealerTotal });
      } else if (entry.kind === 'action') {
        const sName = seatDisplayName(g.players[entry.seat]);
        const cStr = entry.card !== undefined ? ' ' + Cards.cardLabel(entry.card) : '';
        const tStr = entry.total !== undefined ? ' (' + entry.total + ')' : '';
        li.textContent = sName + ': ' + actionLabel(entry.action) + cStr + tStr;
      }
      ol.appendChild(li);
    }
    ol.scrollTop = ol.scrollHeight;
  }

  function renderEvalPanel(vs, evalInfo) {
    const body = el('evalBody');
    body.replaceChildren();
    if (!appState.evalOn) {
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('evalPrompt');
      body.appendChild(p);
      return;
    }
    if (!canSeatUseEval(vs.activeSeat)) {
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('assistPolicy') + ': ' + t('assistOff');
      body.appendChild(p);
      return;
    }
    const info = evalInfo || AI.evaluateState(vs);
    const grid = document.createElement('div');
    grid.className = 'eval-grid';
    const st = info.shoeStats;
    const statsData = [
      [t('trueCount'), (st.trueCount > 0 ? '+' : '') + st.trueCount.toFixed(1)],
      [t('betAdvice'), String(info.betSuggestion || vs.rules.minBet)]
    ];
    for (const [k, v] of statsData) {
      const box = document.createElement('div');
      box.className = 'eval-stat';
      const sm = document.createElement('small'); sm.textContent = k;
      const sg = document.createElement('strong'); sg.dir = 'ltr'; sg.textContent = v;
      box.append(sm, sg);
      grid.appendChild(box);
    }
    body.appendChild(grid);

    if (info.bestAction) {
      const rec = document.createElement('div');
      rec.className = 'eval-rec-box';
      const title = document.createElement('strong');
      title.textContent = t('bestMove') + ': ' + actionLabel(info.bestAction);
      const reason = document.createElement('div');
      reason.textContent = t(info.reasonKey);
      rec.append(title, reason);
      body.appendChild(rec);
    }

    if (info.actions && info.actions.length) {
      const tbl = document.createElement('table');
      tbl.className = 'eval-ev-table';
      const thead = document.createElement('thead');
      const hr = document.createElement('tr');
      for (const hKey of ['actionCol', 'evCol', 'deltaCol']) {
        const th = document.createElement('th');
        th.textContent = t(hKey);
        hr.appendChild(th);
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);
      const tbody = document.createElement('tbody');
      info.actions.forEach((row, idx) => {
        const tr = document.createElement('tr');
        if (idx === 0) tr.className = 'best-row';
        const tdA = document.createElement('td');
        tdA.textContent = actionLabel(row.action);
        const tdE = document.createElement('td');
        tdE.dir = 'ltr';
        tdE.className = row.ev >= 0 ? 'eval-ev-pos' : 'eval-ev-neg';
        tdE.textContent = (row.ev >= 0 ? '+' : '') + row.ev.toFixed(4);
        const tdD = document.createElement('td');
        tdD.dir = 'ltr';
        tdD.textContent = idx === 0 ? '—' : row.delta.toFixed(4);
        tr.append(tdA, tdE, tdD);
        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      body.appendChild(tbl);
    }
  }

  function renderResultOverlay(g) {
    const ov = el('roundResult');
    if (g.phase !== 'resolved' || appState.resultDismissedRound === g.roundNo) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    const dr = g.dealer.result || Core.evalHand(g.dealer.cards);
    const pSelf = g.players[appState.mode === 'p2p' ? appState.mySeat : 0] || g.players[0];
    el('resultHeadline').textContent = pSelf.roundNet > 0 ? t('outcomeWin') : pSelf.roundNet < 0 ? t('outcomeLose') : t('outcomePush');
    el('resultSub').textContent = t('dealerLabel') + ': ' + (dr.isBlackjack ? 'Blackjack' : dr.isBust ? dr.total + ' BUST' : dr.total);

    const cryptoDiv = el('resultCrypto');
    if (g.cryptoVerified === true) {
      cryptoDiv.hidden = false;
      cryptoDiv.className = 'result-crypto';
      cryptoDiv.textContent = '✓ ' + t('cryptoVerifiedOk');
    } else if (g.cryptoVerified === false) {
      cryptoDiv.hidden = false;
      cryptoDiv.className = 'result-crypto fail';
      cryptoDiv.textContent = '⚠ ' + t('cryptoVerifiedFail');
    } else {
      cryptoDiv.hidden = true;
    }

    const rows = el('resultRows');
    rows.replaceChildren();
    for (const s of g.players) {
      const r = document.createElement('div');
      r.className = 'res-row';
      const nm = document.createElement('span');
      nm.textContent = seatDisplayName(s);
      const val = document.createElement('strong');
      val.dir = 'ltr';
      val.className = s.roundNet > 0 ? 'pos' : s.roundNet < 0 ? 'neg' : '';
      val.textContent = fmtNet(s.roundNet);
      r.append(nm, val);
      rows.appendChild(r);
    }
  }

  // ---------- Dialogs & Controls ----------
  function setMobileTab(tab) {
    appState.activeTab = tab;
    document.querySelector('.workspace').dataset.tab = tab;
    for (const btn of document.querySelectorAll('.mobile-tabs .tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === tab);
    }
  }

  function setSideTab(tab) {
    appState.sideTab = tab;
    el('paneSide').dataset.sideTab = tab;
    for (const btn of document.querySelectorAll('.side-tabs .side-tab-btn')) {
      const active = btn.dataset.sideTarget === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
  }

  function syncModeDialogFromRules() {
    el('rPlayerCount').value = String(appState.rules.playerCount);
    el('rAllFaceUp').checked = appState.rules.allFaceUp;
    el('rDecks').value = String(appState.rules.decks);
    el('rSoft17').value = appState.rules.dealerHitsSoft17 ? 'h17' : 's17';
    el('rBjPayout').value = appState.rules.bjPayout;
    el('rPenetration').value = String(appState.rules.penetration);
    el('rDas').checked = appState.rules.das;
    el('rSurrender').checked = appState.rules.surrender;
    el('rInsurance').checked = appState.rules.insurance;
    el('rCharlie').checked = appState.rules.fiveCardCharlie;
    el('rResplitAces').checked = appState.rules.resplitAces;
    el('assistPolicySelect').value = appState.assistPolicy;
    appState.pendingMode = (appState.mode === 'puzzle' || appState.mode === 'spectate') ? 'solo' : appState.mode;
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.classList.toggle('active', btn.dataset.mode === appState.pendingMode);
    }
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      const p = Core.RULE_PRESETS[btn.dataset.preset];
      const matches = Boolean(p &&
        p.decks === appState.rules.decks &&
        p.dealerHitsSoft17 === appState.rules.dealerHitsSoft17 &&
        p.bjPayout === appState.rules.bjPayout &&
        p.das === appState.rules.das &&
        p.surrender === appState.rules.surrender &&
        p.insurance === appState.rules.insurance &&
        p.fiveCardCharlie === appState.rules.fiveCardCharlie &&
        p.resplitAces === appState.rules.resplitAces);
      btn.classList.toggle('active', matches);
    }
    el('p2pLobbyBox').hidden = appState.pendingMode !== 'p2p';
    renderSeatConfigRows();
    updateP2PRoomUI(appState.roomCode ? 'ready' : '');
  }

  function renderSeatConfigRows() {
    const box = el('seatConfigBox');
    box.replaceChildren();
    const count = Number(el('rPlayerCount').value) || 1;
    for (let i = 0; i < count; i++) {
      const cfg = appState.seatsConfig[i] || { isHuman: i === 0, aiLevel: appState.aiLevel };
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('span');
      lbl.textContent = t('seatPlayer') + ' ' + (i + 1);
      const sel = document.createElement('select');
      sel.dataset.seatIdx = String(i);
      const optH = document.createElement('option');
      optH.value = 'human'; optH.textContent = t('roleHuman');
      sel.appendChild(optH);
      for (let lv = 1; lv <= 6; lv++) {
        const opt = document.createElement('option');
        opt.value = 'ai:' + lv;
        opt.textContent = 'AI Lv.' + lv;
        sel.appendChild(opt);
      }
      sel.value = cfg.isHuman ? 'human' : ('ai:' + (cfg.aiLevel || appState.aiLevel));
      sel.onchange = () => {
        if (!appState.seatsConfig[i]) appState.seatsConfig[i] = { isHuman: true, aiLevel: appState.aiLevel };
        if (sel.value === 'human') appState.seatsConfig[i].isHuman = true;
        else {
          appState.seatsConfig[i].isHuman = false;
          appState.seatsConfig[i].aiLevel = Number(sel.value.split(':')[1]) || 5;
        }
      };
      row.append(lbl, sel);
      box.appendChild(row);
    }
  }

  function buildShareUrl() {
    const base = location.origin + location.pathname;
    const params = new URLSearchParams();
    params.set('lang', appState.lang);
    if (appState.roomCode) params.set('room', appState.roomCode);
    const hashParts = [];
    if (appState.game && appState.game.puzzleId) hashParts.push('puzzle=' + encodeURIComponent(appState.game.puzzleId));
    hashParts.push('rules=' + encodeURIComponent(Core.encodeRulesCode(appState.rules)));
    return base + '?' + params.toString() + '#' + hashParts.join('&');
  }

  function openShareDialog() {
    const shareUrl = buildShareUrl();
    el('shareDesc').textContent = t('shareDesc');
    el('shareUrlInput').value = shareUrl;
    const qrBox = el('shareQrBox');
    qrBox.replaceChildren();
    try {
      const qr = window.QrEncode(shareUrl, 'M');
      qrBox.innerHTML = qr.toSvg({ pixelSize: 176, margin: 2, fg: '#2c2a26', bg: '#ffffff' });
    } catch {
      qrBox.textContent = shareUrl;
    }
    const nativeBtn = el('shareNativeBtn');
    if (nativeBtn) nativeBtn.hidden = !(navigator && typeof navigator.share === 'function');
    el('shareDialog').showModal();
  }

  function openPuzzleDialog() {
    const list = el('puzzleList');
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const item = document.createElement('div');
      item.className = 'puzzle-item';
      const info = document.createElement('div');
      info.className = 'puzzle-item-info';
      const st = document.createElement('strong'); st.textContent = t(pz.titleKey);
      const sp = document.createElement('span'); sp.textContent = t(pz.descKey);
      info.append(st, sp);
      const btns = document.createElement('div');
      btns.className = 'puzzle-item-btns';
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'act-btn primary';
      loadBtn.textContent = t('pzLoad');
      loadBtn.onclick = () => { loadPuzzle(pz.id); el('puzzleDialog').close(); };
      btns.appendChild(loadBtn);
      item.append(info, btns);
      list.appendChild(item);
    }
    el('puzzleDialog').showModal();
  }

  function loadPuzzle(puzzleId) {
    const g = Core.createPuzzleState(puzzleId);
    if (!g) return false;
    cleanup();
    appState.mode = 'puzzle';
    appState.game = g;
    appState.resultDismissedRound = -1;
    setMobileTab('table');
    renderAll();
    return true;
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(t('copied')), () => fallbackCopy(text));
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast(t('copied')); } catch { /* ignore */ }
    ta.remove();
  }

  function bindEvents() {
    el('language').onchange = e => {
      appState.langPref = e.target.value;
      persistPrefs();
      applyLanguage();
    };
    el('levelSelect').onchange = e => {
      appState.aiLevel = Number(e.target.value) || 5;
      if (appState.game) {
        for (const s of appState.game.players) if (!s.isHuman) s.aiLevel = appState.aiLevel;
      }
      persistPrefs();
      renderAll();
    };
    el('shareBtn').onclick = openShareDialog;
    el('resultShareBtn').onclick = openShareDialog;
    el('help').onclick = () => el('helpDialog').showModal();
    el('modeBtn').onclick = () => { syncModeDialogFromRules(); el('modeDialog').showModal(); };
    el('puzzleBtn').onclick = openPuzzleDialog;
    el('puzzleHintBtn').onclick = () => {
      const pz = appState.game && Core.PUZZLES.find(p => p.id === appState.game.puzzleId);
      if (pz) showToast(t(pz.hintKey));
    };

    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.onclick = () => el(btn.dataset.close)?.close();
    }

    el('hitBtn').onclick = () => performAction('hit');
    el('standBtn').onclick = () => performAction('stand');
    el('doubleBtn').onclick = () => performAction('double');
    el('splitBtn').onclick = () => performAction('split');
    el('surrenderBtn').onclick = () => performAction('surrender');
    el('insYesBtn').onclick = () => performAction('insurance');
    el('insNoBtn').onclick = () => performAction('no_insurance');

    // Chip rack & Deal (works in both betting and resolved phases; supports multi-seat Pass & Play and P2P Guest)
    function updateSeatBet(amount) {
      const g = appState.game;
      if (!g || (g.phase !== 'betting' && g.phase !== 'resolved')) return;
      if (appState.mode === 'spectate') return;
      const seatIdx = appState.mode === 'p2p' ? appState.mySeat : appState.betSeatIdx;
      if (appState.mode === 'p2p' && !appState.isHost) {
        if (appState.transport) {
          appState.transport.sendTo(appState.transport.hostPeerId, { type: 'bjk_set_bet', seat: seatIdx, amount: Number(amount) });
        }
        return;
      }
      if (Core.setBet(g, seatIdx, amount)) {
        broadcastP2PState();
        renderAll();
      }
    }
    for (const btn of document.querySelectorAll('.chip-btn[data-chip]')) {
      btn.onclick = () => {
        const g = appState.game;
        if (!g || (g.phase !== 'betting' && g.phase !== 'resolved')) return;
        const seatIdx = appState.mode === 'p2p' ? appState.mySeat : appState.betSeatIdx;
        const seat = g.players[seatIdx] || g.players[0];
        const delta = Number(btn.dataset.chip) || 10;
        updateSeatBet(seat.pendingBet + delta);
      };
    }
    el('chipMaxBtn').onclick = () => {
      const g = appState.game;
      if (g) updateSeatBet(g.rules.maxBet);
    };
    el('chipClearBtn').onclick = () => {
      const g = appState.game;
      if (g) updateSeatBet(g.rules.minBet);
    };
    el('betInput').onchange = e => {
      updateSeatBet(e.target.value);
    };
    el('dealBtn').onclick = dealNextHand;
    el('rebuyBtn').onclick = () => {
      if (appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost)) return;
      const g = appState.game;
      if (g && Core.freeRebuy(g, 0, g.rules.startChips)) {
        showToast(t('rebuyDone'));
        broadcastP2PState();
        renderAll();
      }
    };

    el('resultNextBtn').onclick = dealNextHand;
    el('resultCloseBtn').onclick = () => {
      if (appState.game) { appState.resultDismissedRound = appState.game.roundNo; renderAll(); }
    };
    el('resultReplayBtn').onclick = () => {
      if (appState.game) { appState.resultDismissedRound = appState.game.roundNo; renderAll(); }
    };
    el('undoBtn').onclick = handleUndoClick;
    el('redoBtn').onclick = handleRedoClick;
    el('undoAcceptBtn').onclick = () => {
      el('undoReqDialog').close();
      const g = appState.game;
      if (appState.pendingUndoReq === 'p2p') {
        if (appState.isHost && g && Core.canUndo(g)) {
          cancelAiTimer();
          Core.undo(g);
          appState.resultDismissedRound = -1;
          broadcastP2PState();
          renderAll();
        }
        if (appState.transport && appState.pendingUndoPeer) {
          appState.transport.sendTo(appState.pendingUndoPeer, { type: 'bjk_undo_resp', accepted: true });
        }
      } else if (g && Core.canUndo(g)) {
        Core.undo(g);
        appState.resultDismissedRound = -1;
        renderAll();
      }
      appState.pendingUndoReq = null;
      appState.pendingUndoPeer = null;
    };
    el('undoDeclineBtn').onclick = () => {
      el('undoReqDialog').close();
      if (appState.pendingUndoReq === 'p2p' && appState.transport && appState.pendingUndoPeer) {
        appState.transport.sendTo(appState.pendingUndoPeer, { type: 'bjk_undo_resp', accepted: false });
      }
      appState.pendingUndoReq = null;
      appState.pendingUndoPeer = null;
    };

    el('undoReqDialog').addEventListener('close', () => {
      appState.pendingUndoReq = null;
      appState.pendingUndoPeer = null;
    });

    function toggleEval() {
      appState.evalOn = !appState.evalOn;
      renderAll();
    }
    function handleNewRoundClick() {
      if (appState.mode === 'spectate' || (appState.mode === 'p2p' && !appState.isHost)) return;
      if (appState.mode === 'puzzle') {
        startNewGame({ mode: 'solo', autoDeal: true });
      } else if (appState.game && appState.game.phase === 'resolved') {
        dealNextHand();
      } else if (appState.game && (appState.game.phase === 'playing' || appState.game.phase === 'insurance')) {
        cancelAiTimer();
        Core.abortRound(appState.game);
        appState.resultDismissedRound = -1;
        broadcastP2PState();
        renderAll();
      }
    }
    el('evalToggleBtn').onclick = toggleEval;
    el('evalStatusTag').onclick = toggleEval;
    el('newRoundBtn').onclick = handleNewRoundClick;
    if (el('mUndoBtn')) el('mUndoBtn').onclick = handleUndoClick;
    if (el('mRedoBtn')) el('mRedoBtn').onclick = handleRedoClick;
    if (el('mEvalBtn')) el('mEvalBtn').onclick = toggleEval;
    if (el('mNewRoundBtn')) el('mNewRoundBtn').onclick = handleNewRoundClick;
    if (el('mModeBtn')) el('mModeBtn').onclick = () => { syncModeDialogFromRules(); el('modeDialog').showModal(); };
    el('resetScoreBtn').onclick = () => {
      soloOutcomes.delete(appState.game);
      if (isMultiplayer()) appState.multiScores = { hands: 0, wins: 0, losses: 0, pushes: 0, bjs: 0, net: 0 };
      else appState.soloScores = { hands: 0, wins: 0, losses: 0, pushes: 0, bjs: 0, net: 0 };
      if (appState.game) {
        appState.game.players.forEach(p => {
          p.stats = { hands: 0, wins: 0, losses: 0, pushes: 0, bjs: 0, netTotal: 0 };
        });
      }
      persistPrefs();
      renderAll();
    };

    // Pass & Play curtain reveal
    el('curtainRevealBtn').onclick = () => {
      const g = appState.game;
      if (!g) return;
      appState.curtainClearedKey = g.roundNo + ':' + g.activeSeat + ':' + g.phase;
      el('passCurtain').hidden = true;
    };

    // Side tabs & mobile tabs
    for (const btn of document.querySelectorAll('.side-tabs .side-tab-btn')) {
      btn.onclick = () => setSideTab(btn.dataset.sideTarget);
    }
    for (const btn of document.querySelectorAll('.mobile-tabs .tab-btn')) {
      btn.onclick = () => setMobileTab(btn.dataset.tabTarget);
    }

    // Mode dialog controls
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.onclick = () => {
        appState.pendingMode = btn.dataset.mode;
        for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) b.classList.toggle('active', b === btn);
        el('p2pLobbyBox').hidden = appState.pendingMode !== 'p2p';
      };
    }
    el('rPlayerCount').onchange = renderSeatConfigRows;
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.onclick = () => {
        const preset = Core.RULE_PRESETS[btn.dataset.preset];
        if (!preset) return;
        for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) b.classList.toggle('active', b === btn);
        el('rDecks').value = String(preset.decks);
        el('rSoft17').value = preset.dealerHitsSoft17 ? 'h17' : 's17';
        el('rBjPayout').value = preset.bjPayout;
        el('rPenetration').value = String(preset.penetration);
        el('rDas').checked = preset.das;
        el('rSurrender').checked = preset.surrender;
        el('rInsurance').checked = preset.insurance;
        el('rCharlie').checked = preset.fiveCardCharlie;
        el('rResplitAces').checked = preset.resplitAces;
      };
    }
    el('applyModeBtn').onclick = () => {
      appState.assistPolicy = el('assistPolicySelect').value;
      const newRules = Core.normalizeRules({
        decks: Number(el('rDecks').value),
        dealerHitsSoft17: el('rSoft17').value === 'h17',
        bjPayout: el('rBjPayout').value,
        penetration: Number(el('rPenetration').value),
        das: el('rDas').checked,
        surrender: el('rSurrender').checked,
        insurance: el('rInsurance').checked,
        fiveCardCharlie: el('rCharlie').checked,
        resplitAces: el('rResplitAces').checked,
        playerCount: Number(el('rPlayerCount').value),
        allFaceUp: el('rAllFaceUp').checked
      });
      appState.rules = newRules;
      persistPrefs();
      el('modeDialog').close();
      if (appState.pendingMode !== 'p2p') {
        closeP2P();
        startNewGame({ mode: appState.pendingMode, rules: newRules, autoDeal: true });
      } else if (!appState.roomCode) {
        const code = el('joinRoomInput').value.trim();
        if (code.length >= 4) {
          startP2P({ isHost: false, role: 'player', roomCode: code, transportMode: el('p2pTransportSelect').value });
        } else {
          startP2P({ isHost: true, role: 'player', transportMode: el('p2pTransportSelect').value });
        }
      } else {
        renderAll();
      }
    };

    // P2P Lobby buttons
    el('createRoomBtn').onclick = () => {
      el('modeDialog').close();
      startP2P({ isHost: true, role: 'player', transportMode: el('p2pTransportSelect').value });
    };
    el('joinRoomBtn').onclick = () => {
      const code = el('joinRoomInput').value;
      if (!code.trim()) return;
      el('modeDialog').close();
      startP2P({ isHost: false, role: 'player', roomCode: code, transportMode: el('p2pTransportSelect').value });
    };
    el('spectateBtn').onclick = () => {
      const code = el('joinRoomInput').value;
      if (!code.trim()) return;
      el('modeDialog').close();
      startP2P({ isHost: false, role: 'spectator', roomCode: code, transportMode: el('p2pTransportSelect').value });
    };
    el('leaveToAiBtn').onclick = () => {
      if (appState.transport && !appState.isHost) {
        appState.transport.sendTo(appState.transport.hostPeerId, { type: 'bjk_handover_keys', seat: appState.mySeat });
        appState.transport.leaveVoluntarily();
      }
      closeP2P();
      startNewGame({ mode: 'solo', autoDeal: true });
    };
    el('disconnectBtn').onclick = () => {
      closeP2P();
      startNewGame({ mode: 'solo', autoDeal: true });
    };

    // IO Record Dialog
    el('ioBtn').onclick = () => {
      el('ioTextarea').value = appState.game ? Core.exportRecord(appState.game) : '';
      el('ioStatus').textContent = '';
      el('ioDialog').showModal();
    };
    el('ioCopyBtn').onclick = () => copyText(el('ioTextarea').value);
    el('ioDownloadBtn').onclick = () => {
      const blob = new Blob([el('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', blobUrl);
      a.download = 'blackjack-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 500);
    };
    el('ioImportBtn').onclick = () => {
      const res = Core.importRecord(el('ioTextarea').value);
      if (!res.ok) {
        el('ioStatus').textContent = t('recordBad');
        return;
      }
      appState.game = res.state;
      appState.rules = res.state.rules;
      appState.resultDismissedRound = -1;
      el('ioDialog').close();
      showToast(t('recordLoaded'));
      renderAll();
    };

    // Share Dialog actions
    el('shareCopyLinkBtn').onclick = () => copyText(el('shareUrlInput').value);
    el('shareCopyRecordBtn').onclick = () => copyText(appState.game ? Core.exportRecord(appState.game) : '');
    el('shareNativeBtn').onclick = () => {
      if (navigator.share) navigator.share({ title: t('appTitle'), url: el('shareUrlInput').value }).catch(() => {});
    };

    // Appearance sync
    const feltSel = el('feltSelect');
    if (feltSel) feltSel.onchange = e => { appState.felt = e.target.value; applyAppearance(); persistPrefs(); };
    const spEl = el('helpAiSpeedSelect');
    if (spEl) spEl.onchange = e => { appState.aiSpeed = e.target.value; persistPrefs(); };
    const feltArea = document.querySelector('.table-felt');
    if (feltArea) {
      feltArea.addEventListener('click', e => {
        if (e.target.closest('button, a, select, input, .player-hand, .round-result')) return;
        flushPendingPacing();
      });
    }
    const fcToggle = el('fourColorToggle');
    if (fcToggle) fcToggle.onchange = e => { appState.fourColor = e.target.checked; applyAppearance(); persistPrefs(); renderAll(); };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.onclick = () => {
        appState.shellTheme = btn.dataset.swatch;
        persistPrefs();
        applyShellTheme();
      };
    });
    if (el('helpShellColor')) {
      el('helpShellColor').oninput = e => {
        appState.shellTheme = 'custom';
        appState.shellCustomColor = e.target.value;
        persistPrefs();
        applyShellTheme();
      };
    }
    initPaneResizer();

    // Fatal Error Escape Hatch (uses location.replace, never reload!)
    el('fatalResetBtn').onclick = () => { safeRemoveStorage(); location.replace(location.href); };
    el('fatalReloadBtn').onclick = () => { location.replace(location.href); };

    // Keyboard shortcuts (H/S/D/P/R play, Enter/Space deal/next, Z undo, Y forward, E eval, ? help)
    document.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
      if (e.key === '?' && !el('helpDialog').open) { el('helpDialog').showModal(); return; }
      if (document.querySelector('dialog[open]')) return;
      const curtain = el('passCurtain');
      if (curtain && !curtain.hidden) return;
      const k = e.key.toLowerCase();
      if (k === 'h' && !el('hitBtn').disabled && !el('playControls').hidden) { e.preventDefault(); performAction('hit'); }
      else if (k === 's' && !el('standBtn').disabled && !el('playControls').hidden) { e.preventDefault(); performAction('stand'); }
      else if (k === 'd' && !el('doubleBtn').disabled && !el('playControls').hidden) { e.preventDefault(); performAction('double'); }
      else if (k === 'p' && !el('splitBtn').disabled && !el('playControls').hidden) { e.preventDefault(); performAction('split'); }
      else if (k === 'r' && !el('surrenderBtn').disabled && !el('playControls').hidden) { e.preventDefault(); performAction('surrender'); }
      else if ((e.key === 'Enter' || e.key === ' ') && appState.game && (appState.game.phase === 'betting' || appState.game.phase === 'resolved') && !el('dealBtn').disabled) {
        e.preventDefault();
        dealNextHand();
      }
      else if (k === 'z' && !el('undoBtn').disabled) { e.preventDefault(); handleUndoClick(); }
      else if (k === 'y' && !el('redoBtn').disabled) { e.preventDefault(); handleRedoClick(); }
      else if (k === 'e') { e.preventDefault(); toggleEval(); }
    });
  }

  function handleFatal(err) {
    const ov = el('fatalOverlay');
    if (!ov) return;
    el('fatalMsg').textContent = err && err.message ? err.message : String(err);
    ov.hidden = false;
  }
  window.addEventListener('error', ev => { if (ev.error) handleFatal(ev.error); });
  window.addEventListener('unhandledrejection', ev => { if (ev.reason) handleFatal(ev.reason); });
  window.addEventListener('beforeunload', cleanup);

  window.blackjackCanReplace = () => !appState.game || appState.game.phase === 'betting' || appState.game.phase === 'resolved';

  // Public inspection & test handle for E2E verification
  window.BlackjackApp = {
    getState: () => ({
      mode: appState.mode,
      room: appState.roomCode,
      phase: appState.game ? appState.game.phase : null,
      roundNo: appState.game ? appState.game.roundNo : 0,
      playerCount: appState.game ? appState.game.players.length : 0,
      pendingBet: appState.game && appState.game.players[0] ? appState.game.players[0].pendingBet : 0,
      undoCount: appState.game ? appState.game.history.length : 0,
      redoCount: appState.game ? appState.game.future.length : 0,
      evalOn: appState.evalOn,
      dealerHoleHidden: appState.game ? appState.game.dealer.holeHidden : true,
      cryptoVerified: appState.game ? appState.game.cryptoVerified : null
    }),
    loadPuzzle,
    startPassPlay(seatsCount, allFaceUp) {
      const n = Math.max(2, Math.min(4, Number(seatsCount) || 2));
      const rules = Core.normalizeRules(Object.assign({}, appState.rules, { playerCount: n, allFaceUp: Boolean(allFaceUp) }));
      const seats = Array.from({ length: n }, (_, i) => ({ isHuman: true, aiLevel: appState.aiLevel, name: 'P' + (i + 1) }));
      startNewGame({ mode: 'local', rules, seats, autoDeal: true });
    },
    startLocalP2P(opts) {
      startP2P(Object.assign({ transportMode: 'local' }, opts));
    },
    dealNext: dealNextHand,
    setEval(v) { appState.evalOn = Boolean(v); renderAll(); }
  };

  function boot() {
    populateSelectors();
    applyAppearance();
    bindEvents();
    applyLanguage();

    // Parse URL deep links (rules / puzzle / room)
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ''));
    const rulesParam = hashParams.get('rules');
    if (rulesParam) appState.rules = Core.decodeRulesCode(rulesParam);
    const puzzleParam = hashParams.get('puzzle');
    const searchParams = new URLSearchParams(location.search);
    const roomParam = searchParams.get('room');

    if (puzzleParam && loadPuzzle(puzzleParam)) {
      return;
    }
    if (roomParam && P2P) {
      startP2P({
        isHost: false,
        role: searchParams.get('spectate') === '1' ? 'spectator' : 'player',
        roomCode: roomParam,
        transportMode: searchParams.get('local') === '1' ? 'local' : 'webrtc'
      });
      return;
    }
    startNewGame({ mode: 'solo', autoDeal: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
