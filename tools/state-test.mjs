/**
 * Blackjack 千局無頭狀態機與穩定性壓測
 * 執行：node tools/state-test.mjs
 * 涵蓋：#1 狀態機死鎖、#2 連點冪等 reqId、#3 AI/真人切換 controllerEpoch、
 *       #4 籌碼/牌張整數守恆、#5 極端終局、#6 JSON 序列化對稱、
 *       #7 UI 單一真相、#8 資訊隔離、#9 亂序舊 seq 丟棄、#10 記憶體穩定、
 *       #15 終局冪等與 Undo seq 遞增、#17 NaN/Infinity 防禦。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../blackjack-core.js');
const AI = require('../blackjack-ai.js');
const P2P = require('../p2p-net.js');

const ALLOWED_PHASES = ['betting', 'insurance', 'playing', 'dealer', 'resolved'];
const SECRET_KEYS = [
  'holeCards', 'hand', 'seed', 'deck', 'wall', 'stock',
  'shoe', 'holeCard', 'history', 'future', 'log',
  'roundDealtLog', 'roundActions', 'seenPrefix', 'lastReqIds'
];

const RULE_MATRIX = [
  { decks: 1, dealerHitsSoft17: false, bjPayout: '3:2', das: false, surrender: false, insurance: true, fiveCardCharlie: false, resplitAces: false, penetration: 0.85, playerCount: 4, allFaceUp: false },
  { decks: 2, dealerHitsSoft17: true, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: false, resplitAces: true, penetration: 0.75, playerCount: 2, allFaceUp: true },
  { decks: 4, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: true, resplitAces: false, penetration: 0.75, playerCount: 3, allFaceUp: false },
  { decks: 6, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: false, resplitAces: false, penetration: 0.75, playerCount: 1, allFaceUp: true },
  { decks: 8, dealerHitsSoft17: true, bjPayout: '6:5', das: true, surrender: false, insurance: true, fiveCardCharlie: true, resplitAces: false, penetration: 0.80, playerCount: 2, allFaceUp: true },
];

function cloneState(s) {
  return JSON.parse(JSON.stringify(s));
}

function getTotalCents(state) {
  // Exact conservation against each seat's roundStartChips in integer cents (0.01 units)
  let total = 0;
  for (const p of state.players) {
    if (state.phase === 'resolved') {
      total += p.chips - p.roundNet;
    } else if (state.phase === 'betting') {
      total += p.chips;
    } else {
      const handStake = p.hands.reduce((acc, h) => {
        if (h.surrendered) {
          // Half bet already refunded to p.chips; other half already forfeited to house
          return acc + (h.bet - Core.roundChips(h.bet / 2));
        }
        return acc + h.bet;
      }, 0);
      total += p.chips + handStake + (p.insuranceBet || 0);
    }
  }
  return Math.round(Core.roundChips(total) * 100);
}

const adapter = {
  createGame(seed) {
    const rules = RULE_MATRIX[seed % RULE_MATRIX.length];
    const seats = [];
    for (let i = 0; i < rules.playerCount; i++) {
      // Mix odd/even chips and varied AI levels; occasionally force low chips for all-in/insurance skip paths
      const chips = (seed % 17 === 0 && i === 0) ? 50 : 1000 + (i * 15);
      seats.push({ isHuman: i === 0 || (seed % 3 === 0), aiLevel: ((seed + i) % 6) + 1, chips, pendingBet: (seed % 2 === 0 ? 50 : 25) });
    }
    const g = Core.createGame({ rules, seats, seed });
    // Pre-advance shoe near cut-card/exhaustion on some seeds to hammer emergency reshuffle
    if (seed % 25 === 0) {
      g.shoeIndex = Math.max(0, g.shoe.length - 6);
      g.seenCards = g.shoe.slice(0, g.shoeIndex);
    }
    // Start directly into betting phase so runStressTest drives deal -> actions -> resolve
    return g;
  },

  getTotalResources(state) {
    return getTotalCents(state);
  },

  isGameOver(state) {
    return state.phase === 'resolved';
  },

  getCurrentActor(state) {
    return Math.max(0, Math.min(state.players.length - 1, state.activeSeat || 0));
  },

  generateRandomAction(state, actorId, seed) {
    const rng = Core.mulberry32(seed);
    if (state.phase === 'betting') {
      const bets = state.players.map((p, idx) => {
        if (idx === 0 && seed % 11 === 0) return p.chips; // all-in edge
        return [10, 15, 25, 50, 100][Math.floor(rng() * 5)];
      });
      return { type: 'deal', bets };
    }
    const legal = Core.getLegalActions(state);
    if (!legal.length) return { type: 'noop' };
    // Mix AI L1-L6 strategy decisions (60%) and pure random legal stress (40%)
    let pick;
    if (rng() < 0.6) {
      const vs = Core.getVisibleState(state, actorId);
      const seat = state.players[actorId];
      pick = AI.chooseAction(vs, seat ? seat.aiLevel : 5) || legal[0];
    } else {
      pick = legal[Math.floor(rng() * legal.length)];
    }
    return { type: 'act', action: pick };
  },

  applyAction(state, payload) {
    const next = cloneState(state);
    const opts = {
      reqId: payload.reqId,
      seq: payload.seq,
      controllerEpoch: payload.controllerEpoch
    };
    if (payload.type === 'deal') {
      const res = Core.dealRound(next, { ...opts, bets: payload.bets, autoRebuy: true, keepShoe: next.shoeIndex >= next.shoe.length - 6 });
      assert.equal(res.ok, true, `dealRound failed: ${JSON.stringify(res)}`);
      return next;
    }
    if (payload.type === 'act') {
      const res = Core.applyAction(next, payload.action, opts);
      assert.equal(res.ok, true, `applyAction(${payload.action}) failed: ${JSON.stringify(res)}`);
      return next;
    }
    return next;
  },

  simulateReconnectTakeover(state, actorId) {
    const next = cloneState(state);
    const seat = next.players[actorId];
    if (seat) seat.isHuman = !seat.isHuman;
    next.controllerEpoch = (next.controllerEpoch || 0) + 1;
    next.seq = (next.seq || 0) + 1;
    // Verify a stale action from before epoch switch is silently dropped
    if (next.phase === 'playing') {
      const legal = Core.getLegalActions(next);
      if (legal.length) {
        const before = JSON.stringify(next);
        const res = Core.applyAction(next, legal[0], { controllerEpoch: next.controllerEpoch - 1 });
        assert.equal(res.stale, true, 'Stale controllerEpoch action must be rejected');
        assert.equal(JSON.stringify(next), before, 'Stale controllerEpoch must not mutate state');
      }
    }
    return next;
  },

  sanitizeStateForPlayer(state, actorId) {
    const vs = Core.getVisibleState(state, actorId);
    // Strict side-channel assertions for dealer hole card & hidden player hands
    if (state.dealer.holeHidden) {
      assert.ok(vs.dealer.visibleCards.length <= 1, 'Dealer hole card leaked in visibleCards');
      assert.equal(vs.dealer.result, null, 'Dealer result leaked while holeHidden');
    }
    if (state.rules.allFaceUp === false && state.phase !== 'resolved' && state.phase !== 'dealer') {
      for (const p of vs.players) {
        if (p.index !== actorId) {
          for (const h of p.hands) {
            assert.ok(h.cards.every(c => c === null), 'Other player card leaked in allFaceUp=false');
            assert.equal(h.eval, null, 'Other player eval leaked in allFaceUp=false');
          }
        }
      }
    }
    // Also exercise P2P spectator redaction filter against a simulated raw-ish state packet
    const specPacket = P2P.filterSpectatorMessage({
      type: 'bjk_state',
      state: {
        ...vs,
        seed: state.seed,
        shoe: state.shoe,
        history: state.history,
        future: state.future,
        log: state.log,
        lastReqIds: state.lastReqIds,
        dealer: { ...vs.dealer, cards: state.dealer.cards, holeCard: state.dealer.cards[1] ?? null }
      }
    });
    assert.equal(specPacket.state.shoe, undefined, 'Spectator leaked shoe');
    assert.equal(specPacket.state.seed, undefined, 'Spectator leaked seed');
    assert.equal(specPacket.state.history, undefined, 'Spectator leaked history');
    assert.equal(specPacket.state.log, undefined, 'Spectator leaked log');
    assert.equal(specPacket.state.lastReqIds, undefined, 'Spectator leaked lastReqIds');
    if (state.dealer.holeHidden) {
      assert.equal(specPacket.state.dealer.holeCard, undefined, 'Spectator leaked dealer.holeCard');
      assert.equal(specPacket.state.dealer.result, null, 'Spectator leaked dealer.result');
      assert.ok(specPacket.state.dealer.cards.every((c, idx) => idx === 0 || c === null), 'Spectator leaked dealer hole in cards[]');
    }
    return vs;
  },

  deriveUIState(state, actorId) {
    const vs = Core.getVisibleState(state, actorId);
    // Run exact EV engine read-only on non-trivial states (sample to keep 1000-game run fast)
    if (vs.phase === 'playing' && vs.activeSeat === actorId && state.seq % 7 === 0) {
      AI.evaluateState(vs);
    }
    return {
      phase: vs.phase,
      legal: vs.legalActions,
      remaining: vs.shoeStats.remainingCards,
      tc: vs.shoeStats.trueCount
    };
  },

  checkCustomInvariants(state) {
    assert.equal(state.shoe.length, state.rules.decks * 52, 'Shoe length drifted');
    assert.ok(state.shoeIndex >= 0 && state.shoeIndex <= state.shoe.length, 'shoeIndex out of bounds');
    assert.ok(state.seenCards.length <= state.rules.decks * 52, `seenCards overflow: ${state.seenCards.length} > ${state.rules.decks * 52}`);
    assert.ok(state.log.length <= 240, `state.log unbounded: ${state.log.length}`);

    if (state.phase !== 'betting') {
      const dealtOnTable = state.players.reduce((a, p) => a + p.hands.reduce((b, h) => b + h.cards.length, 0), 0) + state.dealer.cards.length;
      assert.equal(dealtOnTable, state.roundDealtLog.length, 'Card conservation violated');
      if (!state.reshuffledThisRound) {
        const expectedSeen = state.seenPrefix.length + state.roundDealtLog.length - (state.dealer.holeHidden ? 1 : 0);
        assert.equal(state.seenCards.length, expectedSeen, 'seenCards tracking drifted');
      }
    }

    for (const p of state.players) {
      assert.ok(Number.isFinite(p.chips) && p.chips >= 0, `Invalid chips: ${p.chips}`);
      assert.ok(!Object.is(p.chips, -0), 'Negative zero chips');
      assert.ok(!Object.is(p.roundNet, -0), 'Negative zero roundNet');
      assert.ok(!Object.is(p.insuranceNet, -0), 'Negative zero insuranceNet');
      for (const h of p.hands) {
        assert.ok(Number.isFinite(h.bet) && h.bet >= 0, `Invalid bet: ${h.bet}`);
        assert.ok(!Object.is(h.net, -0), 'Negative zero hand net');
      }
    }

    if (state.phase === 'resolved') {
      assert.equal(state.dealer.holeHidden, false, 'Dealer hole still hidden after resolved');
      for (const p of state.players) {
        let sumNet = 0;
        for (const h of p.hands) {
          assert.equal(h.done, true, 'Hand not marked done after resolved');
          assert.ok(h.outcome !== null, 'Hand missing outcome after resolved');
          sumNet = Core.roundChips(sumNet + h.net);
        }
        assert.equal(p.roundNet, Core.roundChips(sumNet + p.insuranceNet), 'roundNet reconciliation mismatch');
      }
    }
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  cleanup() {
    if (typeof global.gc === 'function') global.gc();
  }
};

// Extra targeted regression assertions for newly fixed KNOWN_BUGS items (#15, #17, partial deal, spectator eval leak)
{
  // #17 NaN/Infinity bets & rebuy rejected / sanitized cleanly
  const g1 = Core.createGame({ rules: { decks: 6, playerCount: 2 }, seed: 7 });
  assert.equal(Core.setBet(g1, 0, NaN), false);
  assert.equal(Core.setBet(g1, 0, Infinity), false);
  assert.equal(Core.setBet(g1, 0, -Infinity), false);
  Core.dealRound(g1, { bets: [NaN, Infinity], autoRebuy: true });
  assert.ok(Number.isFinite(g1.players[0].chips) && Number.isFinite(g1.players[1].chips));

  // Partial multi-seat deal must NOT mutate seat 0 chips or roundNo when seat 1 lacks chips
  const g2 = Core.createGame({ rules: { decks: 6, playerCount: 2 }, seats: [{ isHuman: true, chips: 1000 }, { isHuman: true, chips: 0 }], seed: 8 });
  const beforeG2 = JSON.stringify(g2);
  const failRes = Core.dealRound(g2, { autoRebuy: false });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.error, 'insufficient_chips');
  assert.equal(JSON.stringify(g2), beforeG2, 'Failed dealRound must not partially mutate state');

  // #15 Terminal reqId replay & Undo/Redo monotonic seq + controllerEpoch
  const g3 = Core.createGame({ rules: { decks: 6, surrender: true }, shoe: [9, 9, 18, 8, 5, 5, 5, 5], seed: 9 });
  Core.dealRound(g3, { keepShoe: true, bets: [100] });
  const r1 = Core.applyAction(g3, 'surrender', { reqId: 'term-req-1' });
  assert.equal(r1.ok, true);
  assert.equal(g3.phase, 'resolved');
  const r1Dup = Core.applyAction(g3, 'surrender', { reqId: 'term-req-1' });
  assert.equal(r1Dup.ok, true);
  assert.equal(r1Dup.deduped, true);
  const seqBeforeUndo = g3.seq;
  const epochBeforeUndo = g3.controllerEpoch;
  assert.equal(Core.undo(g3), true);
  assert.ok(g3.seq > seqBeforeUndo, 'Undo must advance seq monotonically');
  assert.ok(g3.controllerEpoch > epochBeforeUndo, 'Undo must advance controllerEpoch monotonically');

  // #13 Spectator filter masks eval in allFaceUp=false
  const specHidden = P2P.filterSpectatorMessage({
    type: 'bjk_state',
    state: {
      phase: 'playing',
      rules: { allFaceUp: false },
      dealer: { cards: [9, 48], holeHidden: true, result: { total: 20 } },
      players: [{ index: 0, hands: [{ cards: [0, 5], eval: { total: 16 } }] }]
    }
  });
  assert.equal(specHidden.state.players[0].hands[0].eval, null);
  assert.equal(specHidden.state.dealer.result, null);
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 120,
  baseSeed: 42,
  allowedStates: ALLOWED_PHASES,
  maxHeapGrowthMB: 50,
  secretKeys: SECRET_KEYS,
  label: 'blackjack'
});
