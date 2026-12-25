// Gate 1: Independent Reference Model Differential Verification (2,500 random rounds)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Core = createRequire(import.meta.url)('../blackjack-core.js');

// Independent reference hand evaluator (written from scratch)
function refEval(cards, isSplit, fiveCardCharlie) {
  let sum = 0;
  let aces = 0;
  for (const id of cards) {
    const face = ((id % 52) + 52) % 52 % 13;
    if (face === 0) { sum += 11; aces++; }
    else if (face >= 9) sum += 10;
    else sum += face + 1;
  }
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces--;
  }
  const soft = aces > 0;
  const bust = sum > 21;
  const bj = !isSplit && cards.length === 2 && sum === 21;
  const cc = Boolean(fiveCardCharlie) && !bj && !bust && cards.length >= 5;
  return { total: sum, isSoft: soft, isBust: bust, isBlackjack: bj, isFiveCardCharlie: cc };
}

function refSettleHand(hand, dealerEv, rules) {
  const ev = refEval(hand.cards, hand.isSplit, rules.fiveCardCharlie);
  if (hand.surrendered) return -(hand.bet / 2);
  if (ev.isBust) return -hand.bet;
  if (dealerEv.isBlackjack) return ev.isBlackjack ? 0 : -hand.bet;
  if (ev.isBlackjack) return rules.bjPayout === '6:5' ? hand.bet * 1.2 : hand.bet * 1.5;
  if (ev.isFiveCardCharlie) return hand.bet;
  if (dealerEv.isBust) return hand.bet;
  if (ev.total > dealerEv.total) return hand.bet;
  if (ev.total < dealerEv.total) return -hand.bet;
  return 0;
}

const rng = Core.mulberry32(90210);
const ruleVariants = [
  { decks: 1, dealerHitsSoft17: false, bjPayout: '3:2', das: false, surrender: false, insurance: true, fiveCardCharlie: false, resplitAces: false, playerCount: 1 },
  { decks: 2, dealerHitsSoft17: true, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: false, resplitAces: true, playerCount: 2 },
  { decks: 4, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: true, resplitAces: false, playerCount: 3 },
  { decks: 6, dealerHitsSoft17: false, bjPayout: '3:2', das: true, surrender: true, insurance: true, fiveCardCharlie: false, resplitAces: false, playerCount: 4 },
  { decks: 8, dealerHitsSoft17: true, bjPayout: '6:5', das: true, surrender: false, insurance: true, fiveCardCharlie: true, resplitAces: false, playerCount: 2 }
];

let totalRounds = 0;
let totalHands = 0;
let splitsTested = 0;
let doublesTested = 0;
let surrendersTested = 0;
let insurancesTested = 0;
let charliesTested = 0;

for (let vIdx = 0; vIdx < ruleVariants.length; vIdx++) {
  const rules = Core.normalizeRules(ruleVariants[vIdx]);
  const g = Core.createGame({ rules, seed: 1000 + vIdx * 77 });
  for (let r = 0; r < 500; r++) {
    // Rebuy any low seat
    for (let s = 0; s < g.players.length; s++) {
      if (g.players[s].chips < rules.minBet * 4) g.players[s].chips = 2000;
    }
    const bets = g.players.map(() => [20, 30, 50, 100][Math.floor(rng() * 4)]);
    const startChips = g.players.map(p => p.chips);
    const dealRes = Core.dealRound(g, { bets, autoRebuy: true });
    assert.equal(dealRes.ok, true);

    let safety = 0;
    while (g.phase !== 'resolved' && safety++ < 200) {
      const legal = Core.getLegalActions(g);
      assert.ok(legal.length > 0, 'Must have legal action while unresolved');
      const pick = legal[Math.floor(rng() * legal.length)];
      const res = Core.applyAction(g, pick);
      assert.equal(res.ok, true);
      if (pick === 'split') splitsTested++;
      if (pick === 'double') doublesTested++;
      if (pick === 'surrender') surrendersTested++;
      if (pick === 'insurance') insurancesTested++;
    }
    assert.equal(g.phase, 'resolved', 'Round must resolve');

    // Cross-check dealer & every player hand against independent reference model
    const refDealer = refEval(g.dealer.cards, false, false);
    assert.equal(g.dealer.result.total, refDealer.total);
    assert.equal(g.dealer.result.isSoft, refDealer.isSoft);
    assert.equal(g.dealer.result.isBust, refDealer.isBust);
    assert.equal(g.dealer.result.isBlackjack, refDealer.isBlackjack);

    // Check dealer hitting rule stop condition when any player had a live hand
    const hasLive = g.players.some(p => p.hands.some(h => {
      if (h.surrendered) return false;
      const ev = refEval(h.cards, h.isSplit, rules.fiveCardCharlie);
      return !ev.isBust && !ev.isBlackjack;
    }));
    if (hasLive) {
      const stopFail = refDealer.total < 17 || (rules.dealerHitsSoft17 && refDealer.total === 17 && refDealer.isSoft);
      assert.equal(stopFail, false, `Dealer stopped illegally at ${refDealer.total} soft=${refDealer.isSoft} H17=${rules.dealerHitsSoft17}`);
    }

    for (let s = 0; s < g.players.length; s++) {
      const p = g.players[s];
      let refTotalNet = 0;
      for (const h of p.hands) {
        totalHands++;
        const refEv = refEval(h.cards, h.isSplit, rules.fiveCardCharlie);
        if (refEv.isFiveCardCharlie) charliesTested++;
        const refNet = Core.roundChips(refSettleHand(h, refDealer, rules));
        assert.equal(h.net, refNet, `Hand net mismatch: got ${h.net} ref ${refNet} cards=${h.cards} dealer=${g.dealer.cards}`);
        assert.ok(!Object.is(h.net, -0), 'Must never emit -0');
        refTotalNet = Core.roundChips(refTotalNet + refNet);
      }
      let refInsNet = 0;
      if (p.insuranceBet > 0) {
        refInsNet = refDealer.isBlackjack ? Core.roundChips(p.insuranceBet * 2) : Core.roundChips(-p.insuranceBet);
      }
      assert.equal(p.insuranceNet, refInsNet);
      refTotalNet = Core.roundChips(refTotalNet + refInsNet);
      assert.equal(p.roundNet, refTotalNet);
      assert.equal(p.chips, Core.roundChips(startChips[s] + refTotalNet), 'Exact chip conservation violated');
      assert.ok(!Object.is(p.roundNet, -0), 'Must never emit -0');
    }
    totalRounds++;
  }
}

assert.ok(splitsTested > 10 && doublesTested > 50 && surrendersTested > 30 && insurancesTested > 10 && charliesTested > 0,
  `Coverage too narrow: splits=${splitsTested} doubles=${doublesTested} surr=${surrendersTested} ins=${insurancesTested} 5cc=${charliesTested}`);
console.log(`PASS differential: rounds=${totalRounds}, hands=${totalHands}, splits=${splitsTested}, doubles=${doublesTested}, surrenders=${surrendersTested}, insurance=${insurancesTested}, 5cc=${charliesTested}`);
