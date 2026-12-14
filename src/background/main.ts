import { conversationKey } from '../chrome/conversation';

// The service worker. The toolbar button and its shortcut open Hibi in the
// side panel; each also lets the panel see which site the tab is on
// (activeTab), so it can offer to turn Hibi on there. No site is granted
// until the person turns it on.

function setup(): void {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
}

chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);

// A window's conversation goes when the window closes.
chrome.windows.onRemoved.addListener((id) => {
  chrome.storage.session.remove(conversationKey(id)).catch(() => undefined);
});
