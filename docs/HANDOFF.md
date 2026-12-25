# 二十一點 (`blackjack`) 專案交接

## 目標與使用情境
- 撲克牌類家族第六款作品（全球最普及桌牌），提供 1～4 席對莊家二十一點（單機／同機傳玩／線上 P2P 混搭、AI Lv.1–Lv.6、Mental Poker SRA 多副牌靴加密與局後驗牌、精確有限牌靴 EV 評估「◎ 評估」、牌靴記牌與 Hi-Lo 真數趨勢頁、1/2/4/6/8 副牌／S17/H17／3:2/6:5／DAS／晚投降／保險／五張過關／切牌點全鏈路同步、10 題經典基本策略與偏差題庫、`BLACKJACK-RECORD v1` 匯出／貼上還原、18 語系與 `offline.html`）。

## 使用者已確認的偏好、專案例外及原因
- 使用者授權全自動實作 `C:\projects\webApp\blackjack`，完成全部測試與 6 道品質驗收後進行本機 Git 提交，並嘗試發布至 `peterkuo/blackjack`（GitHub Pages + 同步 `webApps`）；若遇 `gh repo create` HTTP 403 secondary rate limit，不重試卡死，保留完整本機 Git 提交並留下補發布指令。
- 專案例外：`p2p-net.js`（頻道前綴 `taione-bjk-`）排除於 `offline.html`；`offline.html` 保留 R042 `moreAppsLink` 單一白名單外連；錯誤逃生一律使用 `location.replace(location.href)`。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`qr.js`、`poker-cards.js`、`mental-poker.js`、`p2p-net.js`（前綴 `taione-bjk-`）。
- 遊戲核心與 UI：`blackjack-core.js`、`blackjack-ai.js`、`app.js`、`locales.js`、`style.css`、`index.html`。
- 基礎設施：`version.js`（`v001`）、`sw.js`、`site.js`（GoatCounter `/blackjack/`）、`download.js`、`versions.js`、`offline.html`。
- 資料保存：瀏覽器儲存鍵 `blackjack:state:v1`（`schemaVersion: 1`，`try/catch` 安全包裝，單／多人累計戰績分離保存）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產生 `offline.html`，內含完整 MIT License 全文、18 語系與純 SVG 牌面，零外部資源。
- 全部素材（SVG 牌面、PNG 圖示 `tools/gen-icons.mjs`、QR、加密、AI）均為自製零依賴程式碼，MIT License（Copyright © 2026 TaiOne）。

## 本機預覽、測試、建置及發布指令
```powershell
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

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 預計儲存庫：`peterkuo/blackjack`（公開，分支 `main`，Pages 來源 `main` / `/`）
- 預計正式網址：`https://peterkuo.github.io/blackjack/`
- **目前狀態（2026-12-25）**：
  - ✅ 本機 Git 提交完成（分支 `main`，首筆提交 `2838cf4c72983c32f88bbf3ee619a656279c0325`，工作區乾淨）。
  - ⏸ **遠端建倉與 Pages 暫緩（待冷卻後補推）**：單次執行 `gh repo create peterkuo/blackjack --public --source=. --remote=origin` 遭遇 GitHub 短時間建倉速率限制（`GraphQL: You have created too many repositories, too quickly. Please try again later.`），依指示不重試，交由總控窗口冷卻後統一補推。
  - **一鍵補發布指令**（於 `C:\projects\webApp\blackjack` 執行）：
    ```powershell
    Set-Location C:\projects\webApp\blackjack
    gh repo create peterkuo/blackjack --public --source=. --remote=origin --description "Free casual 1-4 seat Blackjack with exact EV engine, Hi-Lo card tracker, calibrated Lv.1-6 AI, 10 classic strategy puzzles, zero-trust Mental Poker P2P, and offline HTML."
    git push -u origin main
    gh api -X POST repos/peterkuo/blackjack/pages -f "source[branch]=main" -f "source[path]=/"
    node tools/smoke.mjs --url https://peterkuo.github.io/blackjack/
    ```
  - 公開清單 `webApps` 同步：待上述正式站部署回傳 HTTP 200 後執行（於 `C:\projects\webApp`）：
    ```powershell
    node .\webapp-kit\tools\publish-app.mjs blackjack --sync
    ```

## 已測項目與結果、實機待測項目
- 全部 6 道品質驗收與 `verify.mjs` 16/16 **PASS**（詳見 `AUDIT_REPORT.md`）。
- 本機 E2E 涵蓋：桌機 `1280×800` 雙欄 0px 溢出、手機 `390×844` 4 分頁 0px 溢出、QR `<svg>` `176×176`、`◎ 評估` 精確 EV、Undo/前進、`#ioDialog` 匯出與貼上還原、同機防偷窺遮罩、雙分頁 P2P + SRA 驗牌通過、`file://` `offline.html` 啟動正常、0 Errors。
- 待實機人工驗證：iPhone Safari / Android Chrome 主畫面安裝與頂端安全區清晰度、跨 NAT 公網 WebRTC 連線。
