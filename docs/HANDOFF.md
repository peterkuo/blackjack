# 二十一點 (`blackjack`) 專案交接

## 目標與使用情境
- 撲克牌類家族第六款作品（全球最普及桌牌），提供 1～4 席對莊家二十一點（單機／同機傳玩／線上 P2P 混搭、AI Lv.1–Lv.6、Mental Poker SRA 多副牌靴加密與局後驗牌、精確有限牌靴 EV 評估「◎ 評估」、牌靴記牌與 Hi-Lo 真數趨勢頁、1/2/4/6/8 副牌／S17/H17／3:2/6:5／DAS／晚投降／保險／五張過關／切牌點全鏈路同步、10 題經典基本策略與偏差題庫、`BLACKJACK-RECORD v1` 匯出／貼上還原、18 語系與 `offline.html`）。

## 使用者已確認的偏好、專案例外及原因
- 使用者授權全自動實作 `C:\projects\webApp\blackjack`，完成全部測試與 6 道品質驗收後進行本機 Git 提交，並嘗試發布至 `peterkuo/blackjack`（GitHub Pages + 同步 `webApps`）；若遇 `gh repo create` HTTP 403 secondary rate limit，不重試卡死，保留完整本機 Git 提交並留下補發布指令。
- 專案例外：`p2p-net.js`（頻道前綴 `taione-bjk-`）排除於 `offline.html`；`offline.html` 保留 R042 `moreAppsLink` 單一白名單外連；錯誤逃生一律使用 `location.replace(location.href)`。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`qr.js`、`poker-cards.js`、`mental-poker.js`、`p2p-net.js`（前綴 `taione-bjk-`）。
- 遊戲核心與 UI：`blackjack-core.js`、`blackjack-ai.js`、`app.js`、`locales.js`、`style.css`、`index.html`。
- 基礎設施：`version.js`（`v002`）、`sw.js`、`site.js`（GoatCounter `/blackjack/`）、`download.js`、`versions.js`、`offline.html`。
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
- **v002（2026-12-26，依 `docs/REVIEW.md` Top 3 與關鍵 Bug 修繕）**：
  - 修復 `#newRoundBtn` 進行中重開吞籌碼漏洞（於 `blackjack-core.js` 新增 `abortRound()` 全額退還下注與保險金）。
  - 打通局間下注流與復盤死鎖：`resolved` 階段於 `.action-deck` 直接顯示籌碼調節列＋單鍵「下一局」（同步支援 Pass & Play 多席選座下注與 P2P Guest 下注同步），並將 `#roundResult` 改為不遮擋莊閒牌面的精簡中央橫幅。
  - 打通手機主畫面操作：新增 `<= 959px` 專屬頂部快捷列（`↶ 悔棋`／`↷ 前進`／`◎ 評估`／`↺ 新一局`／`☰ 模式`），補齊觸控熱區 `≥ 44×44px` 並改為兩排防誤觸按鈕網格（`投降` 獨立分隔）。
  - 首屏 80/20 減法與鍵盤流：1 席單人桌自動隱藏無效的 `#levelSelect`、移除重複的 `#dealerRulePill` 與 `？說明` 內重複外觀設定，新增桌機快捷鍵（`H/S/D/P/R/Enter/Space/Z/Y/E/?`）。
  - P2P／SRA 誠實化與補齊：移除 8 副牌 `312` 張截斷、將 SRA 證明 `bjk_proof` 廣播交由 Guest 端獨立 `verifyProofBundle` 驗牌、支援 2–4 席自動配座、接通 90 秒斷線重連窗口與跨端悔棋同意請求，並修復 `#modeDialog` 的 `pendingMode` 閉包、規則預設亮起同步與建房自動收合。
  - 驗證結果：`verify.mjs` 16/16、`test-differential.mjs`、`test-properties.mjs`、`test-mutation.mjs` 12/12、`test-crypto-p2p.mjs`、`test-e2e-edge.mjs`（含桌機／手機 0px 溢出與新增回歸斷言）、`stability-lint.mjs`（0 error / 0 warn）、`stability-smoke.mjs`（5/5 gates）全數 **PASS**。
- **QA 七點式靜態審查 ＋ 千局壓測（2026-12-26）**：
  - 新增 `tools/state-test.mjs`（串接 `../../webapp-kit/tools/shared-invariants.mjs`），固定 Seed 連跑 1,000 局涵蓋 `1D/2D/4D/6D/8D`、`S17/H17`、`3:2/6:5`、`DAS`、晚投降、保險、五張過關、1～4 席、`allFaceUp: true/false`、10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% 斷線重連 `controllerEpoch` 切換、每 5 步 JSON 序列化往返與資訊隔離／觀戰端脫敏、整數分幣籌碼與牌張守恆、每 100 局記憶體穩定檢查。
  - 最小局部 Diff 修復 10 項缺陷：
    1. `blackjack-core.js`：`dealRound` 改為全席籌碼預檢通過後才寫入 `history`/`roundNo`/扣款，消除多人開局中途失敗的部分扣款漏洞。
    2. `blackjack-core.js`：`normalizeRules`/`freeRebuy`/`setBet`/`dealRound` 補上 `Number.isFinite` 防 `NaN`/`Infinity` 穿透；晚投降結算改用 `roundChips(roundChips(h.bet / 2) - h.bet)` 保證分幣守恆。
    3. `blackjack-core.js`：補齊純 JSON `seq`/`controllerEpoch`/`lastReqIds`（於終局與合法性檢查前驗證冪等／亂序／控制權版本；`undo`/`redo` 單調遞增 `seq` 與 `controllerEpoch` 不回退）。
    4. `blackjack-core.js`：局中緊急重洗（1D 4 席可觸發）重置 `seenCards` 為當下可見桌面牌並補記 `shuffle`，且 `capLog` 限制 `state.log` 上限避免長期記憶體膨脹。
    5. `blackjack-core.js`：`allFaceUp === false` 時 `getVisibleState` 同步從 `seenCards` 移除他席蓋牌並重算 `shoeStats`。
    6. `p2p-net.js`：`filterSpectatorMessage` 補刪 `seed`/`history`/`future`/`log`/`roundDealtLog`/`roundActions`/`seenPrefix`/`lastReqIds`、`holeHidden` 清 `dealer.result`、`allFaceUp === false` 遮罩 `eval: null`，`close()` 清理 `heartbeatTimer` 與 `closeTimers`。
    7. `app.js`：P2P Host 對 `bjk_action`/`bjk_set_bet`/`bjk_handover_keys`/`bjk_undo_req` 強制查驗 `p2pSeatByPeer.get(fromPeer)`（禁信客端 `msg.seat`）並驗證 `bjk_undo_resp`；Guest 附帶 `reqId`/`seq`/`controllerEpoch` 與回合連點鎖並丟棄舊 `rs.seq`；`broadcastP2PState` 逐席過濾；`applyRemoteState` 設 `g.shoe = []`；滿席拒絕額外玩家 `room_full`。
    8. `app.js`：`scheduleAiTurn` 綁定 `controllerEpoch`/`seq`/`roundNo` 防舊計時器幽靈代打；重連／離席／90s 逾時接管／交棒一律取消舊計時器並遞增 `controllerEpoch` 與 `seq`。
    9. `app.js`：Guest/Spectator 封鎖並停用 `#newRoundBtn`/`#mNewRoundBtn`/`#rebuyBtn`/`handleRedoClick`，禁止對脫敏快照誤呼 `Core.abortRound()`/`Core.freeRebuy()`。
    10. `app.js`：新增集中式 `cleanup()`（綁定 `beforeunload` 與 `loadPuzzle`）、`undoReqDialog` 關閉清理，P2P 結算標題改取 `mySeat`。
  - `[KNOWN_BUGS_CANDIDATE]` P2P 房主必須以 `fromPeer` 綁定表驗席（禁信 `msg.seat`），且隱私／觀戰過濾除遮罩 `cards` 外須同步清除衍生 `eval` 與 `seenCards` 側通道。
  - `[KNOWN_BUGS_CANDIDATE]` 多人開局 `dealRound` 必須全席唯讀預檢籌碼通過後才允許推入 `history`、遞增 `roundNo` 或扣款，避免後席不足導致前席已扣款之半殘狀態。
  - 驗證結果：`node tools/state-test.mjs`（`PASS: [blackjack] 1000 games, 0 errors`）、`offline.mjs` 重建、`verify.mjs` 16/16、`stability-lint.mjs`（0 error / 0 warn）、`test-properties.mjs`、`test-differential.mjs`、`test-mutation.mjs` 12/12、`test-crypto-p2p.mjs`、`test-e2e-edge.mjs` 全數 **PASS**。
- **UI/Layout 規範對齊（2026-12-27，對齊 `POKER-GAME-SPEC.md` 最新修訂）**：
  - 桌機 `>= 960px` 改採 CSS Grid ＋ `.workspace { display: contents }`，將 `.topbar` 收進右側欄（`308px–344px`）最上方，左側牌桌頂部對齊並 100% 滿屏，並將 `@media (min-width: 960px)` 置於基礎樣式之後以自適應放大牌面（1280×800 實測莊家 `102px`／玩家 `118px`、`.pane-table` top `10px`、右側欄 `344px`、0px 溢出、無裁切）；手機 `<= 959px` 維持精簡頂列＋滿版牌桌＋4 分頁與 `0px` 水平溢出。
  - 多人桌座位與玩家標示對齊：2～4 席與 P2P 模式下統一以 `seatSelfFmt`（18 語系同步補齊 `seatYou`／`seatPlayer`／`seatAi`／`seatSelfFmt`）於牌桌座位、計分板、對局紀錄、結算明細與 `#selfSummary` 標示如「玩家 1（你）」／`Player 1 (You)`（P2P 客端 `#selfSummary` 同步改顯示 `mySeat`）。
  - 消滅偽按鈕與補齊結算關閉鍵：`#evalStatusTag` 由 `<span>` 改為可點擊切換的 `<button aria-pressed>`（同步切換評估開關與文字／UI）；`#roundResult` 補上右上角低調 `×` 關閉鈕（`#resultCloseBtn`，支援 RTL 鏡像與手機 `44×44px` 觸控尺寸）方便關閉檢視殘餘牌面。
  - `.pcard-svg` 設 `pointer-events: none` 防裝飾牌圖攔截點擊。
  - 驗證結果：`node tools/offline.mjs`、`verify.mjs` 16/16、`stability-lint.mjs`（0 error / 0 warn）、`test-e2e-edge.mjs`（含桌機 1280×800 左側頂對齊與放大牌面、4 席標籤一致性、`#evalStatusTag` 點擊切換、`#resultCloseBtn` 關閉與 hit-test、桌機按鈕無遮擋、`de`/`ar` 0px 溢出、手機 390×844 0px 溢出、P2P 雙分頁 SRA 與 `offline.html` `file://`）全數 **PASS**。
- **Wave 2 撲克家族對齊（2026-12-27，`v004`）**：`R163` 綠絨桌校準護眼配色（6 色票＋自訂調色盤＋深色面板／評估／結算／警示 token 化、持久化、18 語系）、`☰ 模式`「連線大廳」標題與去工程腔文案、`#language` 移入 `？`（R100）、`#helpDialog` 移至首個 `<dialog>`（R168）、桌機可拖拉側欄 `#paneResizer` 與 `@container sidepane` 元件同步放大、`R105`/`R154`（`[hidden]` 限 `@media screen`、`#appToast` 預設 `display:none` 錨定頂部安全區）與 `t()` 安全 fallback（R095）。
- 待實機人工驗證：iPhone Safari / Android Chrome 主畫面安裝與頂端安全區清晰度、跨 NAT 公網 WebRTC 連線。

## v005 回歸檢查

切桌時撤銷單人 AI，防止舊局干預新局。R252 檢查局面與控制權，保留正常單人回合。

## 2026-12-29 · wave2 BLACKJACK-P1-001

單人以本桌局號保存入帳前的戰績。撤回局末會恢復前值，重做或改打只記一次。 Chrome 桌機及手機尺寸離線檔、專案測試 16 項通過，靜態檢查無新增錯誤或警告。v006 僅本機預覽，未提交、未發布。

## T5 靜態回測 · v006

已處理 moreapps-id-nonstandard。Chrome 網頁與離線版、專案測試 16 項及 strict 通過。沿用本機候選，未提交、未發布。
