# Chrome Web Store listing

Copy for the developer dashboard. Chrome doesn't let extensions operate Web Store pages, so this is pasted by hand.

## Store listing tab

**Name** (from the manifest): Hibi by Hibira

**Summary** (from the manifest, 132 max): Hand repetitive web chores to Hibi. One quick setup, then it works on any site; every submit waits for your approval.

**Category:** Productivity → Workflow & Planning

**Languages:** English (default), 繁體中文, 简体中文, 日本語, 한국어, ไทย, Tiếng Việt. The name and summary come from the package's `_locales`. For each language, pick it in the dashboard's language menu and paste `store/description/<lang>.txt`, that language's 5 screenshots and its promo tile `store/promo/<lang>.png`.

**Description:** `store/description/<lang>.txt` (en, zh-TW, zh-CN, ja, ko, th, vi)

**Screenshots** (1280×800, one set per language, from the local demo: `npm run shots`):
`e2e/shots/store/<lang>/`, in this order:
1. `4-done-light.png`: a chore done, with the approved submit
2. `3-approval-light.png`: the approval card before a save
3. `2-site-off-light.png`: allowing Hibi on websites (one time)
4. `3-approval-dark.png`: dark mode
5. `1-signin-light.png`: sign-in

**Small promo tile** (440×280): `store/promo/<lang>.png` (`node scripts/promo.cjs`)

**Official URL:** https://hibira.io (after the site is verified in Search Console)
**Homepage URL:** https://hibira.io/secretary
**Support URL:** https://hibira.io/portal/support

## Privacy practices tab

**Single purpose:**

```
Hibi carries out web chores the user asks for in the side panel, by typing or by voice: it reads the current page, clicks, types and selects options, and waits for the user's approval before any submit.
```

**Permission justifications:**

| Permission | Justification |
|---|---|
| sidePanel | Hibi's conversation and approval cards are shown in Chrome's side panel. |
| activeTab | When the user clicks the toolbar button or presses the shortcut, the panel learns which site the tab is on so it can offer to turn Hibi on there. |
| scripting | Injects Hibi's page tools (read the page, click, type, select, scroll) into the active tab, only on websites the user allowed and has not turned off. |
| storage | Keeps the user's sign-in session, voice settings and the sites they turned Hibi off for on this device, and the current phone hand-off for the browser session. |
| identity | Signs the user in to their Hibira account (Sign in with Hibira, OAuth with PKCE) with launchWebAuthFlow. |
| debugger | Types, clicks and presses keys with Chrome's real input (the Input domain of the debugger protocol), only in the tab where the user gave Hibi a task and only on websites Hibi may work on, so rich-text post boxes and sites that ignore scripted events work as they do for a person. When the page's text is not enough for the task, it also takes a picture of that tab (Page.captureScreenshot), after making password, card and one-time-code fields invisible; if Hibi can't confirm they stayed invisible, the picture is thrown away. Hibi uses no other part of the protocol: it does not read network traffic, cookies or other tabs. Chrome shows its "started debugging this browser" bar while Hibi is attached; Hibi detaches after 20 seconds without input, and if the user cancels the bar, Hibi stops using it until the panel is opened again. Every submit still waits for the user's approval. |
| Host permissions (optional) | None at install. The first time the user asks Hibi to work on a site, Chrome asks once for access to websites (https and http), so Hibi can read and act on the pages the user asks it to. The user can turn Hibi off for any site from the panel, and revoke access in Chrome's extension settings. Hibi acts only in the tab where the user gave it a task. |

**Remote code:** No, I am not using remote code. (All scripts are in the package; the server returns data only.)

**Data usage** (tick these):
- Personally identifiable information: the account email, for sign-in.
- Website content: the text and form fields of the page Hibi is working on, sent when the user asks Hibi to do something there; and page images: a picture the user's task needs, or a screenshot of the visible part of that page when its text is not enough. Passwords, card numbers and one-time codes are never read.
- User activity: the requests the user types or says, and which actions they approve, kept as the task log.
- Voice: the microphone is used only while the user holds or turns on the mic button. Speech is turned into text by Chrome's speech recognition (Chrome may use Google's speech service for this); Hibi receives text only and never records or uploads audio itself. In translation mode, each finished sentence is sent to Hibira to be translated, and the result is shown for the user to insert, copy or use. Translated text is never submitted to a website by itself.
- Phone hand-off (optional): when the user shows the QR code and allows their phone, the conversation and the waiting approval are shown on that phone until either side ends it. The QR code holds a single-use link only, no credentials.

**Certifications** (tick all three):
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://hibira.io/legal/privacy (its Hibi for Chrome section ships with pusher-server #1004)

## Distribution tab

- Payments: Free of charge (no in-app purchases in this version)
- Visibility: Public
- Regions: All regions

## Test instructions (for the reviewer)

```
1. Click the Hibi toolbar button to open the side panel, then "Sign in with Hibira" with the test account below.
2. Open https://demos.hibira.io/examples/northwind/ (a demo shop admin). The first time, Chrome asks once for access to websites; allow it.
3. Type: Mark order #1042 shipped with DHL, tracking JD014600.
4. Hibi opens the order, fills in the carrier and tracking number, and shows an approval card. Press Approve to save.

Test account: (Danny types the reviewer account's email and password in the dashboard; they are never stored here)
```

## Update notes for review

This update (0.6.0) adds no permissions. Hibi reads pages in full: whole tables, long pages in parts, and pages embedded from other websites (iframes), only on websites the user allowed and has not turned Hibi off for. When the text of a page is not enough, Hibi takes a screenshot of the visible part of the tab the task is on, through the debugger permission it already has (Page.captureScreenshot), and sends it to Hibira's server for the AI model that works on the task. Before the picture is taken, password, card, one-time-code and ID number fields, areas the site marked private, robot checks and embedded pages of websites Hibi is turned off for are made invisible; if that can't be confirmed afterwards, the picture is thrown away. No screenshot is taken on sign-in pages or pages with a robot check. Every submit still waits for the user's approval.

Earlier update (0.5.0): This update adds the debugger permission. Hibi now types, clicks and presses keys through Chrome's real input (Input.dispatchMouseEvent, Input.dispatchKeyEvent, Input.insertText; plus Emulation.setFocusEmulationEnabled so the page accepts typing while the side panel has focus), so post boxes on X, LinkedIn, Facebook and Bluesky and other sites that ignore scripted events work. It attaches only to the tab where the user gave a task, on websites the user allowed, and detaches after 20 seconds without input; no other debugger commands are sent, and nothing about network traffic, cookies or other tabs is read. Hibi also attaches pictures from the folder the user picked to post boxes. Every submit still waits for the user's approval.

Earlier update: This update adds voice input (push-to-talk or continuous, with dictation and translation modes), an optional hand-off to the user's phone by QR code, and new page tools. Chrome now asks once for access to websites instead of once per site; the user can still turn Hibi off for any site from the panel. The microphone is requested from an extension page only when the user presses the mic button; no new manifest permissions are added. Speech is recognized by Chrome and only text reaches Hibi. Submits still need the user's approval, and translated or dictated text is never submitted by itself.
