// Load on iluma.gr/contact/ after the existing service picker.
// Only interact with the form's own options. Never submit the form.
(() => {
  function applyInvitation() {
    const requested = new Set(new URLSearchParams(location.search).getAll('service')
      .map(value => value.trim().toLowerCase().replace(/\s+/g, '-')));
    if (!requested.size) return;

    const single = new Map([
      ['Cloud_Hosting', 'cloud-hosting'],
      ['ChatGPT_Ads', 'chatgpt-ads'],
      ['Radio_Ads', 'radio-ads'],
      ['Social_Content', 'social-content'],
    ]);
    const rows = document.querySelectorAll('#digital-services .il-row');
    for (const row of rows) {
      const checkbox = row.querySelector('input[type="checkbox"]');
      if (!checkbox || checkbox.disabled) continue;
      const select = row.querySelector('select');
      const choice = select && Array.from(select.options).find(option =>
        !option.disabled && option.value && requested.has(option.value));
      if (!choice && !requested.has(single.get(checkbox.value))) continue;
      if (!checkbox.checked) checkbox.click();
      if (choice && select.value !== choice.value) {
        select.value = choice.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  }

  if (document.readyState === 'complete') applyInvitation();
  else window.addEventListener('load', applyInvitation, { once: true });
})();
