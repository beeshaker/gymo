// iPhone / iPad helpers. Safari runs this as a website until it's added to the
// Home Screen; several things only work (or only last) as a home-screen app.

const nav = typeof navigator === 'undefined' ? undefined : navigator;

/** iPhone, iPod, or an iPad (which reports itself as a Mac with touch). */
export const isIOS = !!nav && (/iP(hone|od|ad)/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1));

/** Opened from the Home Screen rather than a Safari tab. */
export const isStandalone =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || (nav as Navigator & { standalone?: boolean })?.standalone === true);

/**
 * Track the visible area above the on-screen keyboard as CSS variables, so
 * bottom sheets with text fields sit above the keyboard instead of under it.
 */
export function trackVisualViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement.style;
  const update = () => {
    root.setProperty('--vv-h', `${vv.height}px`);
    root.setProperty('--vv-top', `${vv.offsetTop}px`);
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  update();
}

/** Ask the browser not to evict our IndexedDB data under storage pressure. */
export async function persistStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* not supported */
  }
}

/**
 * Save a text file. On iPhone the share sheet ("Save to Files", AirDrop,
 * WhatsApp…) is the reliable route, especially from the Home Screen app;
 * elsewhere, a normal download.
 */
export async function saveFile(name: string, text: string, type: string) {
  const file = new File([text], name, { type });
  if (isIOS && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return; // closed the sheet
      // NotAllowedError etc.: fall through to a download
    }
  }
  const url = URL.createObjectURL(file);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
