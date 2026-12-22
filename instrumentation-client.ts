// Capture the browser's one-shot event before React hydration. Keep the browser's own install UI enabled.
declare global {
  interface Window {
    cityInstall?: Event & {
      prompt(): Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
    };
    cityInstalled?: boolean;
  }
}
window.addEventListener('beforeinstallprompt', (event) => {
  if (typeof (event as Window['cityInstall'])?.prompt !== 'function') return;
  window.cityInstall = event as Window['cityInstall'];
  window.cityInstalled = false;
  window.dispatchEvent(new Event('city-install'));
});
window.addEventListener('appinstalled', () => {
  delete window.cityInstall;
  window.cityInstalled = true;
  window.dispatchEvent(new Event('city-install'));
});
export {};
