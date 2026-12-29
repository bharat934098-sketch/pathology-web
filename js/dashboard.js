(function () {
  const client = window.supabaseClient;
  const root = document.querySelector('#customer-dashboard');

  function showRows(target, rows, emptyText, renderer) {
    target.replaceChildren();
    if (!rows.length) {
      target.innerHTML = '<div class="empty"></div>';
      target.querySelector('.empty').textContent = emptyText;
      return;
    }
    rows.forEach(function (row) { target.appendChild(renderer(row)); });
  }

  async function loadDashboard() {
    if (!window.requireSupabase()) return;
    const auth = await client.auth.getUser();
    if (auth.error) {
      window.showToast(auth.error.message, 'error');
      return;
    }
    if (!auth.data.user) {
      window.location.replace('login.html');
      return;
    }
    const user = auth.data.user;
    const [profileResult, reportsResult, bookingsResult] = await Promise.all([
      client.from('profiles').select('full_name').eq('id', user.id).single(),
      client.from('reports').select('id,title,storage_path,uploaded_at,booking_id').eq('user_id', user.id).eq('is_published', true).order('uploaded_at', { ascending: false }),
      client.from('bookings').select('id,status,payment_status,total,created_at,booking_items(item_name,unit_price)').eq('user_id', user.id).order('created_at', { ascending: false })
    ]);
    const failed = [profileResult, reportsResult, bookingsResult].find(function (result) { return result.error; });
    if (failed) {
      window.showToast('Could not load your portal: ' + failed.error.message, 'error');
      return;
    }
    const greeting = document.querySelector('#customer-name');
    if (greeting) greeting.textContent = profileResult.data.full_name || user.email;
    showRows(document.querySelector('#reports-list'), reportsResult.data || [], 'No published reports yet.', function (report) {
      const card = document.createElement('article');
      card.className = 'card';
      card.innerHTML = '<div class="split"><div><h3></h3><p class="muted"></p></div><div class="table-actions"><button type="button" class="secondary">View PDF</button><button type="button">Download</button></div></div>';
      card.querySelector('h3').textContent = report.title;
      card.querySelector('p').textContent = 'Published ' + new Date(report.uploaded_at).toLocaleString();
      const buttons = card.querySelectorAll('button');
      async function openReport(download) {
        const signed = await client.storage.from('reports').createSignedUrl(report.storage_path, 120, { download: download ? report.title + '.pdf' : false });
        if (signed.error) {
          window.showToast('Could not open report: ' + signed.error.message, 'error');
          return;
        }
        window.open(signed.data.signedUrl, '_blank', 'noopener');
      }
      buttons[0].addEventListener('click', function () { openReport(false); });
      buttons[1].addEventListener('click', function () { openReport(true); });
      return card;
    });
    showRows(document.querySelector('#booking-history'), bookingsResult.data || [], 'No bookings yet.', function (booking) {
      const card = document.createElement('article');
      card.className = 'card';
      const items = (booking.booking_items || []).map(function (item) {
        return item.item_name + ' (' + window.formatMoney(item.unit_price) + ')';
      }).join(', ');
      card.innerHTML = '<div class="split"><div><h3></h3><p class="muted"></p><p></p></div><div class="price"></div></div>';
      card.querySelector('h3').textContent = 'Booking ' + booking.id.slice(0, 8);
      card.querySelectorAll('p')[0].textContent = new Date(booking.created_at).toLocaleString();
      card.querySelectorAll('p')[1].textContent = items || 'No test items';
      const total = card.querySelector('.price');
      total.textContent = window.formatMoney(booking.total) + ' · ';
      const badge = document.createElement('span');
      badge.className = 'badge ' + window.statusBadgeClass(booking.status);
      badge.textContent = booking.status;
      total.appendChild(badge);
      const payment = document.createElement('span');
      payment.className = 'badge ' + window.statusBadgeClass(booking.payment_status);
      payment.textContent = booking.payment_status;
      card.querySelector('.split').appendChild(payment);
      return card;
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (root) loadDashboard();
  });
})();
