# Blackjack (`blackjack`) v001 — 6 道品質驗收報告（AUDIT_REPORT）

> 驗收日期：2026-12-25
> 版本：`v001`（`by TaiOne`）｜授權：MIT License｜定性：100% 純虛擬籌碼休閒娛樂

## 6 道強制品質驗收總表

| 關卡 | 測試腳本 | 結果 | 關鍵量化指標 |
| --- | --- | --- | --- |
| **Gate 1：獨立 Reference Model 差分測試** | `tools/test-differential.mjs` | **PASS** | 2,500 局 / 6,179 手（涵蓋 1/2/4/6/8 副牌、1–4 席、S17/H17、3:2/6:5、DAS/NDAS、LS、保險、5-Card Charlie、resplitAces）；splits=179、doubles=1,540、surrenders=985、insurance=211、5cc=8；籌碼守恆與無 `-0` 100% 一致 |
| **Gate 2：Property-Based 不變量與視野隔離** | `tools/test-properties.mjs` | **PASS** | 1/2/4/6/8 副牌牌靴守恆 OK、Undo/Redo 嚴格對稱 OK、終局鎖定 OK、77 次隱藏莊家暗牌／未發牌靴突變零洩漏 OK、10 題牌譜匯出匯入 100% 往返一致、同機傳玩隱藏席位 OK |
| **Gate 3：AI 分級校準與戰術回歸** | `tools/calibrate-levels.mjs --deals 60` | **PASS** | 60 組 Duplicate 同靴 × 25 手，L1–L6 嚴格單調遞增（`L1 -0.10770 < L2 -0.03567 < L3 -0.01476 < L4 -0.00105 < L5 -0.00044 < L6 0.00000`），0% 非法動作，L1–L5 P95 ≤ 0.01ms、L6 P95 = 3.18ms，10/10 經典題庫全數命中最佳動作 |
| **Gate 4：隔離環境定向 Mutation Testing** | `tools/test-mutation.mjs` | **PASS** | 12/12 P0/P1 變異體 **100% KILLED**（分牌誤判 BJ、H17 忽略、6:5 誤付 3:2、DAS 失效、投降退全額、保險誤付 1:1、暗牌洩漏至 seenCards、visibleState 洩漏暗牌、Hi-Lo 反號、5CC 失效、分 A 可補牌、雙 A 爆牌） |
| **Gate 5：Mental Poker SRA 與 P2P 對抗** | `tools/test-crypto-p2p.mjs` | **PASS** | 257-bit $Q_p$ SRA 支援 1D(52)=147ms、2D(104)=283ms、6D(312)=858ms、8D(416)=1187ms；5/5 竄改攻擊全部偵測；主動離開交接解密金鑰一致；觀戰紅隊過濾莊家暗牌／牌靴／私密金鑰；重複 `msgId` 防重放 OK；前綴 `taione-bjk-` |
| **Gate 6a：靜態與 `webapp-kit` 合規** | `node --test tools/verify.mjs` | **PASS** | 16/16 PASS（18 語系完整與首選語言退回英文、0 重複 ID、無 `重做`/`讓子`/`location.reload`/外部 CDN、`offline.html` 完整性與 MIT 全文、`sw.js`/`preview.mjs` 放行、GoatCounter `/blackjack/` 隱私隔離、R042 白名單、`QrEncode` 正確呼叫、JS 語法全過） |
| **Gate 6b：無頭 Edge 雙視窗＋雙分頁 P2P E2E** | `tools/test-e2e-edge.mjs` | **PASS** | 桌機 `1280×800` 雙欄 0px 溢出、手機 `390×844` 4 分頁（牌桌/記牌/紀錄/評估）0px 溢出、`◎ 評估` 顯示精確 `-0.5000` EV、分享 QR `<svg>` `176×176` 可見、Undo/前進與 `#ioDialog` 貼上還原 OK、同機防偷窺遮罩 OK、雙分頁 `BroadcastChannel` P2P + SRA 驗牌通過、`file://` `offline.html` 正常啟動、**0 Console/Page Errors** |

## 撲克家族 10 項憲法核對清單
1. ✅ **靈活混搭補位**：1～4 席對莊家，真人不足可補 AI Lv.1–Lv.6（單機／同機／線上 P2P 混搭）。
2. ✅ **悔棋鐵律與統一用語**：單人對電腦無條件同意悔棋；真人之間採請求→接受／拒絕；按鈕為 `↶ 悔棋 │ ↷ 前進`（無「重做」）。
3. ✅ **Mental Poker SRA 加密**：257-bit $Q_p$ 可交換加密，支援可變 `deckSize = 52 * decks`（1～8 副牌靴），Mode B 逐張發牌＋莊家暗牌鎖定至全場行動完畢才揭露＋局後驗牌。
4. ✅ **人類天花板 AI＋零偷窺＋L1–L6 校準**：嚴格只讀 `visibleState`，L6 以精確有限牌靴 DP 達 0.00000 EV 損失，並搭配 Hi-Lo 真數下注尺度。
5. ✅ **即時輔助評估（「◎ 評估」）**：顯示每個合法動作精確數學 EV、差值、白話原因、Hi-Lo 流水／真數與建議下注；多人支援關閉／全員／僅第 1 席（無「讓子」）。
6. ✅ **變體規則選項化＋全鏈路同步**：1/2/4/6/8 副牌、S17/H17、3:2/6:5、DAS、晚投降、保險、五張過關、允許分 A 再分與切牌深度；同步編入牌譜、分享連結、題庫、P2P 與 AI。
7. ✅ **完整牌譜、復盤與 10 題經典題庫**：`BLACKJACK-RECORD v1` 匯出／下載 `.txt` 與手動貼上還原；10 題涵蓋基本策略、規則反轉（11 vs A H17）、Illustrious 18（TC +4.5）與五張過關。
8. ✅ **桌機單頁雙欄＋手機滿版 4 輕分頁＋同機防偷窺**：0px 水平溢出，支援 `allFaceUp` 全明牌切換與防偷窺遮罩。
9. ✅ **純 SVG 牌面＋四色花色＋護眼桌布＋多局累計戰績＋記牌頁**：記牌頁含 A–K 剩餘長條圖、切牌進度條、Hi-Lo 指標與真數趨勢折線圖。
10. ✅ **純休閒免費娛樂定性**：100% 虛擬籌碼、歸零一鍵免費補充（Rebuy）、零真錢／儲值／賭博導流。
