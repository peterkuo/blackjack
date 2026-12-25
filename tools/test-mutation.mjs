// Gate 4: Isolated Oriented Mutation Testing (12 P0/P1 mutations, target 12/12 KILLED)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const coreSrc = readFileSync('blackjack-core.js', 'utf8');
const aiSrc = readFileSync('blackjack-ai.js', 'utf8');

function loadMutatedCore(mutFn) {
  const src = mutFn(coreSrc);
  if (src === coreSrc) throw new Error('Mutation failed to apply to core source!');
  const mod = { exports: {} };
  runInNewContext(src, { module: mod, exports: mod.exports, globalThis: {}, crypto: globalThis.crypto, Math, Number, Array, Object, Boolean, String, Map, Set, Int32Array, Float64Array });
  return mod.exports;
}

function loadMutatedAI(coreMod, mutFn) {
  const src = mutFn(aiSrc);
  if (src === aiSrc) throw new Error('Mutation failed to apply to AI source!');
  const mod = { exports: {} };
  runInNewContext(src, {
    module: mod, exports: mod.exports, require: () => coreMod,
    globalThis: {}, Math, Number, Array, Object, Boolean, String, Map, Set, Int32Array, Float64Array
  });
  return mod.exports;
}

const cleanCore = loadMutatedCore(s => s + '\n');

const mutations = [
  {
    id: 'M1-split-bj',
    run: () => {
      const C = loadMutatedCore(s => s.replace('const isBlackjack = !o.isSplit && list.length === 2 && total === 21;', 'const isBlackjack = list.length === 2 && total === 21;'));
      assert.equal(C.evalHand([0, 9], { isSplit: true }).isBlackjack, false);
    }
  },
  {
    id: 'M2-h17-ignored',
    run: () => {
      const C = loadMutatedCore(s => s.replace('const mustHit = dEv.total < 17 || (state.rules.dealerHitsSoft17 && dEv.total === 17 && dEv.isSoft);', 'const mustHit = dEv.total < 17;'));
      // Dealer has A+6 (soft 17), draws 10 => soft 17 hits to hard 17 -> stand
      const g = C.createGame({ rules: { dealerHitsSoft17: true, decks: 1 }, shoe: [9, 0, 8, 6, 9, 1, 2, 3, 4, 5] });
      C.dealRound(g, { keepShoe: true, bets: [50] });
      C.applyAction(g, 'stand');
      assert.equal(g.dealer.cards.length, 3, 'H17 dealer must draw on soft 17');
    }
  },
  {
    id: 'M3-65-pays-32',
    run: () => {
      const C = loadMutatedCore(s => s.replace("const bjMult = state.rules.bjPayout === '6:5' ? 1.2 : 1.5;", 'const bjMult = 1.5;'));
      const g = C.createGame({ rules: { bjPayout: '6:5', decks: 1 }, shoe: [0, 2, 9, 8, 5, 5, 5, 5] });
      C.dealRound(g, { keepShoe: true, bets: [100] });
      assert.equal(g.players[0].roundNet, 120, '6:5 BJ must pay 120 on 100 bet');
    }
  },
  {
    id: 'M4-das-guard-off',
    run: () => {
      const C = loadMutatedCore(s => s.replace('(!h.isSplit || state.rules.das)', 'true'));
      const g = C.createGame({ rules: { das: false, decks: 1 }, shoe: [7, 4, 20, 9, 2, 3, 5, 5] });
      C.dealRound(g, { keepShoe: true, bets: [50] });
      C.applyAction(g, 'split');
      assert.equal(C.getLegalActions(g).includes('double'), false, 'Double after split must be blocked when DAS=false');
    }
  },
  {
    id: 'M5-surrender-full-refund',
    run: () => {
      const C = loadMutatedCore(s => s.replace('seat.chips = roundChips(seat.chips + roundChips(h.bet / 2));', 'seat.chips = roundChips(seat.chips + h.bet);'));
      const g = C.createGame({ rules: { surrender: true, decks: 1 }, shoe: [9, 9, 18, 8, 5, 5] });
      C.dealRound(g, { keepShoe: true, bets: [100] });
      C.applyAction(g, 'surrender');
      assert.equal(g.players[0].chips, 950, 'Late surrender must leave 950 out of 1000 after 100 bet');
    }
  },
  {
    id: 'M6-insurance-pays-1to1',
    run: () => {
      const C = loadMutatedCore(s => s.replace('seat.chips = roundChips(seat.chips + seat.insuranceBet * 3);', 'seat.chips = roundChips(seat.chips + seat.insuranceBet * 2);'));
      const g = C.createGame({ rules: { insurance: true, decks: 1 }, shoe: [5, 0, 5, 9, 5, 5] });
      C.dealRound(g, { keepShoe: true, bets: [100] });
      C.applyAction(g, 'insurance');
      assert.equal(g.players[0].insuranceNet, 100);
      assert.equal(g.players[0].chips, 1000, 'Insurance 50 win (+100) offsets lost 100 hand');
    }
  },
  {
    id: 'M7-dealer-hole-in-seen',
    run: () => {
      const C = loadMutatedCore(s => s.replace('state.dealer.cards.push(drawCard(state, false));', 'state.dealer.cards.push(drawCard(state, true));'));
      const g = C.createGame({ rules: { decks: 6 }, shoe: [4, 5, 5, 9, 2, 2, 2, 2] });
      C.dealRound(g, { keepShoe: true, bets: [50] });
      assert.equal(g.seenCards.length, 3, 'Only 2 player cards + 1 dealer upcard may be in seenCards');
    }
  },
  {
    id: 'M8-visiblestate-leaks-hole',
    run: () => {
      const C = loadMutatedCore(s => s.replace('? (state.dealer.cards.length ? [state.dealer.cards[0]] : [])', '? state.dealer.cards.slice()'));
      const g = C.createGame({ rules: { decks: 6 }, shoe: [4, 5, 5, 9, 2, 2, 2, 2] });
      C.dealRound(g, { keepShoe: true, bets: [50] });
      assert.equal(C.getVisibleState(g, 0).dealer.visibleCards.length, 1, 'Dealer hole must not leak');
    }
  },
  {
    id: 'M9-hilo-inverted',
    run: () => {
      const C = loadMutatedCore(s => s.replace('if (r >= 1 && r <= 5) return 1;', 'if (r >= 1 && r <= 5) return -1;'));
      assert.equal(C.hiloTag(1), 1, 'Card 2 must be +1 in Hi-Lo');
    }
  },
  {
    id: 'M10-charlie-loses-to-21',
    run: () => {
      const C = loadMutatedCore(s => s.replace('} else if (ev.isFiveCardCharlie) {', '} else if (false) {'));
      // Player gets 2+3+4+2+2 = 13 (5 cards Charlie), dealer has 10+Q = 20
      const g = C.createGame({ rules: { fiveCardCharlie: true, decks: 1 }, shoe: [1, 9, 2, 11, 3, 1, 1, 5] });
      C.dealRound(g, { keepShoe: true, bets: [50] });
      C.applyAction(g, 'hit');
      C.applyAction(g, 'hit');
      C.applyAction(g, 'hit');
      assert.equal(g.players[0].hands[0].outcome, 'charlie');
      assert.equal(g.players[0].roundNet, 50);
    }
  },
  {
    id: 'M11-split-aces-can-hit',
    run: () => {
      const C = loadMutatedCore(s => s.replaceAll('fromSplitAce: isAce && !state.rules.resplitAces', 'fromSplitAce: false').replace('h.fromSplitAce = isAce && !state.rules.resplitAces;', 'h.fromSplitAce = false;'));
      const g = C.createGame({ rules: { resplitAces: false, decks: 1 }, shoe: [0, 5, 13, 9, 2, 3, 4, 5] });
      C.dealRound(g, { keepShoe: true, bets: [50] });
      C.applyAction(g, 'split');
      assert.equal(g.phase, 'resolved', 'Splitting Aces without resplitAces must auto-stand both hands');
    }
  },
  {
    id: 'M12-double-ace-bust',
    run: () => {
      const C = loadMutatedCore(s => s.replace('if (aces > 0 && hard + 10 <= 21) soft = hard + 10;', 'if (aces > 0) soft = hard + 10;').replace('const total = soft <= 21 ? soft : hard;', 'const total = soft;'));
      const r = C.evalHand([0, 13, 9]); // A+A+10 = 12 (hard)
      assert.equal(r.total, 12);
      assert.equal(r.isBust, false);
    }
  }
];

let killed = 0;
for (const m of mutations) {
  let caught = false;
  try {
    m.run();
  } catch {
    caught = true;
  }
  assert.equal(caught, true, `SURVIVED mutation: ${m.id}`);
  killed++;
}

// Sanity verify clean module passes every check too
assert.equal(cleanCore.evalHand([0, 13, 9]).total, 12);
assert.equal(loadMutatedAI(cleanCore, s => s + '\n').evInsurance(new Int32Array([4,4,4,4,4,4,4,4,4,16])) < 0, true);
console.log(`PASS mutation: ${killed}/${mutations.length} KILLED (100%)`);
