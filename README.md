# Hibi for Chrome

Hibi in Chrome's side panel: hand repetitive web chores to Hibi on any site, with your approval before anything is submitted.

- **One quick setup.** The extension asks for no website access at install. The first time you use Hibi on a site, one Chrome prompt lets it work on websites (optional host permissions), so there is no step per site after that. Turn Hibi off for any site from the panel; that site goes on a list Hibi checks before every action.
- **One conversation per window.** The chat carries on when you switch tabs, move to another website or close and reopen the panel, until you start a new one (+). Hibi can open, switch to and read other tabs, on any website it may work on, to look something up mid-task; approval cards name the site they act on. It is kept in Chrome's session storage, so it is gone when Chrome quits.
- **Reads, clicks and types for you.** Menus, tabs, search, filters, typing and paging run without asking at each step.
- **Asks before it submits.** A save, send, pay or delete is filled in and then waits for your Approve.
- **Never on sign-in pages.** Sign-in, sign-up and robot-check pages are yours. Hibi never reads or types passwords, card numbers or one-time codes.
- **Talk instead of typing**, like Claude in Chrome. Two buttons sit in the message box. *Dictate* (mic) writes what you say into the box and keeps listening through pauses until you click it again or press Send; nothing is sent by itself. *Talk to Hibi* (waveform) is a spoken conversation: when you stop talking for a moment, Hibi gets what you said, reads its reply out loud, and listens again until you end it. Approvals still need a click. The speech language follows Chrome's language; the small arrow next to the mic picks another one. Speech uses Chrome's own recognition and voices. A side panel can't show Chrome's microphone prompt, so the first time Hibi opens `mic.html` in a tab to ask once.
- **Continue on your phone.** The phone button shows a QR code that works once, for one phone, for 10 minutes. The phone that scans it asks to connect, and sees nothing until you press Allow in the panel. Then it follows the task and can send instructions, approvals, Stop, and dictation that Hibi types into the field you clicked here (never submitted). The work keeps running in this browser; while the panel is closed, the phone shows Hibi as paused. Either side can disconnect at any time. Updates arrive over Hibira Realtime (content-free notifications), with polling as the fallback.
- **Plain pricing.** 50 free points a month with a Hibira account. Most requests take 1 point.

## Develop

```bash
npm install
npm run build          # dist/, talks to https://hibira.io
npm run typecheck
npm test               # unit tests (the core has its own in pusher-server)
```

Load `dist/` at `chrome://extensions` with Developer mode on (Load unpacked).

### Local demo

A made-up shop admin and a scripted stand-in for the Hibira API, for development and store screenshots. It never touches production.

```bash
HIBIRA_BASE=http://localhost:5174 HIBIRA_DEMO=1 npm run build
node demo/server.mjs &
node e2e/run.cjs                    # LANG_TAG=zh-TW SCHEME=dark for other variants
python3 scripts/stitch.py           # 1280×800 store screenshots in e2e/shots/store
```

The demo build adds the `tabs` permission and grants `northwind.example` up front, since an automated run can't click the toolbar button or accept Chrome's permission prompt. Store builds never include either.

### Real input

When the text of a page is not enough, Hibi can take a screenshot of the task's tab (`screenshot`, then `ref_at` for the ref of something in it). `src/content/cover.ts` first hides secret fields and private areas in every frame; `ExtensionPage.screen` throws the picture away unless every frame confirms, after it was taken, that they were hidden. `node e2e/frames.cjs` checks this, and reading embedded pages, on real pages.

Like Claude in Chrome, Hibi types, clicks, hovers and presses keys with Chrome's real input (`src/chrome/realInput.ts`, the debugger protocol's Input domain), so pages get trusted events. It attaches only to the task's tab, after the usual site check, and detaches after 20 seconds without input. The content script aims first (`aim` in `src/content/main.ts`): if something covers the element, or the element is not a text box, or Chrome can't attach (DevTools open) or the person cancelled Chrome's debugging bar, the same action runs the scripted way. `REAL=1 node e2e/social/agent.cjs` checks that every post's text and Post click came from real input.

### Social posting test

`e2e/social/` has four made-up social sites, each on the editor library its real composer uses: X (Draft.js), LinkedIn (Quill), Facebook (Lexical) and Bluesky (TipTap/ProseMirror). `npm run e2e:editors` checks Hibi's own typing and clicking on them with no model: the text arrives once with its line breaks, Post turns on, and the approval card shows the text. `e2e/social/agent.cjs` runs the whole extension on a real model (pusher-server `cmd/secretary-local`, with AWS credentials that may call Bedrock) and asks it to post one text on all four. Each site also has a photo button like the real one (LinkedIn's file field only appears after "Add media", Bluesky takes pasted pictures), so `PICTURE=file.png` with an ask that names the file checks that every post carries the picture.

```bash
node e2e/social/server.mjs &                 # the four sites on :5180
npm run e2e:editors
# The whole task on a real model:
(cd ../pusher-server && go run ./cmd/secretary-local) &
DEMO_TURN_URL=http://127.0.0.1:8099/secretary/v1/turn node demo/server.mjs &
npm run build:social && node e2e/social/agent.cjs
PICTURE=launch.png ASK="Post this with launch.png from my folder on X, LinkedIn, Facebook and Bluesky: ..." node e2e/social/agent.cjs
```

## Layout

| Path | What it is |
|------|------------|
| `vendor/` | The Secretary core from pusher-server (agent loop, page tools, policy), copied by `scripts/sync-core.sh`; `vendor/SOURCE` names the commit. Change it in pusher-server, not here. |
| `src/content/` | The content script: hosts the core's `LocalPage`, injected only into sites the person turned on |
| `src/chrome/` | `ExtensionPage` (the core's `PageAdapter` over the content script), tab tools (`tabTools.ts`: list, open, switch and close tabs, on any website Hibi may work on), the window's conversation (`conversation.ts`), sign-in, per-site permissions |
| `src/panel/` | The side panel |
| `public/` | Manifest, panel HTML/CSS, icons, `_locales` |
| `store/` | Chrome Web Store listing copy and privacy answers |
| `PRIVACY.md` | Permissions, what leaves the browser, and the threat model |

## Sign-in

"Sign in with Hibira" (OAuth 2.0 + PKCE, `scope=email`) through `chrome.identity.launchWebAuthFlow`. hibira.io treats the extension as a first-party client, so there is no consent page: the person only signs in to hibira.io, in Chrome's own window. The code is traded for a single-use sign-in token, then for a 30-day session on the person's own Hibi workspace (`POST /secretary/v1/extension/session`). Sign-in runs on hibira.io; Hibi's API is on api.hibira.io (`HIBIRA_API`, which follows `HIBIRA_BASE` in local builds; hibira.io keeps answering it for older builds). On pusher-server, set `SECRETARY_EXTENSION_IDS` to the store item's ID.

## Release

Bump `version` in `package.json` and `public/manifest.json`, then publish a GitHub Release `vX.Y.Z`. CI attaches `hibi-extension-X.Y.Z.zip` to the release, then `webstore.yml` uploads it to the Chrome Web Store and submits it for review (Chrome Web Store API v2, signed in with Workload Identity Federation as a service account linked in the Developer Dashboard, so no secret is stored; its IDs are in the workflow, and `scripts/setup-webstore-gcp.sh` made the Google Cloud side). Run `webstore` by hand to upload an existing release.

## 中文摘要

Hibi 的 Chrome 擴充功能：在側邊欄把重複的網頁雜事交給 Hibi。安裝時不要求任何網站權限，第一次在網站上使用時 Chrome 問一次（之後所有網站都能用，可單獨關掉某個網站）；輸入框裡有兩個語音按鈕（跟 Claude in Chrome 一樣）：「聽寫」把說的話寫進輸入框，停頓也繼續聽，按一下或送出才停，不會自己送出；「跟 Hibi 對話」說完停一下就送出，Hibi 會把回覆念出來再繼續聽，核准仍要點按；說話語言跟 Chrome 一樣，可用麥克風旁的箭頭改；可以掃 QR 碼用手機繼續（一次性、需在電腦上允許，電腦關掉面板時手機顯示暫停）；一般操作（選單、分頁、搜尋、篩選、輸入、換頁）直接執行，送出、儲存、付款、刪除會先填好再等使用者同意；登入、註冊、機器人驗證頁完全不碰，也不讀寫密碼、卡號、驗證碼。每個視窗一段對話，切分頁、換網站、關掉再開面板都會接著聊，按 + 開新對話；任務中 Hibi 可以開新分頁、切到其他網站的分頁讀內容（關掉 Hibi 的網站除外），核准卡會寫出要在哪個網站執行。每個 Hibira 帳號每月 50 個免費任務。`npm run build` 建置（登入在 hibira.io，Hibi 的 API 在 api.hibira.io），共用 SDK 核心（`vendor/`，由 `scripts/sync-core.sh` 從 pusher-server 同步），`demo/` 是本機 demo（虛構商店後台＋腳本化 API，不碰正式環境），`e2e/run.cjs` 跑端對端測試並產生商店截圖；`e2e/social/` 是四個虛構社群網站（X、LinkedIn、Facebook、Bluesky，各用真站同款編輯器），`npm run e2e:editors` 不用模型檢查打字與發文，`e2e/social/agent.cjs` 接真模型跑「同一則貼文發到四個平台」，加 `PICTURE=` 檢查每則貼文都附上圖片，加 `REAL=1` 檢查文字與發文點擊都是真實輸入（跟 Claude in Chrome 一樣用 Chrome 的 debugger 輸入，只附加在任務分頁，20 秒沒動作就放開；被遮住、開著 DevTools 或使用者關掉偵錯列時改用腳本事件）（附檔可指定貼文框或相片按鈕，不會開檔案選擇視窗）。發布：更新兩處版本號後建立 GitHub Release，CI 產生上架用 zip，並自動上傳到 Chrome 商店送審（不存任何密鑰，用 Workload Identity Federation 以 service account 身分登入）。
