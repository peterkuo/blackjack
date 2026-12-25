// Gate 5: Mental Poker SRA Multi-Deck Shoe + P2P Adversarial Verification
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const Core = require('../blackjack-core.js');
const P2P = require('../p2p-net.js');

// 1. Variable deckSize SRA roundtrip (1D=52, 2D=104, 6D=312, 8D=416) + Mode B progressive flip
for (const decks of [1, 2, 6, 8]) {
  const deckSize = decks * 52;
  const t0 = Date.now();
  const sess = MP.runFullProtocol(['host', 'guest'], { deckSize, handSize: 0 });
  const flipped = [];
  for (let i = 0; i < 12; i++) flipped.push(Core.stdCard(sess.flipNextPublicCard().card));
  assert.equal(flipped.length, 12);
  assert.ok(flipped.every(c => Number.isInteger(c) && c >= 0 && c <= 51));
  const proof = sess.buildProofBundle();
  const res = MP.verifyProofBundle(proof);
  assert.equal(res.ok, true, `SRA proof failed for ${decks}D: ${res.errors.join(', ')}`);
  assert.equal(res.deckOrder.length, deckSize);
  console.log(`  SRA ${decks}D (${deckSize} cards): ok=true (${Date.now() - t0}ms)`);
}

// 2. Adversarial tamper detection (5 attacks)
{
  const sess = MP.runFullProtocol(['p0', 'p1', 'p2'], { deckSize: 52, handSize: 0 });
  const baseProof = sess.buildProofBundle();
  assert.equal(MP.verifyProofBundle(baseProof).ok, true);

  // Attack A: Swap prime modulus
  const a = structuredClone(baseProof);
  a.primeHex = '1be04282bd43c7f350430c9fedc696adf1315d97720b144c2bb20f91a35d3aacd';
  assert.equal(MP.verifyProofBundle(a).ok, false);

  // Attack B: Tamper shuffle deck card
  const b = structuredClone(baseProof);
  b.shuffleTranscript[1][0] = b.shuffleTranscript[1][1];
  assert.equal(MP.verifyProofBundle(b).ok, false);

  // Attack C: Tamper relock slot
  const c = structuredClone(baseProof);
  const tmp = c.relockTranscript[1][0];
  c.relockTranscript[1][0] = c.relockTranscript[1][1];
  c.relockTranscript[1][1] = tmp;
  assert.equal(MP.verifyProofBundle(c).ok, false);

  // Attack D: Corrupt single-card key
  const d = structuredClone(baseProof);
  d.participants[0].cardKeys[0].d = '12345';
  assert.equal(MP.verifyProofBundle(d).ok, false);

  // Attack E: Alter initial deck encoding
  const e = structuredClone(baseProof);
  e.initialDeck[0] = '99';
  assert.equal(MP.verifyProofBundle(e).ok, false);
}

// 3. Key handover on voluntary leave (exportRemainingKeys -> importSeatKeys)
{
  const p0 = MP.createParticipantState('p0', 52);
  const p1 = MP.createParticipantState('p1', 52);
  let deck = MP.encodeCardDeck(52);
  deck = MP.shuffleAndLock(p0, deck);
  deck = MP.shuffleAndLock(p1, deck);
  deck = MP.unlockAndRelockEach(p0, deck);
  deck = MP.unlockAndRelockEach(p1, deck);

  const bundle = MP.exportRemainingKeys(p1, [0, 1, 2, 3]);
  const aiProxy = MP.createParticipantState('ai-takeover', 52);
  MP.importSeatKeys(aiProxy, bundle);

  const lookup = MP.buildCardLookup(52);
  const cOrig = MP.unsealSlotCard(deck, 2, [p0.cardKeys[2].d, p1.cardKeys[2].d], lookup);
  const cProxy = MP.unsealSlotCard(deck, 2, [p0.cardKeys[2].d, aiProxy.cardKeys[2].d], lookup);
  assert.equal(cProxy, cOrig, 'Key handover must decrypt identical card!');
}

// 4. Spectator redaction (NEVER leaks dealer hole card, shoe, or private SRA keys)
{
  assert.equal(P2P.PEER_PREFIX, 'taione-bjk-');
  assert.equal(P2P.MAX_SPECTATORS, 8);
  assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);

  assert.equal(P2P.filterSpectatorMessage({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
  assert.equal(P2P.filterSpectatorMessage({ type: 'mp_key_handover', keys: {} }), null);
  assert.equal(P2P.filterSpectatorMessage({ type: 'bjk_dealer_secret', hole: 9 }), null);

  const leakedState = {
    type: 'bjk_state',
    state: {
      phase: 'playing',
      shoe: [1, 2, 3],
      dealer: { cards: [9, 48], holeCard: 48, holeHidden: true },
      players: [{ hands: [{ cards: [0, 5] }] }],
      rules: { allFaceUp: true }
    }
  };
  const safe = P2P.filterSpectatorMessage(leakedState);
  assert.equal(safe.state.shoe, undefined);
  assert.equal(safe.state.dealer.holeCard, undefined);
  assert.deepEqual(safe.state.dealer.cards, [9, null]);

  // Also test replay / duplicate msgId rejection
  const tr = new P2P.PeerTransport({ mode: 'local', roomCode: 'BJ01', isHost: true });
  assert.equal(tr._markSeen({ msgId: 'dup-1' }), true);
  assert.equal(tr._markSeen({ msgId: 'dup-1' }), false);
  tr.close();
}

console.log('PASS crypto-p2p: sra-1D/2D/6D/8D=OK, tampers=5/5-caught, key-handover=OK, spectator-redaction=OK, replay-guard=OK, prefix=taione-bjk-');
