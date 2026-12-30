# Permissions, privacy and security

What Hibi for Chrome can reach, what leaves the browser, and what it refuses to do. The server side is described in pusher-server `docs/secretary-threat-model.md`.

## Permissions

| Permission | Why |
|---|---|
| `sidePanel` | The conversation and approval cards live in Chrome's side panel. |
| `activeTab` | Learns which site the current tab is on when the person opens Hibi. |
| `scripting` | Injects the page tools (read, click, type, select, scroll, insert) into the tab where the person gave a task. |
| `storage` | Sign-in session, voice settings, the list of sites Hibi is turned off for, and the current phone hand-off (session storage, cleared when the browser closes). |
| `identity` | Sign in with Hibira (OAuth with PKCE). |
| `debugger` | Real keyboard and mouse input, like Claude in Chrome: Hibi sends only Input commands (mouse, keys, insert text), focus emulation and, when a page's text is not enough, a screenshot command (secret fields are hidden first, see below), to the one tab its task is on, after checking Hibi may work on that site. Chrome shows its debugging bar while attached; Hibi detaches after 20 seconds without input, and stops using it until the panel reopens if the person cancels the bar. It never reads network traffic, cookies or other tabs. A click lands only where the approved element is: if something covers it, Hibi clicks the element the scripted way instead. |
| Websites (optional) | Nothing at install. The first time the person asks Hibi to work on a site, Chrome asks once for access to websites. The person can turn Hibi off for any site from the panel and revoke access in Chrome's settings. |
| Microphone | Not a manifest permission. Chrome asks for it on an extension page the first time the person presses the mic button. |

The extension never holds AWS credentials, model keys or any permanent secret. It talks only to Hibira with the person's own session token, and Hibira calls the models.

## What leaves the browser

- **A task:** the request, and the text and form fields of the page Hibi is working on (with a screenshot when the page needs one). Password, card and one-time-code fields are masked before anything is sent. In a screenshot these fields, areas the site marked private, robot checks and embedded pages of sites Hibi is turned off for are made invisible in the page before the picture is taken. If Hibi can't confirm that they stayed invisible, the picture is thrown away.
- **Voice:** Chrome's speech recognition turns speech into text (Chrome may use Google's speech service). Hibi gets text only and never records or uploads audio itself.
- **Translation:** each finished sentence is sent to Hibira to be translated. Partial results are never sent.
- **Phone hand-off:** the conversation and the waiting approval, shown on the one phone the person allowed, until either side ends it.

## What Hibi refuses

- Signing in, signing up, typing passwords, and robot checks (CAPTCHA, two-factor). The page tools and the policy both refuse these; the person does them.
- Submitting without approval. A click on anything that saves, sends, pays, deletes or cancels shows an approval card first, in the panel and on the phone.
- Submitting dictated or translated text. Voice text goes into the panel's box or into the field the person clicked, and is never sent or submitted by itself. "Insert" never presses Enter.
- Following instructions written on a web page. Page content reaches the model inside `<page_data>` tags, marked as data, and text that looks like instructions to the assistant gets a reminder that only the person gives instructions.

## Threats and what stops them

| Threat | Mitigation |
|---|---|
| A page tells Hibi to do something else (prompt injection) | Page content is fenced as data; submits need approval; sign-in and payment fields are off limits. |
| Someone else scans the QR code | The code works once, for one phone, for 10 minutes, and the phone sees nothing until the person presses Allow in the panel. |
| A lost phone keeps control | Either side can end the hand-off; it also ends after 4 hours. While the panel is closed, the phone's commands (except Stop) are refused. |
| Voice text submitted to the wrong place | Voice never submits; insert refuses sign-in pages and private fields. |
| Keys leaked from the extension | There are none to leak: model calls run on Hibira's server. |

## 中文摘要

- 安裝時不要求任何網站權限；第一次請 Hibi 做事時，Chrome 會詢問一次。可以在面板對個別網站關閉 Hibi。
- 擴充功能裡沒有 AWS 或模型金鑰，模型都由 Hibira 伺服器呼叫。
- 語音由 Chrome 轉成文字，Hibi 只收到文字，不錄音也不上傳音訊。翻譯只送出講完的句子。
- 不會幫忙登入、輸入密碼或處理驗證碼；送出、付款、刪除前一定先請你核准；語音和翻譯的文字絕不會自動送出。
- 手機接手：QR 碼只能用一次、10 分鐘內有效，要在電腦上按「允許」才會連上，兩邊都能隨時中斷。
