/*
 * Pure deterministic Blackjack game engine (Browser + CommonJS).
 * Zero DOM dependencies, zero external libraries.
 * MIT License (c) 2026 TaiOne.
 *
 * Card ID: 0..51 where suit = (id / 13) | 0 (0=C,1=D,2=H,3=S)
 * and face = id % 13 (0=A, 1=2, ..., 9=10, 10=J, 11=Q, 12=K).
 * Multi-deck Mental Poker shoe slot IDs map cleanly via (slotCardId % 52).
 */
(function (root) {
  'use strict';

  const RANK_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'];
  const VALID_DECKS = [1, 2, 4, 6, 8];

  const DEFAULT_RULES = Object.freeze({
    decks: 6,
    dealerHitsSoft17: false, // S17 default (true = H17)
    bjPayout: '3:2',         // '3:2' default | '6:5'
    das: true,               // Double After Split
    surrender: true,         // Late Surrender (after dealer BJ peek)
    insurance: true,         // Insurance vs dealer Ace
    fiveCardCharlie: false,  // 5 cards <= 21 auto-win 1:1 (unless dealer natural BJ)
    maxSplits: 3,            // Max splits per seat (3 => up to 4 hands)
    resplitAces: false,      // Split Aces get 1 card only unless true
    penetration: 0.75,       // Reshuffle cut-card depth (75% dealt)
    minBet: 10,
    maxBet: 500,
    startChips: 1000,
    defaultBet: 50,
    playerCount: 1,          // 1..4 seats against dealer
    allFaceUp: true          // In Pass & Play, toggle false to enforce curtain-hidden seats
  });

  const RULE_PRESETS = Object.freeze({
    classic_vegas: {
      decks: 6, dealerHitsSoft17: false, bjPayout: '3:2',
      das: true, surrender: true, insurance: true, fiveCardCharlie: false,
      maxSplits: 3, resplitAces: false, penetration: 0.75
    },
    vegas_strip: {
      decks: 6, dealerHitsSoft17: true, bjPayout: '3:2',
      das: true, surrender: true, insurance: true, fiveCardCharlie: false,
      maxSplits: 3, resplitAces: false, penetration: 0.75
    },
    casual_65: {
      decks: 6, dealerHitsSoft17: true, bjPayout: '6:5',
      das: true, surrender: false, insurance: true, fiveCardCharlie: false,
      maxSplits: 3, resplitAces: false, penetration: 0.75
    },
    single_deck: {
      decks: 1, dealerHitsSoft17: false, bjPayout: '3:2',
      das: false, surrender: false, insurance: true, fiveCardCharlie: false,
      maxSplits: 3, resplitAces: false, penetration: 0.65
    },
    charlie_house: {
      decks: 4, dealerHitsSoft17: false, bjPayout: '3:2',
      das: true, surrender: true, insurance: true, fiveCardCharlie: true,
      maxSplits: 3, resplitAces: false, penetration: 0.75
    }
  });

  function normZero(v) {
    return (v === 0 || Object.is(v, -0)) ? 0 : v;
  }

  function roundChips(v) {
    const n = Math.round(Number(v) * 100) / 100;
    return normZero(n);
  }

  function stdCard(id) {
    const n = Number(id) | 0;
    return ((n % 52) + 52) % 52;
  }

  function rankOf(id) {
    return stdCard(id) % 13; // 0=A, 1=2..9=10, 10=J, 11=Q, 12=K
  }

  function suitOf(id) {
    return (stdCard(id) / 13) | 0;
  }

  function bjValue(id) {
    const r = rankOf(id);
    if (r === 0) return 11;
    if (r >= 9) return 10;
    return r + 1;
  }

  // Value bucket 0..9 for strategy / EV DP: 0=A, 1=2..8=9, 9=10-value
  function rankBucket(id) {
    const r = rankOf(id);
    return r >= 9 ? 9 : r;
  }

  function splitRankKey(id) {
    const r = rankOf(id);
    return r >= 9 ? 10 : r + 1;
  }

  function cardText(id) {
    const c = stdCard(id);
    return SUIT_SYMBOLS[suitOf(c)] + RANK_LABELS[rankOf(c)];
  }

  // Hi-Lo tag: 2-6 => +1, 7-9 => 0, 10/J/Q/K/A => -1
  function hiloTag(id) {
    const r = rankOf(id);
    if (r >= 1 && r <= 5) return 1;
    if (r >= 6 && r <= 8) return 0;
    return -1;
  }

  function mulberry32(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function cryptoRandomFloat() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      globalThis.crypto.getRandomValues(buf);
      return buf[0] / 4294967296;
    }
    return Math.random();
  }

  function normalizeRules(input) {
    const r = Object.assign({}, DEFAULT_RULES, input || {});
    r.decks = VALID_DECKS.includes(Number(r.decks)) ? Number(r.decks) : 6;
    r.dealerHitsSoft17 = Boolean(r.dealerHitsSoft17);
    r.bjPayout = r.bjPayout === '6:5' ? '6:5' : '3:2';
    r.das = Boolean(r.das);
    r.surrender = Boolean(r.surrender);
    r.insurance = Boolean(r.insurance);
    r.fiveCardCharlie = Boolean(r.fiveCardCharlie);
    r.maxSplits = Math.max(1, Math.min(3, Number(r.maxSplits) || 3));
    r.resplitAces = Boolean(r.resplitAces);
    r.penetration = Math.max(0.5, Math.min(0.85, Number(r.penetration) || 0.75));
    r.minBet = Math.max(5, Math.round((Number.isFinite(Number(r.minBet)) && Number(r.minBet) > 0) ? Number(r.minBet) : 10));
    r.maxBet = Math.max(r.minBet * 5, Math.round((Number.isFinite(Number(r.maxBet)) && Number(r.maxBet) > 0) ? Number(r.maxBet) : 500));
    r.startChips = Math.max(r.minBet * 10, Math.round((Number.isFinite(Number(r.startChips)) && Number(r.startChips) > 0) ? Number(r.startChips) : 1000));
    r.defaultBet = Math.max(r.minBet, Math.min(r.maxBet, Math.round((Number.isFinite(Number(r.defaultBet)) && Number(r.defaultBet) > 0) ? Number(r.defaultBet) : 50)));
    r.playerCount = Math.max(1, Math.min(4, Number(r.playerCount) || 1));
    r.allFaceUp = r.allFaceUp !== false;
    return r;
  }

  function encodeRulesCode(rules) {
    const r = normalizeRules(rules);
    return [
      'd=' + r.decks,
      's17=' + (r.dealerHitsSoft17 ? 0 : 1),
      'bj=' + r.bjPayout,
      'das=' + (r.das ? 1 : 0),
      'ls=' + (r.surrender ? 1 : 0),
      'ins=' + (r.insurance ? 1 : 0),
      'cc=' + (r.fiveCardCharlie ? 1 : 0),
      'ms=' + r.maxSplits,
      'rsa=' + (r.resplitAces ? 1 : 0),
      'p=' + r.penetration,
      'n=' + r.playerCount,
      'af=' + (r.allFaceUp ? 1 : 0)
    ].join(',');
  }

  function decodeRulesCode(code) {
    const out = {};
    if (typeof code !== 'string') return normalizeRules(out);
    for (const part of code.split(',')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k === 'd') out.decks = Number(v);
      else if (k === 's17') out.dealerHitsSoft17 = v === '0';
      else if (k === 'bj') out.bjPayout = v === '6:5' ? '6:5' : '3:2';
      else if (k === 'das') out.das = v === '1';
      else if (k === 'ls') out.surrender = v === '1';
      else if (k === 'ins') out.insurance = v === '1';
      else if (k === 'cc') out.fiveCardCharlie = v === '1';
      else if (k === 'ms') out.maxSplits = Number(v);
      else if (k === 'rsa') out.resplitAces = v === '1';
      else if (k === 'p') out.penetration = Number(v);
      else if (k === 'n') out.playerCount = Number(v);
      else if (k === 'af') out.allFaceUp = v !== '0';
    }
    return normalizeRules(out);
  }

  function rulesSummaryTag(rules) {
    const r = normalizeRules(rules);
    const parts = [
      r.decks + 'D',
      r.dealerHitsSoft17 ? 'H17' : 'S17',
      r.bjPayout,
      r.das ? 'DAS' : 'NDAS'
    ];
    if (r.surrender) parts.push('LS');
    if (r.fiveCardCharlie) parts.push('5CC');
    return parts.join(' · ');
  }

  function buildShoe(decks, rngFn) {
    const n = VALID_DECKS.includes(decks) ? decks : 6;
    const shoe = new Array(52 * n);
    let idx = 0;
    for (let d = 0; d < n; d++) {
      for (let c = 0; c < 52; c++) shoe[idx++] = c;
    }
    const rand = rngFn || cryptoRandomFloat;
    for (let i = shoe.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = shoe[i];
      shoe[i] = shoe[j];
      shoe[j] = tmp;
    }
    return shoe;
  }

  function evalHand(cards, opts) {
    const o = opts || {};
    const list = Array.isArray(cards) ? cards.filter(c => c !== null && c !== undefined && c >= 0) : [];
    let hard = 0;
    let aces = 0;
    for (let i = 0; i < list.length; i++) {
      const r = rankOf(list[i]);
      if (r === 0) { hard += 1; aces++; }
      else if (r >= 9) hard += 10;
      else hard += r + 1;
    }
    let soft = hard;
    if (aces > 0 && hard + 10 <= 21) soft = hard + 10;
    const total = soft <= 21 ? soft : hard;
    const isSoft = soft !== hard;
    const isBust = total > 21;
    const isBlackjack = !o.isSplit && list.length === 2 && total === 21;
    const isFiveCardCharlie = Boolean(o.fiveCardCharlie) && !isBlackjack && !isBust && list.length >= 5;
    return { total, hard, soft, isSoft, isBust, isBlackjack, isFiveCardCharlie, count: list.length };
  }

  function canSplitPair(cards) {
    return Array.isArray(cards) && cards.length === 2 &&
      cards[0] !== null && cards[1] !== null &&
      splitRankKey(cards[0]) === splitRankKey(cards[1]);
  }

  function computeShoeStats(seenCards, decks) {
    const totalDecks = VALID_DECKS.includes(decks) ? decks : 6;
    const totalCards = totalDecks * 52;
    const seenByRank = new Array(13).fill(0);
    const remByRank = new Array(13).fill(totalDecks * 4);
    let runningCount = 0;
    const list = Array.isArray(seenCards) ? seenCards : [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c === null || c === undefined || c < 0) continue;
      const r = rankOf(c);
      seenByRank[r]++;
      if (remByRank[r] > 0) remByRank[r]--;
      runningCount += hiloTag(c);
    }
    const seenCount = list.filter(c => c !== null && c !== undefined && c >= 0).length;
    const remainingCards = Math.max(0, totalCards - seenCount);
    const remainingDecks = Math.max(0.25, remainingCards / 52);
    const trueCountExact = remainingCards === 0 ? 0 : normZero(runningCount / remainingDecks);
    const trueCount = normZero(Math.round(trueCountExact * 10) / 10);
    const trueCountFloor = normZero(Math.floor(trueCountExact));
    return {
      totalDecks,
      totalCards,
      seenCount,
      remainingCards,
      remainingDecks: Math.round(remainingDecks * 100) / 100,
      seenByRank,
      remByRank,
      runningCount: normZero(runningCount),
      trueCount,
      trueCountFloor
    };
  }

  function createHand(bet, cards, opts) {
    const o = opts || {};
    return {
      cards: Array.isArray(cards) ? cards.slice() : [],
      bet: roundChips(bet),
      isSplit: Boolean(o.isSplit),
      fromSplitAce: Boolean(o.fromSplitAce),
      doubled: false,
      surrendered: false,
      done: false,
      outcome: null, // 'bj' | 'charlie' | 'win' | 'push' | 'lose' | 'bust' | 'surrender' | 'dealer_bj'
      net: 0
    };
  }

  function createSeat(index, cfg, rules) {
    const c = cfg || {};
    return {
      index,
      name: c.name || ('Seat ' + (index + 1)),
      isHuman: c.isHuman !== undefined ? Boolean(c.isHuman) : (index === 0),
      aiLevel: Math.max(1, Math.min(6, Number(c.aiLevel) || 5)),
      chips: roundChips(c.chips !== undefined ? c.chips : rules.startChips),
      roundStartChips: roundChips(c.chips !== undefined ? c.chips : rules.startChips),
      pendingBet: roundChips(c.pendingBet !== undefined ? c.pendingBet : rules.defaultBet),
      insuranceBet: 0,
      insuranceDecided: false,
      insuranceNet: 0,
      hands: [],
      roundNet: 0,
      stats: {
        hands: 0,
        wins: 0,
        losses: 0,
        pushes: 0,
        bjs: 0,
        netTotal: 0
      }
    };
  }

  function createGame(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const seed = o.seed !== undefined ? (o.seed >>> 0) : null;
    const rng = seed !== null ? mulberry32(seed) : cryptoRandomFloat;
    const shoe = Array.isArray(o.shoe) ? o.shoe.map(stdCard) : buildShoe(rules.decks, rng);
    const seatConfigs = Array.isArray(o.seats) ? o.seats : [];
    const players = [];
    for (let i = 0; i < rules.playerCount; i++) {
      players.push(createSeat(i, seatConfigs[i] || { isHuman: i === 0, aiLevel: 5 }, rules));
    }
    return {
      rules,
      seed,
      shoe,
      shoeIndex: 0,
      shoeCount: 1,
      reshuffledThisRound: false,
      seenCards: [],
      tcHistory: [0],
      roundNo: 0,
      phase: 'betting', // 'betting' | 'insurance' | 'playing' | 'dealer' | 'resolved'
      players,
      dealer: { cards: [], holeHidden: true, result: null },
      activeSeat: 0,
      activeHand: 0,
      roundDealtLog: [],
      roundActions: [],
      roundBets: players.map(p => p.pendingBet),
      seenPrefix: [],
      log: [],
      puzzleId: o.puzzleId || null,
      cryptoVerified: null,
      seq: 0,
      controllerEpoch: 0,
      lastReqIds: [],
      history: [],
      future: []
    };
  }

  function recordReqId(state, reqId) {
    if (!Array.isArray(state.lastReqIds)) state.lastReqIds = [];
    state.lastReqIds.push(reqId);
    if (state.lastReqIds.length > 64) state.lastReqIds.shift();
  }

  function capLog(state) {
    if (Array.isArray(state.log) && state.log.length > 240) {
      state.log.splice(0, state.log.length - 200);
    }
  }

  function cloneSnapshot(state) {
    return {
      rules: Object.assign({}, state.rules),
      seed: state.seed,
      shoe: state.shoe.slice(),
      shoeIndex: state.shoeIndex,
      shoeCount: state.shoeCount,
      reshuffledThisRound: state.reshuffledThisRound,
      seenCards: state.seenCards.slice(),
      tcHistory: state.tcHistory.slice(),
      roundNo: state.roundNo,
      phase: state.phase,
      players: state.players.map(p => ({
        index: p.index,
        name: p.name,
        isHuman: p.isHuman,
        aiLevel: p.aiLevel,
        chips: p.chips,
        roundStartChips: p.roundStartChips,
        pendingBet: p.pendingBet,
        insuranceBet: p.insuranceBet,
        insuranceDecided: p.insuranceDecided,
        insuranceNet: p.insuranceNet,
        hands: p.hands.map(h => Object.assign({}, h, { cards: h.cards.slice() })),
        roundNet: p.roundNet,
        stats: Object.assign({}, p.stats)
      })),
      dealer: {
        cards: state.dealer.cards.slice(),
        holeHidden: state.dealer.holeHidden,
        result: state.dealer.result ? Object.assign({}, state.dealer.result) : null
      },
      activeSeat: state.activeSeat,
      activeHand: state.activeHand,
      roundDealtLog: state.roundDealtLog.slice(),
      roundActions: state.roundActions.map(a => Object.assign({}, a)),
      roundBets: state.roundBets.slice(),
      seenPrefix: state.seenPrefix.slice(),
      log: state.log.map(l => Object.assign({}, l)),
      puzzleId: state.puzzleId,
      cryptoVerified: state.cryptoVerified
    };
  }

  function restoreSnapshot(state, snap) {
    state.rules = Object.assign({}, snap.rules);
    state.seed = snap.seed;
    state.shoe = snap.shoe.slice();
    state.shoeIndex = snap.shoeIndex;
    state.shoeCount = snap.shoeCount;
    state.reshuffledThisRound = snap.reshuffledThisRound;
    state.seenCards = snap.seenCards.slice();
    state.tcHistory = snap.tcHistory.slice();
    state.roundNo = snap.roundNo;
    state.phase = snap.phase;
    state.players = snap.players.map(p => ({
      index: p.index,
      name: p.name,
      isHuman: p.isHuman,
      aiLevel: p.aiLevel,
      chips: p.chips,
      roundStartChips: p.roundStartChips,
      pendingBet: p.pendingBet,
      insuranceBet: p.insuranceBet,
      insuranceDecided: p.insuranceDecided,
      insuranceNet: p.insuranceNet,
      hands: p.hands.map(h => Object.assign({}, h, { cards: h.cards.slice() })),
      roundNet: p.roundNet,
      stats: Object.assign({}, p.stats)
    }));
    state.dealer = {
      cards: snap.dealer.cards.slice(),
      holeHidden: snap.dealer.holeHidden,
      result: snap.dealer.result ? Object.assign({}, snap.dealer.result) : null
    };
    state.activeSeat = snap.activeSeat;
    state.activeHand = snap.activeHand;
    state.roundDealtLog = snap.roundDealtLog.slice();
    state.roundActions = snap.roundActions.map(a => Object.assign({}, a));
    state.roundBets = snap.roundBets.slice();
    state.seenPrefix = snap.seenPrefix.slice();
    state.log = snap.log.map(l => Object.assign({}, l));
    state.puzzleId = snap.puzzleId;
    state.cryptoVerified = snap.cryptoVerified;
  }

  function pushUndo(state, skip) {
    if (skip) return;
    state.history.push(cloneSnapshot(state));
    if (state.history.length > 120) state.history.shift();
    state.future = [];
  }

  function canUndo(state) { return state.history.length > 0; }
  function canRedo(state) { return state.future.length > 0; }

  function undo(state) {
    if (!state.history.length) return false;
    state.future.push(cloneSnapshot(state));
    const snap = state.history.pop();
    restoreSnapshot(state, snap);
    state.seq = (state.seq || 0) + 1;
    state.controllerEpoch = (state.controllerEpoch || 0) + 1;
    return true;
  }

  function redo(state) {
    if (!state.future.length) return false;
    state.history.push(cloneSnapshot(state));
    const snap = state.future.pop();
    restoreSnapshot(state, snap);
    state.seq = (state.seq || 0) + 1;
    state.controllerEpoch = (state.controllerEpoch || 0) + 1;
    return true;
  }

  function drawCard(state, revealNow) {
    if (state.shoeIndex >= state.shoe.length) {
      // Emergency reshuffle if shoe ever exhausts mid-hand
      const rng = cryptoRandomFloat;
      const extra = buildShoe(state.rules.decks, rng);
      state.shoe = extra;
      state.shoeIndex = 0;
      state.shoeCount++;
      state.reshuffledThisRound = true;
      const visibleNow = [];
      for (const p of state.players) {
        for (const h of p.hands) {
          for (const c of h.cards) visibleNow.push(stdCard(c));
        }
      }
      if (state.dealer.holeHidden) {
        if (state.dealer.cards.length > 0) visibleNow.push(stdCard(state.dealer.cards[0]));
      } else {
        for (const c of state.dealer.cards) visibleNow.push(stdCard(c));
      }
      state.seenCards = visibleNow;
      state.tcHistory = [0];
      state.log.push({ kind: 'shuffle', shoeCount: state.shoeCount });
    }
    const card = stdCard(state.shoe[state.shoeIndex++]);
    state.roundDealtLog.push(card);
    if (revealNow) state.seenCards.push(card);
    return card;
  }

  function recordTcPoint(state) {
    const st = computeShoeStats(state.seenCards, state.rules.decks);
    state.tcHistory.push(st.trueCount);
    if (state.tcHistory.length > 48) state.tcHistory.shift();
  }

  function maybeReshuffleBeforeRound(state, rngFn) {
    const total = state.rules.decks * 52;
    const cutPoint = Math.floor(total * state.rules.penetration);
    state.reshuffledThisRound = false;
    if (state.shoeIndex >= cutPoint || state.shoe.length !== total) {
      state.shoe = buildShoe(state.rules.decks, rngFn || cryptoRandomFloat);
      state.shoeIndex = 0;
      state.seenCards = [];
      state.tcHistory = [0];
      state.shoeCount++;
      state.reshuffledThisRound = true;
      state.log.push({ kind: 'shuffle', shoeCount: state.shoeCount });
    }
  }

  function freeRebuy(state, seatIdx, amount) {
    const seat = state.players[seatIdx];
    if (!seat) return false;
    const raw = Number(amount);
    const target = roundChips(Number.isFinite(raw) && raw >= state.rules.minBet ? raw : state.rules.startChips);
    if (seat.chips >= state.rules.minBet) return false;
    seat.chips = target;
    seat.pendingBet = Math.min(state.rules.defaultBet, target);
    state.log.push({ kind: 'rebuy', seat: seatIdx, amount: target });
    capLog(state);
    state.seq = (state.seq || 0) + 1;
    return true;
  }

  function setBet(state, seatIdx, amount) {
    if (state.phase !== 'betting' && state.phase !== 'resolved') return false;
    const seat = state.players[seatIdx];
    if (!seat) return false;
    const raw = Number(amount);
    if (!Number.isFinite(raw)) return false;
    const clamped = Math.max(state.rules.minBet, Math.min(state.rules.maxBet, Math.min(seat.chips, Math.round(raw))));
    if (seat.chips < state.rules.minBet) return false;
    seat.pendingBet = roundChips(clamped);
    state.seq = (state.seq || 0) + 1;
    return true;
  }

  function abortRound(state, opts) {
    const o = opts || {};
    if (state.phase !== 'playing' && state.phase !== 'insurance') return false;
    if (!o.skipUndo) pushUndo(state, false);
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      if (typeof p.roundStartChips === 'number') {
        p.chips = roundChips(p.roundStartChips);
      } else {
        const refund = p.hands.reduce((acc, h) => acc + (h.surrendered ? roundChips(h.bet / 2) : (h.bet || 0)), 0) + (p.insuranceBet || 0);
        p.chips = roundChips(p.chips + refund);
      }
      p.hands = [];
      p.insuranceBet = 0;
      p.insuranceDecided = false;
      p.insuranceNet = 0;
      p.roundNet = 0;
    }
    state.phase = 'betting';
    state.dealer = { cards: [], holeHidden: true, result: null };
    state.activeSeat = 0;
    state.activeHand = 0;
    state.seq = (state.seq || 0) + 1;
    return true;
  }

  function dealRound(state, opts) {
    const o = opts || {};
    const reqKey = (o.reqId !== undefined && o.reqId !== null && o.reqId !== '') ? String(o.reqId) : null;
    if (reqKey && Array.isArray(state.lastReqIds) && state.lastReqIds.includes(reqKey)) {
      return { ok: true, deduped: true, phase: state.phase };
    }
    if (typeof o.seq === 'number' && Number.isFinite(o.seq) && o.seq < (state.seq || 0)) {
      return { ok: true, stale: true, phase: state.phase };
    }
    if (typeof o.controllerEpoch === 'number' && Number.isFinite(o.controllerEpoch) && o.controllerEpoch < (state.controllerEpoch || 0)) {
      return { ok: true, stale: true, phase: state.phase };
    }
    if (state.phase !== 'betting' && state.phase !== 'resolved') return { ok: false, error: 'invalid_phase' };
    // Pre-validate all seats before mutating history, roundNo, or chips
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      if (p.chips < state.rules.minBet && p.isHuman && !o.autoRebuy) {
        return { ok: false, error: 'insufficient_chips', seat: i };
      }
    }
    if (!o.skipUndo && state.roundNo > 0) pushUndo(state, false);
    if (!o.keepShoe) maybeReshuffleBeforeRound(state, o.rng);

    state.roundNo++;
    state.roundDealtLog = [];
    state.roundActions = [];
    state.seenPrefix = state.seenCards.slice();
    state.dealer = { cards: [], holeHidden: true, result: null };
    state.cryptoVerified = o.cryptoVerified !== undefined ? o.cryptoVerified : null;
    state.puzzleId = o.puzzleId || null;

    // Auto-rebuy busted seats only if explicitly requested or AI seat
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      if (p.chips < state.rules.minBet) {
        p.chips = state.rules.startChips;
        state.log.push({ kind: 'rebuy', seat: i, amount: state.rules.startChips });
      }
      const rawChosen = o.bets && o.bets[i] !== undefined ? Number(o.bets[i]) : Number(p.pendingBet);
      const chosen = Number.isFinite(rawChosen) ? rawChosen : (Number.isFinite(Number(p.pendingBet)) ? Number(p.pendingBet) : state.rules.defaultBet);
      const bet = roundChips(Math.max(state.rules.minBet, Math.min(state.rules.maxBet, Math.min(p.chips, Math.round(chosen)))));
      p.roundStartChips = roundChips(p.chips);
      p.pendingBet = bet;
      p.chips = roundChips(p.chips - bet);
      p.insuranceBet = 0;
      p.insuranceDecided = false;
      p.insuranceNet = 0;
      p.roundNet = 0;
      p.hands = [createHand(bet, [])];
    }
    state.roundBets = state.players.map(p => p.pendingBet);
    state.log.push({ kind: 'round_start', roundNo: state.roundNo, bets: state.roundBets.slice() });
    capLog(state);
    state.seq = (state.seq || 0) + 1;
    if (reqKey) recordReqId(state, reqKey);

    // Deal round 1: players then dealer upcard
    for (let i = 0; i < state.players.length; i++) {
      state.players[i].hands[0].cards.push(drawCard(state, true));
    }
    state.dealer.cards.push(drawCard(state, true));
    // Deal round 2: players then dealer hole card (hidden!)
    for (let i = 0; i < state.players.length; i++) {
      state.players[i].hands[0].cards.push(drawCard(state, true));
    }
    state.dealer.cards.push(drawCard(state, false));

    recordTcPoint(state);

    // Check insurance offer vs Dealer Ace
    if (state.rules.insurance && rankOf(state.dealer.cards[0]) === 0) {
      state.phase = 'insurance';
      state.activeSeat = 0;
      state.activeHand = 0;
      // If no seat has enough chips for insurance, auto-decline
      let anyEligible = false;
      for (const p of state.players) {
        const insCost = roundChips(p.hands[0].bet / 2);
        if (p.chips >= insCost) anyEligible = true;
        else p.insuranceDecided = true;
      }
      if (!anyEligible) {
        return finishInsuranceOrPeek(state);
      }
      while (state.activeSeat < state.players.length && state.players[state.activeSeat].insuranceDecided) {
        state.activeSeat++;
      }
      return { ok: true, phase: state.phase };
    }

    return finishInsuranceOrPeek(state);
  }

  function revealDealerHole(state) {
    if (!state.dealer.holeHidden) return;
    state.dealer.holeHidden = false;
    if (state.dealer.cards.length >= 2) {
      state.seenCards.push(stdCard(state.dealer.cards[1]));
    }
  }

  function finishInsuranceOrPeek(state) {
    const upVal = bjValue(state.dealer.cards[0]);
    const dealerEval = evalHand(state.dealer.cards, { fiveCardCharlie: false });
    if (upVal >= 10 && dealerEval.isBlackjack) {
      revealDealerHole(state);
      state.log.push({ kind: 'dealer_bj', cards: state.dealer.cards.slice() });
      settleRound(state);
      return { ok: true, phase: state.phase };
    }
    // Dealer does NOT have natural BJ — mark any player natural BJ as done
    for (let s = 0; s < state.players.length; s++) {
      const h = state.players[s].hands[0];
      if (evalHand(h.cards, { isSplit: false }).isBlackjack) {
        h.done = true;
      }
    }
    state.phase = 'playing';
    state.activeSeat = 0;
    state.activeHand = 0;
    advanceToNextPlayableHand(state);
    return { ok: true, phase: state.phase };
  }

  function advanceToNextPlayableHand(state) {
    while (state.activeSeat < state.players.length) {
      const seat = state.players[state.activeSeat];
      while (state.activeHand < seat.hands.length) {
        const h = seat.hands[state.activeHand];
        const ev = evalHand(h.cards, { isSplit: h.isSplit, fiveCardCharlie: state.rules.fiveCardCharlie });
        if (!h.done && !h.fromSplitAce && !ev.isBust && !ev.isBlackjack && !ev.isFiveCardCharlie && ev.total < 21) {
          return true;
        }
        h.done = true;
        state.activeHand++;
      }
      state.activeSeat++;
      state.activeHand = 0;
    }
    // All player hands finished -> Dealer plays
    runDealerTurn(state);
    return false;
  }

  function runDealerTurn(state) {
    state.phase = 'dealer';
    revealDealerHole(state);
    const hasLiveHand = state.players.some(p => p.hands.some(h => {
      if (h.surrendered) return false;
      const ev = evalHand(h.cards, { isSplit: h.isSplit, fiveCardCharlie: state.rules.fiveCardCharlie });
      return !ev.isBust && !ev.isBlackjack;
    }));
    if (hasLiveHand) {
      while (true) {
        const dEv = evalHand(state.dealer.cards, { isSplit: false, fiveCardCharlie: false });
        const mustHit = dEv.total < 17 || (state.rules.dealerHitsSoft17 && dEv.total === 17 && dEv.isSoft);
        if (!mustHit) break;
        const c = drawCard(state, true);
        state.dealer.cards.push(c);
        state.log.push({ kind: 'dealer_hit', card: c, total: evalHand(state.dealer.cards).total });
      }
    }
    settleRound(state);
  }

  function settleRound(state) {
    const dEval = evalHand(state.dealer.cards, { isSplit: false, fiveCardCharlie: false });
    state.dealer.result = dEval;
    const bjMult = state.rules.bjPayout === '6:5' ? 1.2 : 1.5;

    for (let s = 0; s < state.players.length; s++) {
      const seat = state.players[s];
      let insNet = 0;
      if (seat.insuranceBet > 0) {
        if (dEval.isBlackjack) {
          seat.chips = roundChips(seat.chips + seat.insuranceBet * 3);
          insNet = roundChips(seat.insuranceBet * 2);
        } else {
          insNet = roundChips(-seat.insuranceBet);
        }
      }
      seat.insuranceNet = normZero(insNet);

      let totalHandNet = 0;
      for (let hi = 0; hi < seat.hands.length; hi++) {
        const h = seat.hands[hi];
        h.done = true;
        const ev = evalHand(h.cards, { isSplit: h.isSplit, fiveCardCharlie: state.rules.fiveCardCharlie });
        let returnAmt = 0;
        let net = 0;
        let outcome = 'lose';

        if (h.surrendered) {
          // Half bet already refunded at surrender time
          outcome = 'surrender';
          returnAmt = 0;
          net = roundChips(roundChips(h.bet / 2) - h.bet);
        } else if (ev.isBust) {
          outcome = 'bust';
          returnAmt = 0;
          net = roundChips(-h.bet);
        } else if (dEval.isBlackjack) {
          if (ev.isBlackjack) {
            outcome = 'push';
            returnAmt = h.bet;
            net = 0;
          } else {
            outcome = 'dealer_bj';
            returnAmt = 0;
            net = roundChips(-h.bet);
          }
        } else if (ev.isBlackjack) {
          outcome = 'bj';
          net = roundChips(h.bet * bjMult);
          returnAmt = roundChips(h.bet + net);
        } else if (ev.isFiveCardCharlie) {
          outcome = 'charlie';
          net = h.bet;
          returnAmt = roundChips(h.bet * 2);
        } else if (dEval.isBust || ev.total > dEval.total) {
          outcome = 'win';
          net = h.bet;
          returnAmt = roundChips(h.bet * 2);
        } else if (ev.total === dEval.total) {
          outcome = 'push';
          net = 0;
          returnAmt = h.bet;
        } else {
          outcome = 'lose';
          net = roundChips(-h.bet);
          returnAmt = 0;
        }

        if (returnAmt > 0) seat.chips = roundChips(seat.chips + returnAmt);
        h.outcome = outcome;
        h.net = normZero(net);
        totalHandNet = roundChips(totalHandNet + net);

        seat.stats.hands++;
        if (net > 0) seat.stats.wins++;
        else if (net < 0) seat.stats.losses++;
        else seat.stats.pushes++;
        if (outcome === 'bj') seat.stats.bjs++;
      }

      seat.roundNet = normZero(roundChips(totalHandNet + insNet));
      seat.stats.netTotal = normZero(roundChips(seat.stats.netTotal + seat.roundNet));
    }

    state.phase = 'resolved';
    recordTcPoint(state);
    state.log.push({
      kind: 'settle',
      dealerTotal: dEval.total,
      dealerBj: dEval.isBlackjack,
      dealerBust: dEval.isBust,
      nets: state.players.map(p => p.roundNet)
    });
    capLog(state);
  }

  function getLegalActions(state) {
    if (state.phase === 'betting') {
      const seat = state.players[state.activeSeat] || state.players[0];
      return seat && seat.chips >= state.rules.minBet ? ['bet', 'deal'] : ['rebuy'];
    }
    if (state.phase === 'insurance') {
      const seat = state.players[state.activeSeat];
      if (!seat || seat.insuranceDecided) return [];
      const insCost = roundChips(seat.hands[0].bet / 2);
      return seat.chips >= insCost ? ['insurance', 'no_insurance'] : ['no_insurance'];
    }
    if (state.phase === 'playing') {
      const seat = state.players[state.activeSeat];
      if (!seat) return [];
      const h = seat.hands[state.activeHand];
      if (!h || h.done || h.fromSplitAce) return [];
      const ev = evalHand(h.cards, { isSplit: h.isSplit, fiveCardCharlie: state.rules.fiveCardCharlie });
      if (ev.isBust || ev.isBlackjack || ev.isFiveCardCharlie || ev.total >= 21) return [];
      const acts = ['hit', 'stand'];
      if (h.cards.length === 2 && seat.chips >= h.bet && (!h.isSplit || state.rules.das)) {
        acts.push('double');
      }
      if (canSplitPair(h.cards) && seat.hands.length - 1 < state.rules.maxSplits && seat.chips >= h.bet) {
        if (!h.fromSplitAce || (state.rules.resplitAces && rankOf(h.cards[0]) === 0)) {
          acts.push('split');
        }
      }
      if (state.rules.surrender && h.cards.length === 2 && !h.isSplit && !h.surrendered) {
        acts.push('surrender');
      }
      return acts;
    }
    return [];
  }

  function applyAction(state, action, opts) {
    const o = opts || {};
    const reqKey = (o.reqId !== undefined && o.reqId !== null && o.reqId !== '') ? String(o.reqId) : null;
    // Idempotency / stale-seq / epoch checks run BEFORE legal/terminal checks (#15)
    if (reqKey && Array.isArray(state.lastReqIds) && state.lastReqIds.includes(reqKey)) {
      return { ok: true, deduped: true, phase: state.phase };
    }
    if (typeof o.seq === 'number' && Number.isFinite(o.seq) && o.seq < (state.seq || 0)) {
      return { ok: true, stale: true, phase: state.phase };
    }
    if (typeof o.controllerEpoch === 'number' && Number.isFinite(o.controllerEpoch) && o.controllerEpoch < (state.controllerEpoch || 0)) {
      return { ok: true, stale: true, phase: state.phase };
    }
    const legal = getLegalActions(state);
    if (!legal.includes(action)) return { ok: false, error: 'illegal_action', action, legal };

    if (!o.skipUndo) pushUndo(state, false);
    state.seq = (state.seq || 0) + 1;
    if (reqKey) recordReqId(state, reqKey);

    if (state.phase === 'insurance') {
      const s = state.activeSeat;
      const seat = state.players[s];
      seat.insuranceDecided = true;
      if (action === 'insurance') {
        const insCost = roundChips(seat.hands[0].bet / 2);
        seat.chips = roundChips(seat.chips - insCost);
        seat.insuranceBet = insCost;
        state.log.push({ kind: 'action', seat: s, hand: 0, action: 'insurance', amount: insCost });
        state.roundActions.push({ seat: s, hand: 0, action: 'I' });
      } else {
        state.log.push({ kind: 'action', seat: s, hand: 0, action: 'no_insurance' });
        state.roundActions.push({ seat: s, hand: 0, action: 'N' });
      }
      while (state.activeSeat < state.players.length && state.players[state.activeSeat].insuranceDecided) {
        state.activeSeat++;
      }
      if (state.activeSeat >= state.players.length) {
        return finishInsuranceOrPeek(state);
      }
      return { ok: true, phase: state.phase };
    }

    if (state.phase === 'playing') {
      const s = state.activeSeat;
      const hi = state.activeHand;
      const seat = state.players[s];
      const h = seat.hands[hi];

      if (action === 'stand') {
        h.done = true;
        state.roundActions.push({ seat: s, hand: hi, action: 'S' });
        state.log.push({ kind: 'action', seat: s, hand: hi, action: 'stand', total: evalHand(h.cards).total });
      } else if (action === 'hit') {
        const c = drawCard(state, true);
        h.cards.push(c);
        const ev = evalHand(h.cards, { isSplit: h.isSplit, fiveCardCharlie: state.rules.fiveCardCharlie });
        state.roundActions.push({ seat: s, hand: hi, action: 'H' });
        state.log.push({ kind: 'action', seat: s, hand: hi, action: 'hit', card: c, total: ev.total });
        if (ev.isBust || ev.total === 21 || ev.isFiveCardCharlie) h.done = true;
      } else if (action === 'double') {
        seat.chips = roundChips(seat.chips - h.bet);
        h.bet = roundChips(h.bet * 2);
        h.doubled = true;
        const c = drawCard(state, true);
        h.cards.push(c);
        h.done = true;
        const ev = evalHand(h.cards, { isSplit: h.isSplit, fiveCardCharlie: state.rules.fiveCardCharlie });
        state.roundActions.push({ seat: s, hand: hi, action: 'D' });
        state.log.push({ kind: 'action', seat: s, hand: hi, action: 'double', card: c, total: ev.total, bet: h.bet });
      } else if (action === 'split') {
        const isAce = rankOf(h.cards[0]) === 0;
        const secondCard = h.cards.pop();
        seat.chips = roundChips(seat.chips - h.bet);
        const newHand = createHand(h.bet, [secondCard], {
          isSplit: true,
          fromSplitAce: isAce && !state.rules.resplitAces
        });
        h.isSplit = true;
        h.fromSplitAce = isAce && !state.rules.resplitAces;
        const c1 = drawCard(state, true);
        const c2 = drawCard(state, true);
        h.cards.push(c1);
        newHand.cards.push(c2);
        if (h.fromSplitAce) {
          h.done = true;
          newHand.done = true;
        }
        seat.hands.splice(hi + 1, 0, newHand);
        state.roundActions.push({ seat: s, hand: hi, action: 'P' });
        state.log.push({ kind: 'action', seat: s, hand: hi, action: 'split', cards: [c1, c2] });
      } else if (action === 'surrender') {
        h.surrendered = true;
        h.done = true;
        seat.chips = roundChips(seat.chips + roundChips(h.bet / 2));
        state.roundActions.push({ seat: s, hand: hi, action: 'R' });
        state.log.push({ kind: 'action', seat: s, hand: hi, action: 'surrender' });
      }

      advanceToNextPlayableHand(state);
      return { ok: true, phase: state.phase };
    }

    return { ok: false, error: 'unsupported_phase' };
  }

  // Strictly filtered zero-peek view for AI, Eval, Spectators, and Pass-and-Play privacy
  function getVisibleState(state, viewerSeat) {
    const dealerVisible = state.dealer.holeHidden
      ? (state.dealer.cards.length ? [state.dealer.cards[0]] : [])
      : state.dealer.cards.slice();
    const hideOtherPlayers = state.rules.allFaceUp === false &&
      state.phase !== 'resolved' && state.phase !== 'dealer' &&
      viewerSeat !== null && viewerSeat !== undefined;
    let visibleSeen = state.seenCards.slice();
    if (hideOtherPlayers) {
      const hiddenPool = [];
      state.players.forEach((p, idx) => {
        if (idx === viewerSeat) return;
        for (const h of p.hands) {
          for (const c of h.cards) {
            if (c !== null && c !== undefined && c >= 0) hiddenPool.push(stdCard(c));
          }
        }
      });
      if (hiddenPool.length) {
        const filtered = [];
        for (let i = visibleSeen.length - 1; i >= 0; i--) {
          const c = stdCard(visibleSeen[i]);
          const hi = hiddenPool.indexOf(c);
          if (hi !== -1) hiddenPool.splice(hi, 1);
          else filtered.push(visibleSeen[i]);
        }
        visibleSeen = filtered.reverse();
      }
    }
    const shoeStats = computeShoeStats(visibleSeen, state.rules.decks);

    return {
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      roundNo: state.roundNo,
      shoeCount: state.shoeCount,
      reshuffledThisRound: state.reshuffledThisRound,
      shoeStats,
      seenCards: visibleSeen,
      tcHistory: state.tcHistory.slice(),
      dealer: {
        visibleCards: dealerVisible,
        holeHidden: state.dealer.holeHidden,
        cardCount: state.dealer.cards.length,
        upEval: evalHand(dealerVisible),
        result: state.dealer.holeHidden ? null : (state.dealer.result ? Object.assign({}, state.dealer.result) : null)
      },
      activeSeat: state.activeSeat,
      activeHand: state.activeHand,
      legalActions: getLegalActions(state),
      players: state.players.map((p, idx) => ({
        index: p.index,
        name: p.name,
        isHuman: p.isHuman,
        aiLevel: p.aiLevel,
        chips: p.chips,
        pendingBet: p.pendingBet,
        insuranceBet: p.insuranceBet,
        insuranceDecided: p.insuranceDecided,
        insuranceNet: p.insuranceNet,
        roundNet: p.roundNet,
        stats: Object.assign({}, p.stats),
        hands: p.hands.map(h => {
          const masked = hideOtherPlayers && idx !== viewerSeat;
          return {
            cards: masked ? h.cards.map(() => null) : h.cards.slice(),
            cardCount: h.cards.length,
            bet: h.bet,
            isSplit: h.isSplit,
            fromSplitAce: h.fromSplitAce,
            doubled: h.doubled,
            surrendered: h.surrendered,
            done: h.done,
            outcome: h.outcome,
            net: h.net,
            eval: masked ? null : evalHand(h.cards, { isSplit: h.isSplit, fiveCardCharlie: state.rules.fiveCardCharlie })
          };
        })
      })),
      puzzleId: state.puzzleId,
      cryptoVerified: state.cryptoVerified
    };
  }

  // Export/Import BLACKJACK-RECORD v1
  function exportRecord(state) {
    const lines = [
      'BLACKJACK-RECORD v1',
      'RULES: ' + encodeRulesCode(state.rules),
      'ROUND: ' + state.roundNo,
      'BETS: ' + state.roundBets.join(','),
      'SEEN_PREFIX: ' + state.seenPrefix.join(','),
      'DEALT: ' + state.roundDealtLog.join(','),
      'ACTIONS: ' + state.roundActions.map(a => 'S' + a.seat + 'H' + a.hand + ':' + a.action).join(',')
    ];
    if (state.puzzleId) lines.push('PUZZLE: ' + state.puzzleId);
    return lines.join('\n');
  }

  const ACT_CODE_MAP = {
    I: 'insurance', N: 'no_insurance', H: 'hit', S: 'stand', D: 'double', P: 'split', R: 'surrender'
  };

  function importRecord(text) {
    if (typeof text !== 'string') return { ok: false, error: 'empty' };
    const lines = text.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lines.length || !lines[0].startsWith('BLACKJACK-RECORD v1')) {
      return { ok: false, error: 'bad_header' };
    }
    let rules = normalizeRules(DEFAULT_RULES);
    let bets = null;
    let seenPrefix = [];
    let dealt = [];
    let actions = [];
    let puzzleId = null;

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('RULES:')) rules = decodeRulesCode(line.slice(6).trim());
      else if (line.startsWith('BETS:')) {
        const raw = line.slice(5).trim();
        if (raw) bets = raw.split(',').map(Number).filter(n => Number.isFinite(n) && n > 0);
      } else if (line.startsWith('SEEN_PREFIX:')) {
        const raw = line.slice(12).trim();
        if (raw) seenPrefix = raw.split(',').map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 51);
      } else if (line.startsWith('DEALT:')) {
        const raw = line.slice(6).trim();
        if (raw) dealt = raw.split(',').map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 51);
      } else if (line.startsWith('ACTIONS:')) {
        const raw = line.slice(8).trim();
        if (raw) {
          actions = raw.split(',').map(tok => {
            const m = tok.match(/^S(\d+)H(\d+):([INHSDPR])$/);
            if (!m) return null;
            return { seat: Number(m[1]), hand: Number(m[2]), action: ACT_CODE_MAP[m[3]] };
          }).filter(Boolean);
        }
      } else if (line.startsWith('PUZZLE:')) {
        puzzleId = line.slice(7).trim() || null;
      }
    }

    if (dealt.length < (rules.playerCount + 1) * 2) return { ok: false, error: 'bad_dealt' };

    // Build a full shoe starting with `dealt` followed by valid padding cards
    const fullShoe = dealt.slice();
    const padTarget = rules.decks * 52;
    let padCard = 0;
    while (fullShoe.length < padTarget) {
      fullShoe.push(padCard % 52);
      padCard++;
    }
    const g = createGame({ rules, shoe: fullShoe, puzzleId });
    g.seenCards = seenPrefix.slice();
    // Ensure players have enough chips to replay high-bet / split / double records
    for (const p of g.players) p.chips = Math.max(rules.startChips, (bets?.[p.index] || rules.defaultBet) * 8);
    dealRound(g, { keepShoe: true, bets: bets || undefined, skipUndo: true, puzzleId });
    for (const step of actions) {
      const res = applyAction(g, step.action, { skipUndo: true });
      if (!res.ok) return { ok: false, error: 'replay_failed:' + step.action };
    }
    return { ok: true, state: g };
  }

  // 10 Classic Basic Strategy, Rule-Variant & Card Counting Puzzles
  const PUZZLES = Object.freeze([
    {
      id: 'p1-16-vs-10',
      titleKey: 'pz1Title', descKey: 'pz1Desc', hintKey: 'pz1Hint',
      rules: { decks: 6, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: false },
      playerCards: [9, 18],   // ♣10 + ♦6 = 16
      dealerUp: 48,           // ♠10 (wait: 39+9=48)
      dealerHole: 19,         // ♦7
      bestAction: 'surrender'
    },
    {
      id: 'p2-12-vs-3',
      titleKey: 'pz2Title', descKey: 'pz2Desc', hintKey: 'pz2Hint',
      rules: { decks: 6, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: false, insurance: true, fiveCardCharlie: false },
      playerCards: [9, 14],   // ♣10 + ♦2 = 12
      dealerUp: 28,           // ♥3
      dealerHole: 48,         // ♠10
      bestAction: 'hit'
    },
    {
      id: 'p3-a7-vs-9',
      titleKey: 'pz3Title', descKey: 'pz3Desc', hintKey: 'pz3Hint',
      rules: { decks: 6, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: false },
      playerCards: [39, 19],  // ♠A + ♦7 = Soft 18
      dealerUp: 34,           // ♥9
      dealerHole: 9,          // ♣10
      bestAction: 'hit'
    },
    {
      id: 'p4-a7-vs-6',
      titleKey: 'pz4Title', descKey: 'pz4Desc', hintKey: 'pz4Hint',
      rules: { decks: 6, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: false },
      playerCards: [26, 6],   // ♥A + ♣7 = Soft 18
      dealerUp: 18,           // ♦6
      dealerHole: 48,         // ♠10
      bestAction: 'double'
    },
    {
      id: 'p5-88-vs-10',
      titleKey: 'pz5Title', descKey: 'pz5Desc', hintKey: 'pz5Hint',
      rules: { decks: 6, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: false, insurance: true, fiveCardCharlie: false },
      playerCards: [7, 20],   // ♣8 + ♦8
      dealerUp: 50,           // ♠Q (10)
      dealerHole: 32,         // ♥7
      bestAction: 'split'
    },
    {
      id: 'p6-99-vs-7',
      titleKey: 'pz6Title', descKey: 'pz6Desc', hintKey: 'pz6Hint',
      rules: { decks: 6, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: false },
      playerCards: [8, 21],   // ♣9 + ♦9 = 18
      dealerUp: 32,           // ♥7
      dealerHole: 48,         // ♠10
      bestAction: 'stand'
    },
    {
      id: 'p7-aa-vs-a',
      titleKey: 'pz7Title', descKey: 'pz7Desc', hintKey: 'pz7Hint',
      rules: { decks: 6, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: false, fiveCardCharlie: false },
      playerCards: [0, 39],   // ♣A + ♠A
      dealerUp: 26,           // ♥A
      dealerHole: 18,         // ♦6
      bestAction: 'split'
    },
    {
      id: 'p8-11-vs-a-h17',
      titleKey: 'pz8Title', descKey: 'pz8Desc', hintKey: 'pz8Hint',
      rules: { decks: 6, dealerHitsSoft17: true, bjPayout: '3:2', das: true, surrender: true, insurance: false, fiveCardCharlie: false },
      playerCards: [4, 18],   // ♣5 + ♦6 = 11
      dealerUp: 39,           // ♠A
      dealerHole: 17,         // ♦5
      bestAction: 'double'
    },
    {
      id: 'p9-tc4-16-vs-10',
      titleKey: 'pz9Title', descKey: 'pz9Desc', hintKey: 'pz9Hint',
      rules: { decks: 2, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: false, insurance: true, fiveCardCharlie: false },
      playerCards: [9, 18],   // ♣10 + ♦6 = 16
      dealerUp: 48,           // ♠10
      dealerHole: 17,         // ♦5
      // Remove 9 low cards (2-6) in a 2-deck shoe for realistic TC = +4.5 (Illustrious 18: 16 vs 10 Stand!)
      seenPrefix: [1, 2, 3, 4, 5, 14, 15, 16, 17],
      bestAction: 'stand'
    },
    {
      id: 'p10-5cc-15-vs-6',
      titleKey: 'pz10Title', descKey: 'pz10Desc', hintKey: 'pz10Hint',
      rules: { decks: 4, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: true },
      // Starts with 2+3=5; pre-applied two hits (4, 6) => 4-card 15 vs Dealer 6! Hit for 5-Card Charlie!
      playerCards: [1, 2],
      preHits: [3, 5],
      dealerUp: 18,           // ♦6
      dealerHole: 48,         // ♠10
      bestAction: 'hit'
    }
  ]);

  function createPuzzleState(puzzleId, baseSeed) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) return null;
    const rules = normalizeRules(Object.assign({}, DEFAULT_RULES, pz.rules, { playerCount: 1 }));
    const rng = mulberry32(baseSeed || 20261225);
    const tail = buildShoe(rules.decks, rng);
    const prefix = Array.isArray(pz.seenPrefix) ? pz.seenPrefix.slice() : [];
    const dealt = [
      pz.playerCards[0], pz.dealerUp,
      pz.playerCards[1], pz.dealerHole
    ];
    if (Array.isArray(pz.preHits)) {
      for (const c of pz.preHits) dealt.push(c);
    }
    const shoe = dealt.concat(tail.slice(0, Math.max(0, rules.decks * 52 - dealt.length)));
    const g = createGame({ rules, shoe, puzzleId: pz.id });
    g.seenCards = prefix.slice();
    dealRound(g, { keepShoe: true, bets: [rules.defaultBet], skipUndo: true, puzzleId: pz.id });
    if (Array.isArray(pz.preHits)) {
      for (let i = 0; i < pz.preHits.length; i++) {
        applyAction(g, 'hit', { skipUndo: true });
      }
    }
    g.history = [];
    g.future = [];
    return g;
  }

  const api = {
    RANK_LABELS,
    SUIT_SYMBOLS,
    VALID_DECKS,
    DEFAULT_RULES,
    RULE_PRESETS,
    PUZZLES,
    normZero,
    roundChips,
    stdCard,
    rankOf,
    suitOf,
    bjValue,
    rankBucket,
    splitRankKey,
    cardText,
    hiloTag,
    mulberry32,
    normalizeRules,
    encodeRulesCode,
    decodeRulesCode,
    rulesSummaryTag,
    buildShoe,
    evalHand,
    canSplitPair,
    computeShoeStats,
    createGame,
    createSeat,
    cloneSnapshot,
    restoreSnapshot,
    canUndo,
    canRedo,
    undo,
    redo,
    freeRebuy,
    setBet,
    abortRound,
    dealRound,
    getLegalActions,
    applyAction,
    getVisibleState,
    exportRecord,
    importRecord,
    createPuzzleState
  };

  root.BlackjackCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
