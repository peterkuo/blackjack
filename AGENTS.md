# Blackjack (`blackjack`) 專案規範

- 撲克牌類家族第六款作品，遵守 [webapp-kit 共用規範](../webapp-kit/AGENTS.md)、[撲克牌類共通規範](../webapp-kit/docs/POKER-GAME-SPEC.md) 與 [撲克家族共享知識庫](../webapp-kit/docs/KNOWLEDGE-POKER.md)。
- 專案例外與實作約定：
  - `p2p-net.js`（頻道前綴 `taione-bjk-`）排除於 `offline.html`，離線單檔支援單機／同機傳玩／記牌／評估／題庫／牌譜還原。
  - `offline.html` 保留 R042 `moreAppsLink`（`https://peterkuo.github.io/webApps/`）單一白名單外連，僅點擊另開分頁。
  - 錯誤逃生與更新重載一律使用 `location.replace(location.href)`，連註解亦禁用 `location.reload`。
  - 零賭博邊界：100% 純虛擬籌碼，歸零一鍵免費補充（Rebuy）。
  - 統一用語：`↶ 悔棋 │ ↷ 前進`（禁用「重做」）、電腦輔助（禁用「讓子」）。
- 驗證指令：
  - `node tools/prepare-preview.mjs`
  - `node --test tools/verify.mjs`
  - `node tools/test-differential.mjs`
  - `node tools/test-properties.mjs`
  - `node tools/calibrate-levels.mjs --deals 60`
  - `node tools/test-mutation.mjs`
  - `node tools/test-crypto-p2p.mjs`
  - `node tools/test-e2e-edge.mjs`
