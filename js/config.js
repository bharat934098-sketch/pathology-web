window.SUPABASE_URL = 'https://gxgpisubhvonthxkuosg.supabase.co';
window.SUPABASE_ANON_KEY = 'sb_publishable_hhSWnu3IW7I53QxzRf08zQ_lyEA-RsB';
window.LAB_INFO = {
  name: 'Ashish Pathology Lab & Diagnostics',
  address: 'Near Madhyanchal Gramin Bank, Ashish Jewellers, Katra, Rewa (M.P.)',
  timings: 'Open 24×7',
  phone: '+91 7987424437',
  whatsapp: '917987424437',
  currency: '₹'
};

const isConfigured = window.SUPABASE_URL.startsWith('https://')
  && !window.SUPABASE_URL.includes('YOUR_')
  && window.SUPABASE_ANON_KEY.length > 20
  && !window.SUPABASE_ANON_KEY.includes('YOUR_');
window.supabaseClient = isConfigured
  ? window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY)
  : null;

window.showToast = function (message, type) {
  let region = document.querySelector('.toast-region');
  if (!region) {
    region = document.createElement('div');
    region.className = 'toast-region';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.appendChild(region);
  }
  const toast = document.createElement('div');
  toast.className = 'toast' + (type === 'error' ? ' error' : '');
  toast.textContent = message;
  region.appendChild(toast);
  window.setTimeout(function () { toast.remove(); }, 5000);
};

window.initTheme = function () {
  const saved = localStorage.getItem('lab-theme') || 'dark';
  document.documentElement.dataset.theme = saved;
  document.querySelectorAll('[data-theme-toggle]').forEach(function (button) {
    button.addEventListener('click', function () {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      localStorage.setItem('lab-theme', next);
    });
  });
};

window.formatMoney = function (amount) {
  const value = Number(amount || 0);
  return window.LAB_INFO.currency + value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
};

window.statusBadgeClass = function (status) {
  if (['Paid', 'Ready', 'Published'].includes(status)) return 'success';
  if (['Unpaid', 'Requested', 'Confirmed', 'Processing', 'Sample Collected'].includes(status)) return 'warning';
  if (['Cancelled', 'Refunded'].includes(status)) return 'danger';
  return '';
};

window.requireSupabase = function () {
  if (!window.supabaseClient) {
    window.showToast('Connect your Supabase project in js/config.js to use this feature.', 'error');
    return false;
  }
  return true;
};

document.addEventListener('DOMContentLoaded', function () {
  window.initTheme();
  document.querySelectorAll('[data-lab-name]').forEach(function (el) { el.textContent = window.LAB_INFO.name; });
  document.querySelectorAll('[data-lab-address]').forEach(function (el) { el.textContent = window.LAB_INFO.address; });
  document.querySelectorAll('[data-lab-timings]').forEach(function (el) { el.textContent = window.LAB_INFO.timings; });
  document.querySelectorAll('[data-lab-phone]').forEach(function (el) {
    el.textContent = window.LAB_INFO.phone;
    el.href = 'tel:' + window.LAB_INFO.phone.replace(/[^\d+]/g, '');
  });
  document.querySelectorAll('[data-whatsapp]').forEach(function (el) {
    el.href = 'https://wa.me/' + window.LAB_INFO.whatsapp;
  });
});
