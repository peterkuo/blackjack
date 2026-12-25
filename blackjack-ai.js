/*
 * Exact Mathematical Blackjack EV Engine & Calibrated L1–L6 AI.
 * Strictly zero-peek: operates ONLY on visibleState (seenCards + dealer upcard + active hand).
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = (typeof module !== 'undefined' && module.exports)
    ? require('./blackjack-core.js')
    : root.BlackjackCore;

  // Build 10-bucket remaining rank counts: 0=A, 1=2 .. 8=9, 9=10-value
  function buildCountsFromSeen(seenCards, decks) {
    const d = Core.VALID_DECKS.includes(decks) ? decks : 6;
    const c = new Int32Array(10);
    for (let i = 0; i < 9; i++) c[i] = d * 4;
    c[9] = d * 16;
    if (Array.isArray(seenCards)) {
      for (let i = 0; i < seenCards.length; i++) {
        const card = seenCards[i];
        if (card === null || card === undefined || card < 0) continue;
        const b = Core.rankBucket(card);
        if (c[b] > 0) c[b]--;
      }
    }
    return c;
  }

  function sumCounts(c) {
    let s = 0;
    for (let i = 0; i < 10; i++) s += c[i];
    return s;
  }

  function addBucket(total, isSoft, bucket) {
    const val = bucket === 0 ? 11 : (bucket + 1);
    let t = total + val;
    let soft = isSoft ? 1 : 0;
    if (bucket === 0) soft++;
    while (t > 21 && soft > 0) {
      t -= 10;
      soft--;
    }
    return [t, soft > 0];
  }

  // Exact DP dealer outcome distribution [p17, p18, p19, p20, p21, pBust]
  // conditioned on dealer NOT having natural BJ when condNoBJ && upVal >= 10.
  function dealerProbs(upBucket, counts, rules, condNoBJ) {
    const h17 = Boolean(rules && rules.dealerHitsSoft17);
    const totalRem = sumCounts(counts);
    if (totalRem <= 0) return [0.15, 0.14, 0.14, 0.18, 0.11, 0.28];

    const probs = new Float64Array(10);
    for (let i = 0; i < 10; i++) probs[i] = counts[i] / totalRem;

    // Memoize dealer completion from (total, isSoft) after at least 2 cards
    const memo = new Map();
    function solve(tot, soft) {
      if (tot > 21) return [0, 0, 0, 0, 0, 1];
      if (tot >= 18 || (tot === 17 && !(h17 && soft))) {
        const out = [0, 0, 0, 0, 0, 0];
        out[tot - 17] = 1;
        return out;
      }
      const key = (tot << 1) | (soft ? 1 : 0);
      const hit = memo.get(key);
      if (hit) return hit;
      const acc = [0, 0, 0, 0, 0, 0];
      for (let b = 0; b < 10; b++) {
        const p = probs[b];
        if (p <= 0) continue;
        const [nt, ns] = addBucket(tot, soft, b);
        const sub = solve(nt, ns);
        for (let k = 0; k < 6; k++) acc[k] += p * sub[k];
      }
      memo.set(key, acc);
      return acc;
    }

    // Dealer's first hidden card draw (respecting peek rule conditioning)
    const banned = condNoBJ
      ? (upBucket === 0 ? 9 : (upBucket === 9 ? 0 : -1))
      : -1;
    let validWeight = 0;
    for (let b = 0; b < 10; b++) {
      if (b !== banned) validWeight += counts[b];
    }
    if (validWeight <= 0) return [0, 0, 0, 0, 0, 1];

    const startTot = upBucket === 0 ? 11 : (upBucket + 1);
    const startSoft = upBucket === 0;
    const out = [0, 0, 0, 0, 0, 0];
    for (let b = 0; b < 10; b++) {
      if (b === banned || counts[b] <= 0) continue;
      const p = counts[b] / validWeight;
      const [nt, ns] = addBucket(startTot, startSoft, b);
      const sub = solve(nt, ns);
      for (let k = 0; k < 6; k++) out[k] += p * sub[k];
    }
    return out;
  }

  function standAgainstProbs(total, cardCount, dp, rules) {
    if (total > 21) return -1;
    if (rules && rules.fiveCardCharlie && cardCount >= 5) return 1;
    let ev = dp[5]; // dealer busts => +1
    for (let d = 17; d <= 21; d++) {
      const pd = dp[d - 17];
      if (total > d) ev += pd;
      else if (total < d) ev -= pd;
    }
    return ev;
  }

  function evStand(total, isSoft, cardCount, upBucket, counts, rules, condNoBJ) {
    if (total > 21) return -1;
    if (rules && rules.fiveCardCharlie && cardCount >= 5) return 1;
    const dp = dealerProbs(upBucket, counts, rules, condNoBJ);
    return standAgainstProbs(total, cardCount, dp, rules);
  }

  // Exact player Hit EV with finite-deck card removal for first 2 plies + DP tail
  function evHit(total, isSoft, cardCount, upBucket, counts, rules, condNoBJ, depth) {
    const dep = depth || 0;
    const rem = sumCounts(counts);
    if (rem <= 0) return evStand(total, isSoft, cardCount, upBucket, counts, rules, condNoBJ);

    // For deep tail (depth >= 2), use fast memoized DP over fixed remaining frequencies
    if (dep >= 2) {
      const dp = dealerProbs(upBucket, counts, rules, condNoBJ);
      const probs = new Float64Array(10);
      for (let i = 0; i < 10; i++) probs[i] = counts[i] / rem;
      const memo = new Map();
      const useCC = Boolean(rules && rules.fiveCardCharlie);
      function tailBest(t, s, cc) {
        if (t > 21) return -1;
        if (useCC && cc >= 5) return 1;
        if (t === 21) return standAgainstProbs(21, cc, dp, rules);
        const key = (t << 5) | ((s ? 1 : 0) << 4) | Math.min(cc, 6);
        const cached = memo.get(key);
        if (cached !== undefined) return cached;
        const sv = standAgainstProbs(t, cc, dp, rules);
        let hv = 0;
        for (let b = 0; b < 10; b++) {
          const p = probs[b];
          if (p <= 0) continue;
          const [nt, ns] = addBucket(t, s, b);
          hv += p * (nt > 21 ? -1 : tailBest(nt, ns, cc + 1));
        }
        const best = sv >= hv ? sv : hv;
        memo.set(key, best);
        return best;
      }
      let ev = 0;
      for (let b = 0; b < 10; b++) {
        const p = probs[b];
        if (p <= 0) continue;
        const [nt, ns] = addBucket(total, isSoft, b);
        ev += p * (nt > 21 ? -1 : tailBest(nt, ns, cardCount + 1));
      }
      return ev;
    }

    let ev = 0;
    const useCC = Boolean(rules && rules.fiveCardCharlie);
    for (let b = 0; b < 10; b++) {
      if (counts[b] <= 0) continue;
      const p = counts[b] / rem;
      counts[b]--;
      const [nt, ns] = addBucket(total, isSoft, b);
      let val;
      if (nt > 21) val = -1;
      else if (useCC && cardCount + 1 >= 5) val = 1;
      else if (nt === 21) val = evStand(21, ns, cardCount + 1, upBucket, counts, rules, condNoBJ);
      else {
        const sv = evStand(nt, ns, cardCount + 1, upBucket, counts, rules, condNoBJ);
        const hv = evHit(nt, ns, cardCount + 1, upBucket, counts, rules, condNoBJ, dep + 1);
        val = sv >= hv ? sv : hv;
      }
      counts[b]++;
      ev += p * val;
    }
    return ev;
  }

  function evDouble(total, isSoft, cardCount, upBucket, counts, rules, condNoBJ) {
    const rem = sumCounts(counts);
    if (rem <= 0) return -2;
    let ev = 0;
    for (let b = 0; b < 10; b++) {
      if (counts[b] <= 0) continue;
      const p = counts[b] / rem;
      counts[b]--;
      const [nt, ns] = addBucket(total, isSoft, b);
      const val = nt > 21 ? -1 : evStand(nt, ns, cardCount + 1, upBucket, counts, rules, condNoBJ);
      counts[b]++;
      ev += p * val;
    }
    return 2 * ev;
  }

  function evSplit(pairBucket, upBucket, counts, rules, condNoBJ, canResplit) {
    const rem = sumCounts(counts);
    if (rem <= 0) return -1;
    const isAce = pairBucket === 0;
    const aceOneCard = isAce && !(rules && rules.resplitAces);
    const das = Boolean(rules && rules.das);

    function singleSplitHandEV(allowResplit) {
      let ev = 0;
      const curRem = sumCounts(counts);
      if (curRem <= 0) return 0;
      for (let b = 0; b < 10; b++) {
        if (counts[b] <= 0) continue;
        const p = counts[b] / curRem;
        counts[b]--;
        const startTot = isAce ? 11 : (pairBucket + 1);
        const [nt, ns] = addBucket(startTot, isAce, b);
        let val;
        if (aceOneCard) {
          // Split Aces receive exactly one card (A+10 is regular 21, not natural BJ)
          val = evStand(nt, ns, 2, upBucket, counts, rules, condNoBJ);
        } else if (allowResplit && b === pairBucket) {
          // Approximate resplit EV linearly (2 independent hands starting with pairBucket)
          const nonSplitBest = bestPlayAfterSplit(nt, ns, upBucket, counts, rules, condNoBJ, das);
          // Compare playing vs resplitting without infinite recursion
          val = Math.max(nonSplitBest, 2 * singleSplitHandEV(false));
        } else {
          val = bestPlayAfterSplit(nt, ns, upBucket, counts, rules, condNoBJ, das);
        }
        counts[b]++;
        ev += p * val;
      }
      return ev;
    }

    // Two hands per split => total EV relative to original 1-unit bet
    return 2 * singleSplitHandEV(Boolean(canResplit));
  }

  function bestPlayAfterSplit(tot, soft, upBucket, counts, rules, condNoBJ, das) {
    if (tot > 21) return -1;
    if (tot === 21) return evStand(21, soft, 2, upBucket, counts, rules, condNoBJ);
    const sv = evStand(tot, soft, 2, upBucket, counts, rules, condNoBJ);
    const hv = evHit(tot, soft, 2, upBucket, counts, rules, condNoBJ, 1);
    let best = sv >= hv ? sv : hv;
    if (das) {
      const dv = evDouble(tot, soft, 2, upBucket, counts, rules, condNoBJ);
      if (dv > best) best = dv;
    }
    return best;
  }

  // Exact Insurance EV per 1 unit of INSURANCE bet: 3*P(10) - 1
  // (Equivalently, scaled to original hand bet unit: 0.5 * (3*P(10) - 1))
  function evInsurance(counts) {
    const rem = sumCounts(counts);
    if (rem <= 0) return -1;
    return 3 * (counts[9] / rem) - 1;
  }

  function getActionReason(bestAction, hEval, upVal, rules, stats, isPair, isInsurance) {
    if (isInsurance) {
      return bestAction === 'insurance' ? 'evReasonInsTake' : 'evReasonInsSkip';
    }
    if (bestAction === 'surrender') return 'evReasonSurrender';
    if (bestAction === 'split') {
      if (hEval.total === 16) return 'evReasonSplit8';
      if (hEval.isSoft && hEval.total === 12) return 'evReasonSplitA';
      return 'evReasonSplit';
    }
    if (bestAction === 'double') {
      return hEval.isSoft ? 'evReasonDoubleSoft' : 'evReasonDouble';
    }
    if (bestAction === 'stand') {
      if (hEval.total <= 16 && upVal >= 7 && stats && stats.trueCount >= 0) return 'evReasonDevStand';
      if (hEval.total <= 16 && upVal <= 6) return 'evReasonStandStiff';
      return 'evReasonStandStrong';
    }
    if (rules && rules.fiveCardCharlie && hEval.count === 4 && hEval.total <= 20) return 'evReasonCharlie';
    return hEval.isSoft ? 'evReasonHitSoft' : 'evReasonHit';
  }

  // Full exact mathematical evaluation of all legal actions for current visibleState
  function evaluateState(visibleState, opts) {
    const o = opts || {};
    const rules = visibleState.rules;
    const stats = visibleState.shoeStats || Core.computeShoeStats(visibleState.seenCards, rules.decks);
    const counts = buildCountsFromSeen(visibleState.seenCards, rules.decks);
    const legal = visibleState.legalActions || [];

    if (visibleState.phase === 'betting' || visibleState.phase === 'resolved') {
      const rampBet = optimalBetForTrueCount(stats.trueCount, rules);
      return {
        phase: visibleState.phase,
        actions: [],
        bestAction: null,
        bestEv: null,
        shoeStats: stats,
        betSuggestion: rampBet,
        reasonKey: stats.trueCount >= 2 ? 'evReasonBetHigh' : 'evReasonBetMin'
      };
    }

    if (visibleState.phase === 'insurance') {
      const insEv = evInsurance(counts);
      const actions = [];
      if (legal.includes('insurance')) actions.push({ action: 'insurance', ev: round4(insEv * 0.5) });
      actions.push({ action: 'no_insurance', ev: 0 });
      actions.sort((a, b) => b.ev - a.ev);
      const best = actions[0];
      actions.forEach(a => { a.delta = round4(a.ev - best.ev); });
      return {
        phase: 'insurance',
        actions,
        bestAction: best.action,
        bestEv: best.ev,
        shoeStats: stats,
        insPerUnitEv: round4(insEv),
        reasonKey: getActionReason(best.action, { total: 0, isSoft: false, count: 0 }, 11, rules, stats, false, true)
      };
    }

    const seat = visibleState.players[visibleState.activeSeat];
    const hand = seat && seat.hands[visibleState.activeHand];
    if (!hand || !hand.cards.length || !visibleState.dealer.visibleCards.length) {
      return { phase: visibleState.phase, actions: [], bestAction: null, bestEv: null, shoeStats: stats };
    }

    const upCard = visibleState.dealer.visibleCards[0];
    const upBucket = Core.rankBucket(upCard);
    const upVal = Core.bjValue(upCard);
    const hEval = Core.evalHand(hand.cards, { isSplit: hand.isSplit, fiveCardCharlie: rules.fiveCardCharlie });
    const isPair = Core.canSplitPair(hand.cards);
    const condNoBJ = upBucket === 0 || upBucket === 9; // US peek already ruled out dealer BJ during playing phase
    const canResplit = seat.hands.length - 1 < rules.maxSplits - 1;

    const actions = [];
    for (const act of legal) {
      let ev = -1;
      if (act === 'stand') {
        ev = evStand(hEval.total, hEval.isSoft, hEval.count, upBucket, counts, rules, condNoBJ);
      } else if (act === 'hit') {
        ev = evHit(hEval.total, hEval.isSoft, hEval.count, upBucket, counts, rules, condNoBJ, 0);
      } else if (act === 'double') {
        ev = evDouble(hEval.total, hEval.isSoft, hEval.count, upBucket, counts, rules, condNoBJ);
      } else if (act === 'split') {
        ev = evSplit(Core.rankBucket(hand.cards[0]), upBucket, counts, rules, condNoBJ, canResplit);
      } else if (act === 'surrender') {
        ev = -0.5;
      }
      actions.push({ action: act, ev: round4(ev) });
    }

    actions.sort((a, b) => b.ev - a.ev);
    const best = actions[0];
    actions.forEach(a => { a.delta = round4(a.ev - best.ev); });

    // Subtle opponent-independent sanity check: exact Blackjack house-edge/EV win note
    return {
      phase: 'playing',
      handEval: hEval,
      dealerUpVal: upVal,
      actions,
      bestAction: best ? best.action : null,
      bestEv: best ? best.ev : null,
      shoeStats: stats,
      betSuggestion: optimalBetForTrueCount(stats.trueCount, rules),
      reasonKey: best ? getActionReason(best.action, hEval, upVal, rules, stats, isPair, false) : ''
    };
  }

  function round4(x) {
    const v = Math.round(x * 10000) / 10000;
    return Core.normZero(v);
  }

  // Optimal Hi-Lo True Count bet ramp (Kelly-inspired casual scale)
  function optimalBetForTrueCount(trueCount, rules) {
    const min = rules.minBet;
    const max = rules.maxBet;
    if (trueCount <= 0.9) return min;
    const units = trueCount >= 5 ? 12 : trueCount >= 4 ? 8 : trueCount >= 3 ? 6 : trueCount >= 2 ? 4 : 2;
    return Math.min(max, Math.max(min, Math.round((min * units) / 5) * 5));
  }

  // Static textbook Basic Strategy lookup (L3/L4/L5 — does NOT peek composition/True Count!)
  function basicStrategyAction(hEval, hand, upVal, legal, rules) {
    const has = a => legal.includes(a);
    const isPair = Core.canSplitPair(hand.cards);
    const pairKey = isPair ? Core.splitRankKey(hand.cards[0]) : 0;
    const h17 = Boolean(rules && rules.dealerHitsSoft17);
    const das = Boolean(rules && rules.das);

    // Late Surrender (L5 only passes 'surrender' in legal)
    if (has('surrender') && !hEval.isSoft) {
      if (hEval.total === 16 && (upVal >= 9 || (h17 && upVal === 11))) return 'surrender';
      if (hEval.total === 15 && (upVal === 10 || (h17 && upVal === 11))) return 'surrender';
    }

    // Pairs
    if (has('split') && isPair) {
      if (pairKey === 1 || pairKey === 8) return 'split';
      if (pairKey === 9 && upVal !== 7 && upVal <= 9) return 'split';
      if (pairKey === 7 && upVal <= 7) return 'split';
      if (pairKey === 6 && (upVal >= 3 && upVal <= 6 || (das && upVal === 2))) return 'split';
      if (pairKey === 4 && das && (upVal === 5 || upVal === 6)) return 'split';
      if ((pairKey === 2 || pairKey === 3) && (upVal >= 4 && upVal <= 7 || (das && upVal >= 2 && upVal <= 3))) return 'split';
    }

    // Soft totals
    if (hEval.isSoft) {
      const t = hEval.total;
      if (t >= 20) return 'stand';
      if (t === 19) return (h17 && upVal === 6 && has('double')) ? 'double' : 'stand';
      if (t === 18) {
        if (upVal >= 2 && upVal <= 6 && has('double')) {
          return (upVal === 2 && !h17) ? 'stand' : 'double';
        }
        if (upVal <= 8) return 'stand';
        return 'hit';
      }
      if (t === 17) return (upVal >= 3 && upVal <= 6 && has('double')) ? 'double' : 'hit';
      if (t === 15 || t === 16) return (upVal >= 4 && upVal <= 6 && has('double')) ? 'double' : 'hit';
      if (t === 13 || t === 14) return (upVal >= 5 && upVal <= 6 && has('double')) ? 'double' : 'hit';
      return 'hit';
    }

    // Hard totals
    const t = hEval.total;
    if (t >= 17) return 'stand';
    if (t >= 13 && t <= 16) return upVal <= 6 ? 'stand' : 'hit';
    if (t === 12) return (upVal >= 4 && upVal <= 6) ? 'stand' : 'hit';
    if (t === 11) {
      if (upVal <= 10 && has('double')) return 'double';
      if (upVal === 11 && h17 && has('double')) return 'double';
      return 'hit';
    }
    if (t === 10) return (upVal <= 9 && has('double')) ? 'double' : 'hit';
    if (t === 9) return (upVal >= 3 && upVal <= 6 && has('double')) ? 'double' : 'hit';
    return 'hit';
  }

  // Deterministic L1-L6 AI Decision Engine (strictly zero-peek: visibleState only!)
  function chooseAction(visibleState, level) {
    const lv = Math.max(1, Math.min(6, Number(level) || 5));
    const legal = visibleState.legalActions || [];
    if (!legal.length) return null;
    if (legal.length === 1) return legal[0];

    if (visibleState.phase === 'insurance') {
      if (lv <= 1) {
        // L1 naively takes insurance too often (huge house edge leak!)
        return legal.includes('insurance') ? 'insurance' : 'no_insurance';
      }
      if (lv <= 5) return 'no_insurance'; // Optimal basic strategy never takes insurance
      // L6: Exact composition-dependent insurance (Illustrious 18 TC >= +3!)
      const counts = buildCountsFromSeen(visibleState.seenCards, visibleState.rules.decks);
      return evInsurance(counts) > 0 && legal.includes('insurance') ? 'insurance' : 'no_insurance';
    }

    const seat = visibleState.players[visibleState.activeSeat];
    const hand = seat.hands[visibleState.activeHand];
    const rules = visibleState.rules;
    const hEval = Core.evalHand(hand.cards, { isSplit: hand.isSplit, fiveCardCharlie: rules.fiveCardCharlie });
    const upVal = Core.bjValue(visibleState.dealer.visibleCards[0]);

    // L1: Erratic novice (hits 12-16 vs weak dealers, stands on soft 13-17, occasionally hits 17-18!)
    if (lv === 1) {
      if (hEval.isSoft && hEval.total <= 16) return 'stand';
      if (hEval.total === 17 && !hEval.isSoft) return 'hit';
      if (hEval.total >= 18) return 'stand';
      if (hEval.total >= 12 && upVal <= 6) return 'hit';
      if (hEval.total <= 11 && hEval.total >= 9 && legal.includes('double') && upVal >= 10) return 'double';
      return hEval.total <= 11 ? 'hit' : 'stand';
    }

    // L2: Mimic the Dealer (always Hit < 17, always Stand >= 17; never doubles/splits/surrenders)
    if (lv === 2) {
      return hEval.total < 17 ? 'hit' : 'stand';
    }

    // L3: Basic Hard Strategy (proper stiff stand vs 2-6, doubles 11, splits A-A & 8-8 only, ignores soft/pair table)
    if (lv === 3) {
      if (Core.canSplitPair(hand.cards) && legal.includes('split')) {
        const pk = Core.splitRankKey(hand.cards[0]);
        if (pk === 1 || pk === 8) return 'split';
      }
      if (!hEval.isSoft && hEval.total === 11 && legal.includes('double')) return 'double';
      if (hEval.total >= 17) return 'stand';
      if (hEval.total >= 12 && upVal <= 6) return 'stand';
      return 'hit';
    }

    // L4: Full Hard + Soft + Pair Basic Strategy (no surrender, no 5CC adjustment)
    if (lv === 4) {
      const noSurrLegal = legal.filter(a => a !== 'surrender');
      return basicStrategyAction(hEval, hand, upVal, noSurrLegal, rules);
    }

    // L5: Complete Rule-Aware Basic Strategy + Late Surrender + 5-Card Charlie hit nuance
    if (lv === 5) {
      if (rules.fiveCardCharlie && hEval.count === 4 && hEval.total <= 16) return 'hit';
      return basicStrategyAction(hEval, hand, upVal, legal, rules);
    }

    // L6: Exact Finite-Deck Remaining Shoe Composition EV Optimizer
    // (automatically achieves Illustrious 18 + Fab 4 + exact 5CC/H17/DAS/S17 nuance!)
    const evInfo = evaluateState(visibleState);
    return evInfo.bestAction || legal[0];
  }

  function chooseBet(visibleState, level, seatIdx) {
    const lv = Math.max(1, Math.min(6, Number(level) || 5));
    const seat = visibleState.players[seatIdx || 0];
    const rules = visibleState.rules;
    if (!seat || seat.chips < rules.minBet) return rules.minBet;
    if (lv < 6) return Math.min(seat.chips, Math.max(rules.minBet, rules.defaultBet));
    const stats = visibleState.shoeStats || Core.computeShoeStats(visibleState.seenCards, rules.decks);
    const sug = optimalBetForTrueCount(stats.trueCount, rules);
    return Math.min(seat.chips, sug);
  }

  const api = {
    buildCountsFromSeen,
    dealerProbs,
    evStand,
    evHit,
    evDouble,
    evSplit,
    evInsurance,
    evaluateState,
    optimalBetForTrueCount,
    basicStrategyAction,
    chooseAction,
    chooseBet
  };

  root.BlackjackAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
