# Blackjack

Live site: https://peterkuo.github.io/blackjack/

Public Web App Directory: https://peterkuo.github.io/webApps/

A free, zero-dependency, pure-SVG **Blackjack** web app (1–4 seats vs dealer) built for casual entertainment with **100% virtual chips only** (one-click free rebuy when depleted; no real money, deposits, or gambling).

## Features
- **1–4 Player Seats vs Dealer**: Play solo, add 1–3 AI teammates (Lv.1–Lv.6), share the screen in Pass & Play (with optional fullscreen anti-peek curtain), or play online via zero-trust P2P.
- **Complete Casino Rule Core**: Soft/hard Ace scoring, natural Blackjack (3:2 default or 6:5), Hit, Stand, Double Down (with DAS toggle), Split (up to 3 splits, split-Ace rules), Late Surrender, Insurance / Even Money vs dealer Ace, optional 5-Card Charlie, and cut-card shoe penetration auto-reshuffle.
- **Variant Rules Synced End-to-End**: Choose `1 / 2 / 4 / 6 / 8` decks, `S17` vs `H17`, `3:2` vs `6:5`, `DAS`, `Late Surrender`, `Insurance`, `5-Card Charlie`, `Resplit Aces`, and penetration depth inside `☰ Mode`. All variants sync automatically into records, share links, puzzles, P2P rooms, and AI.
- **Human-Ceiling AI (Lv.1–Lv.6) & Exact EV Engine**: Strictly zero-peek (`visibleState` only). Finite-deck remaining-shoe DP computes exact expected value (`EV`) for every legal action (automatically capturing S17/H17 flips, 5-Card Charlie bonuses, and Illustrious 18 / Fab 4 True Count deviations). L6 also applies optimal Hi-Lo True Count bet ramping. Calibrated with duplicate same-shoe testing (`tools/calibrate-levels.mjs`).
- **Live Evaluation (`◎ Eval`) & Shoe Tracker (`記牌`)**: Inspect exact EV & diff for every legal action, plain-language rationale, Hi-Lo Running Count / True Count, remaining A–K card count bars, cut-card penetration bar, and True Count sparkline.
- **Online P2P & Mental Poker (SRA)**: Native WebRTC (PeerJS Cloud signaling, zero CDN JS) with 4-character room codes, QR `<svg>`, up to 8 read-only spectators (strictly redacted dealer hole card and shoe), 257-bit safe-prime $Q_p$ SRA commutative shoe encryption with progressive dealing and post-round proof verification, 90s reconnect window, graceful key handover to AI on voluntary leave, and transparent host-delegated AI badge.
- **Records & 10 Classic Puzzles**: `BLACKJACK-RECORD v1` export/download `.txt` and manual paste-to-restore (`#ioDialog`), plus **10 classic basic strategy, rule-flip, Illustrious 18, and 5-Card Charlie puzzles** shareable by URL & QR.
- **Undo / Forward**: Instant unconditional undo vs AI; request → accept/decline between human players.
- **Responsive Design**: Single-page dual-pane desktop layout (`1280×800`) and full-viewport mobile table (`390×844`) with 4 bottom tabs (`Table / Tracker / Record / Eval`), 4 eye-care felt themes, and 4-color suit toggle.
- **18 Languages & Offline HTML**: Runs fully offline after first visit or via the portable downloadable `offline.html` (`Ctrl+S` / `⌘S`; online P2P excluded from the offline file).

## Add to Home Screen
- **iPhone / iPad (Safari)**: Tap Share → Add to Home Screen → Add.
- **Android (Chrome)**: Open the `⋮` menu → Install or Add to Home screen.

## Privacy & Analytics
Online page views on the official GitHub Pages origin are counted once per visible visit via GoatCounter with fixed path `/blackjack/` (no URL query params, room codes, cards, or inputs sent; disabled on `localhost`, `file://`, and `offline.html`). All gameplay stats and preferences stay strictly in local browser storage.

## Development & Verification
```sh
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 60
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

## License
I write under the pen name TaiOne, which sounds like Taiwan. Copyright © 2026 TaiOne. Released under the [MIT License](./LICENSE).
