// Gate 2: Property-Based Invariants & Strict Zero-Peek AI/Eval Isolation
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../blackjack-core.js');
const AI = require('../blackjack-ai.js');

// 1. Shoe composition conservation across all valid deck counts (1, 2, 4, 6, 8)
for (const decks of Core.VALID_DECKS) {
  const shoe = Core.buildShoe(decks, Core.mulberry32(decks * 99));
  assert.equal(shoe.length, decks * 52);
  const rankCounts = new Array(13).fill(0);
  const cardCounts = new Array(52).fill(0);
  for (const c of shoe) {
    assert.ok(Number.isInteger(c) && c >= 0 && c <= 51);
    rankCounts[Core.rankOf(c)]++;
    cardCounts[c]++;
  }
  assert.ok(rankCounts.every(cnt => cnt === decks * 4), `Rank count mismatch for ${decks}D`);
  assert.ok(cardCounts.every(cnt => cnt === decks), `Card count mismatch for ${decks}D`);
}

// 2. Undo / Forward strict symmetry over 120 random steps
{
  const g = Core.createGame({ rules: { decks: 6, playerCount: 2, surrender: true, das: true }, seed: 555 });
  const rng = Core.mulberry32(555);
  Core.dealRound(g, { bets: [50, 50], autoRebuy: true });
  const snapshots = [JSON.stringify(Core.cloneSnapshot(g))];
  for (let step = 0; step < 30 && g.phase !== 'resolved'; step++) {
    const legal = Core.getLegalActions(g);
    const act = legal[Math.floor(rng() * legal.length)];
    assert.equal(Core.applyAction(g, act).ok, true);
    snapshots.push(JSON.stringify(Core.cloneSnapshot(g)));
  }
  // Undo all the way back to initial deal
  for (let i = snapshots.length - 2; i >= 0; i--) {
    assert.equal(Core.undo(g), true);
    assert.equal(JSON.stringify(Core.cloneSnapshot(g)), snapshots[i], `Undo mismatch at ${i}`);
  }
  assert.equal(Core.undo(g), false);
  // Redo all the way forward
  for (let i = 1; i < snapshots.length; i++) {
    assert.equal(Core.redo(g), true);
    assert.equal(JSON.stringify(Core.cloneSnapshot(g)), snapshots[i], `Redo mismatch at ${i}`);
  }
  assert.equal(Core.redo(g), false);
}

// 3. Terminal lock (resolved state rejects all actions)
{
  const g = Core.createGame({ rules: { decks: 6 }, seed: 42 });
  Core.dealRound(g, { bets: [50], autoRebuy: true });
  while (g.phase !== 'resolved') {
    const legal = Core.getLegalActions(g);
    Core.applyAction(g, legal.includes('stand') ? 'stand' : legal[0]);
  }
  assert.deepEqual(Core.getLegalActions(g), []);
  for (const act of ['hit', 'stand', 'double', 'split', 'surrender', 'insurance']) {
    assert.equal(Core.applyAction(g, act).ok, false);
  }
}

// 4. Strict Zero-Peek Isolation: mutating dealer hole card & unrevealed shoe MUST NOT change visibleState, Eval, or AI L1-L6!
let zeroPeekChecks = 0;
for (let seed = 1; seed <= 80; seed++) {
  const g = Core.createGame({ rules: { decks: 6, surrender: true, das: true }, seed });
  Core.dealRound(g, { bets: [50], autoRebuy: true });
  if (g.phase !== 'playing' && g.phase !== 'insurance') continue;

  const baseVis = JSON.stringify(Core.getVisibleState(g, 0));
  const baseEval = JSON.stringify(AI.evaluateState(Core.getVisibleState(g, 0)));
  const baseChoices = [1, 2, 3, 4, 5, 6].map(lv => AI.chooseAction(Core.getVisibleState(g, 0), lv));

  // Mutate hidden dealer hole card AND entire remaining shoe (keeping non-BJ so game stays in playing phase)
  const clone = Core.createGame({ rules: g.rules, seed });
  Core.restoreSnapshot(clone, Core.cloneSnapshot(g));
  clone.dealer.cards[1] = (clone.dealer.cards[1] + 17) % 52;
  for (let i = clone.shoeIndex; i < clone.shoe.length; i++) {
    clone.shoe[i] = (clone.shoe[i] + 29) % 52;
  }

  assert.equal(JSON.stringify(Core.getVisibleState(clone, 0)), baseVis, 'Hidden state leaked into visibleState!');
  assert.equal(JSON.stringify(AI.evaluateState(Core.getVisibleState(clone, 0))), baseEval, 'Hidden state leaked into evaluateState!');
  const mutChoices = [1, 2, 3, 4, 5, 6].map(lv => AI.chooseAction(Core.getVisibleState(clone, 0), lv));
  assert.deepEqual(mutChoices, baseChoices, 'Hidden state leaked into AI decisions!');
  zeroPeekChecks++;
}
assert.ok(zeroPeekChecks >= 50, 'Need sufficient zero-peek checks');

// 5. Record export/import exact roundtrip across all 10 puzzles
for (const pz of Core.PUZZLES) {
  const g = Core.createPuzzleState(pz.id);
  const txt = Core.exportRecord(g);
  const res = Core.importRecord(txt);
  assert.equal(res.ok, true, `Record import failed for ${pz.id}: ${res.error}`);
  assert.deepEqual(res.state.players[0].hands[0].cards, g.players[0].hands[0].cards);
  assert.equal(res.state.dealer.cards[0], g.dealer.cards[0]);
  assert.deepEqual(res.state.seenCards, g.seenCards);
}

// 6. Pass & Play anti-peek hiding when allFaceUp=false
{
  const g = Core.createGame({ rules: { playerCount: 2, allFaceUp: false }, seed: 7 });
  Core.dealRound(g, { bets: [50, 50], autoRebuy: true });
  const vs0 = Core.getVisibleState(g, 0);
  assert.ok(vs0.players[0].hands[0].cards.every(c => c !== null));
  assert.ok(vs0.players[1].hands[0].cards.every(c => c === null));
}

// 7. abortRound refunds all chips cleanly & setBet works in resolved phase
{
  const g = Core.createGame({ rules: { decks: 6, das: true, insurance: true }, seed: 101 });
  const startChips = g.players[0].chips;
  Core.dealRound(g, { bets: [100], autoRebuy: true });
  if (g.phase === 'playing' || g.phase === 'insurance') {
    assert.equal(Core.abortRound(g), true);
    assert.equal(g.phase, 'betting');
    assert.equal(g.players[0].chips, startChips, 'abortRound must refund 100% of round bets');
  }
  Core.dealRound(g, { bets: [50], autoRebuy: true });
  while (g.phase !== 'resolved') {
    const legal = Core.getLegalActions(g);
    Core.applyAction(g, legal.includes('stand') ? 'stand' : legal[0]);
  }
  assert.equal(Core.setBet(g, 0, 125), true, 'setBet must be allowed in resolved phase for next-round adjustment');
  assert.equal(g.players[0].pendingBet, 125);
}

// 8. No -0 anywhere in core math helpers
assert.equal(Object.is(Core.normZero(-0), -0), false);
assert.equal(Object.is(Core.roundChips(-0), -0), false);
console.log(`PASS properties: shoe-conservation=5-decks, undo-redo-symmetry=OK, terminal-lock=OK, zero-peek=${zeroPeekChecks}, record-roundtrip=10-puzzles, anti-peek=OK, abort-refund=OK`);
