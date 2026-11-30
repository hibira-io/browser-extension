// Grants Hibi the microphone. Chrome can't show its microphone prompt in a
// side panel, so the panel opens this page once; after the person allows it
// here, the panel can listen. The stream is closed right away: nothing is
// recorded on this page.

const t = (key: string): string => chrome.i18n.getMessage(key) || key;
const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;

document.documentElement.lang = chrome.i18n.getUILanguage();
document.title = t('micTitle');
$('title').textContent = t('micTitle');
$('intro').textContent = t('micIntro');
const allow = $('allow') as HTMLButtonElement;
allow.textContent = t('micAllow');
allow.addEventListener('click', async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    $('status').textContent = t('micDone');
    allow.hidden = true;
  } catch {
    $('status').textContent = t('micBlocked');
  }
});
