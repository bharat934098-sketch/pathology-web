(function () {
  const client = window.supabaseClient;
  const $ = function (selector) { return document.querySelector(selector); };
  let bookings = [];

  function setText(selector, text) {
    const el = $(selector);
    if (el) el.textContent = text;
  }

  async function guardAdmin() {
    if (!window.requireSupabase()) return false;
    const auth = await client.auth.getUser();
    if (auth.error) {
      window.showToast(auth.error.message, 'error');
      return false;
    }
    if (!auth.data.user) {
      window.location.replace('login.html');
      return false;
    }
    const profile = await client.from('profiles').select('role').eq('id', auth.data.user.id).single();
    if (profile.error) {
      window.showToast('Could not verify account permissions: ' + profile.error.message, 'error');
      return false;
    }
    if (profile.data.role !== 'admin') {
      window.showToast('This page is for lab administrators.', 'error');
      window.location.replace('dashboard.html');
      return false;
    }
    return true;
  }

  function renderBookings() {
    const body = $('#booking-queue');
    body.replaceChildren();
    if (!bookings.length) {
      const row = document.createElement('tr');
      row.innerHTML = '<td colspan="7" class="muted">No bookings found.</td>';
      body.appendChild(row);
      return;
    }
    bookings.forEach(function (booking) {
      const row = document.createElement('tr');
      row.innerHTML = '<td></td><td></td><td></td><td></td><td></td><td><select aria-label="Booking status"></select></td><td><select aria-label="Payment status"></select></td><td><button type="button" class="secondary">Receipt</button></td>';
      const cells = row.querySelectorAll('td');
      cells[0].textContent = booking.id.slice(0, 8);
      cells[1].textContent = booking.profiles?.full_name || booking.profiles?.email || 'Patient';
      cells[2].textContent = new Date(booking.created_at).toLocaleString();
      cells[3].textContent = (booking.booking_items || []).map(function (item) { return item.item_name; }).join(', ');
      cells[4].textContent = window.formatMoney(booking.total);
      const status = row.querySelector('select');
      ['Requested', 'Confirmed', 'Sample Collected', 'Processing', 'Ready', 'Cancelled'].forEach(function (value) {
        status.add(new Option(value, value, false, value === booking.status));
      });
      const payment = row.querySelectorAll('select')[1];
      ['Unpaid', 'Paid', 'Refunded'].forEach(function (value) {
        payment.add(new Option(value, value, false, value === booking.payment_status));
      });
      status.addEventListener('change', function () { updateBooking(booking.id, { status: status.value }); });
      payment.addEventListener('change', function () { updateBooking(booking.id, { payment_status: payment.value }); });
      row.querySelector('button').addEventListener('click', function () { printReceipt(booking); });
      body.appendChild(row);
    });
  }

  function printReceipt(booking) {
    const receipt = $('#receipt-preview');
    receipt.replaceChildren();
    const title = document.createElement('h2');
    title.textContent = window.LAB_INFO.name + ' — Booking Receipt';
    receipt.appendChild(title);
    const meta = document.createElement('p');
    meta.textContent = 'Booking ' + booking.id + ' · ' + new Date(booking.created_at).toLocaleString();
    receipt.appendChild(meta);
    const patient = document.createElement('p');
    patient.textContent = 'Patient: ' + (booking.profiles?.full_name || booking.profiles?.email || 'Patient');
    receipt.appendChild(patient);
    const list = document.createElement('ul');
    (booking.booking_items || []).forEach(function (item) {
      const li = document.createElement('li');
      li.textContent = item.item_name + ' — ' + window.formatMoney(item.unit_price);
      list.appendChild(li);
    });
    receipt.appendChild(list);
    const total = document.createElement('strong');
    total.textContent = 'Total: ' + window.formatMoney(booking.total) + ' · Payment: ' + booking.payment_status;
    receipt.appendChild(total);
    window.print();
  }

  async function loadBookings() {
    const result = await client.from('bookings')
      .select('id,user_id,status,payment_status,total,created_at,collection_address,notes,profiles(full_name),booking_items(item_name,unit_price)')
      .order('created_at', { ascending: false });
    if (result.error) {
      window.showToast('Could not load booking queue: ' + result.error.message, 'error');
      return;
    }
    bookings = result.data || [];
    renderBookings();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    setText('#stat-today', String(bookings.filter(function (b) { return new Date(b.created_at) >= today; }).length));
    const reports = await client.from('reports').select('id,is_published');
    if (reports.error) {
      window.showToast('Could not load report counts: ' + reports.error.message, 'error');
      return;
    }
    const pending = bookings.filter(function (b) { return b.status !== 'Ready' && b.status !== 'Cancelled'; }).length;
    setText('#stat-pending', String(pending));
    setText('#stat-published', String((reports.data || []).filter(function (r) { return r.is_published; }).length));
    setText('#stat-revenue', window.formatMoney(bookings.filter(function (b) { return b.payment_status === 'Paid'; })
      .reduce(function (sum, b) { return sum + Number(b.total); }, 0)));
  }

  async function updateBooking(id, changes) {
    const result = await client.from('bookings').update(changes).eq('id', id);
    if (result.error) {
      window.showToast('Could not update booking: ' + result.error.message, 'error');
      return;
    }
    window.showToast('Booking updated.');
    await loadBookings();
  }

  async function uploadReport(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const booking = bookings.find(function (item) { return item.id === data.get('booking_id'); });
    const file = data.get('report_file');
    if (!booking || !(file instanceof File) || file.type !== 'application/pdf' || file.size > 10485760) {
      window.showToast('Choose a booking and a PDF file no larger than 10 MB.', 'error');
      return;
    }
    const reportId = crypto.randomUUID();
    const storagePath = booking.user_id + '/' + reportId + '.pdf';
    const upload = await client.storage.from('reports').upload(storagePath, file, {
      contentType: 'application/pdf', upsert: false
    });
    if (upload.error) {
      window.showToast('PDF upload failed: ' + upload.error.message, 'error');
      return;
    }
    const title = String(data.get('title') || file.name.replace(/\.pdf$/i, '')).trim();
    const insert = await client.from('reports').insert({
      id: reportId,
      booking_id: booking.id,
      user_id: booking.user_id,
      title: title,
      storage_path: storagePath,
      is_published: data.get('publish') === 'on'
    });
    if (insert.error) {
      window.showToast('PDF uploaded but report record failed: ' + insert.error.message, 'error');
      return;
    }
    const update = await client.from('bookings').update({ status: 'Ready' }).eq('id', booking.id);
    if (update.error) {
      window.showToast('Report saved, but booking status could not be updated: ' + update.error.message, 'error');
      return;
    }
    form.reset();
    window.showToast('Report uploaded and booking marked Ready.');
    await loadBookings();
  }

  async function loadTests() {
    const result = await client.from('tests').select('*').order('name');
    if (result.error) {
      window.showToast('Could not load tests: ' + result.error.message, 'error');
      return;
    }
    const body = $('#test-admin-list');
    body.replaceChildren();
    (result.data || []).forEach(function (test) {
      const row = document.createElement('tr');
      row.innerHTML = '<td></td><td><input type="number" min="0" step="0.01" aria-label="Test price"></td><td></td><td><button type="button" class="secondary">Save price</button> <button type="button"></button></td>';
      row.querySelector('td').textContent = test.name + ' · ' + test.category;
      const price = row.querySelector('input');
      price.value = test.price;
      const activeCell = row.querySelectorAll('td')[2];
      activeCell.textContent = test.is_active ? 'Visible' : 'Hidden';
      const buttons = row.querySelectorAll('button');
      buttons[0].addEventListener('click', async function () {
        const amount = Number(price.value);
        if (!Number.isFinite(amount) || amount < 0) {
          window.showToast('Enter a valid non-negative price.', 'error');
          return;
        }
        const update = await client.from('tests').update({ price: amount }).eq('id', test.id);
        if (update.error) window.showToast('Price update failed: ' + update.error.message, 'error');
        else window.showToast('Test price updated.');
      });
      buttons[1].textContent = test.is_active ? 'Hide' : 'Activate';
      buttons[1].addEventListener('click', async function () {
        const update = await client.from('tests').update({ is_active: !test.is_active }).eq('id', test.id);
        if (update.error) window.showToast('Visibility update failed: ' + update.error.message, 'error');
        else await loadTests();
      });
      body.appendChild(row);
    });
  }

  async function addTest(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const result = await client.from('tests').insert({
      name: data.get('name'), category: data.get('category'), description: data.get('description'),
      sample_type: data.get('sample_type'), report_time: data.get('report_time'), price: Number(data.get('price'))
    });
    if (result.error) {
      window.showToast('Could not add test: ' + result.error.message, 'error');
      return;
    }
    event.currentTarget.reset();
    window.showToast('Test added.');
    await loadTests();
  }

  document.addEventListener('DOMContentLoaded', async function () {
    if (!$('#admin-panel')) return;
    if (!await guardAdmin()) return;
    $('#report-upload-form').addEventListener('submit', uploadReport);
    $('#add-test-form').addEventListener('submit', addTest);
    await Promise.all([loadBookings(), loadTests()]);
    const bookingSelect = $('#report-booking');
    bookings.forEach(function (booking) {
      const label = booking.id.slice(0, 8) + ' · ' + (booking.profiles?.full_name || 'Patient') + ' · ' + new Date(booking.created_at).toLocaleDateString();
      bookingSelect.add(new Option(label, booking.id));
    });
  });
})();
