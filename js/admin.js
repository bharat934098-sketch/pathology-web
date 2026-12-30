(function () {
  const client = window.supabaseClient;
  const $ = function (selector) { return document.querySelector(selector); };
  let bookings = [];
  let availableTests = [];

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
    availableTests = result.data || [];
    const body = $('#test-admin-list');
    body.replaceChildren();
    if (!availableTests.length) {
      const row = document.createElement('tr');
      row.innerHTML = '<td colspan="8" class="muted">No tests found. Add a test above to get started.</td>';
      body.appendChild(row);
      return;
    }
    availableTests.forEach(function (test) {
      const row = document.createElement('tr');
      const name = document.createElement('input');
      name.type = 'text';
      name.value = test.name || '';
      name.maxLength = 160;
      name.setAttribute('aria-label', 'Test name');
      const category = document.createElement('input');
      category.type = 'text';
      category.value = test.category || '';
      category.maxLength = 80;
      category.setAttribute('aria-label', 'Test category');
      const description = document.createElement('textarea');
      description.value = test.description || '';
      description.maxLength = 500;
      description.setAttribute('aria-label', 'Test description');
      const sampleType = document.createElement('input');
      sampleType.type = 'text';
      sampleType.value = test.sample_type || '';
      sampleType.maxLength = 80;
      sampleType.setAttribute('aria-label', 'Sample type');
      const reportTime = document.createElement('input');
      reportTime.type = 'text';
      reportTime.value = test.report_time || '';
      reportTime.maxLength = 80;
      reportTime.setAttribute('aria-label', 'Report time');
      const price = document.createElement('input');
      price.type = 'number';
      price.min = '0';
      price.step = '0.01';
      price.value = test.price;
      price.setAttribute('aria-label', 'Test price in rupees');

      [name, category, description, sampleType, reportTime, price].forEach(function (input) {
        const cell = document.createElement('td');
        cell.appendChild(input);
        row.appendChild(cell);
      });

      const activeCell = document.createElement('td');
      if (typeof test.is_active === 'boolean') {
        const active = document.createElement('input');
        active.type = 'checkbox';
        active.checked = test.is_active;
        active.setAttribute('aria-label', 'Test active in public catalogue');
        active.style.width = 'auto';
        activeCell.appendChild(active);
      } else {
        activeCell.textContent = '—';
      }
      row.appendChild(activeCell);

      const actions = document.createElement('td');
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'secondary';
      save.textContent = 'Save';
      save.addEventListener('click', function () {
        updateTest(test.id, {
          name: name.value,
          category: category.value,
          description: description.value,
          sample_type: sampleType.value,
          report_time: reportTime.value,
          price: price.value,
          is_active: typeof test.is_active === 'boolean' ? activeCell.querySelector('input').checked : undefined
        });
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'danger';
      remove.textContent = 'Delete';
      remove.addEventListener('click', function () { deleteTest(test); });
      actions.className = 'table-actions';
      actions.append(save, remove);
      row.appendChild(actions);
      body.appendChild(row);
    });
  }

  async function updateTest(id, values) {
    const name = values.name.trim();
    const category = values.category.trim();
    const amount = Number(values.price);
    if (!name || !category || !Number.isFinite(amount) || amount < 0) {
      window.showToast('Enter a test name, category, and valid non-negative price.', 'error');
      return;
    }
    const changes = {
      name: name,
      category: category,
      description: values.description.trim(),
      sample_type: values.sample_type.trim(),
      report_time: values.report_time.trim(),
      price: amount
    };
    if (typeof values.is_active === 'boolean') changes.is_active = values.is_active;
    const result = await client.from('tests').update(changes).eq('id', id);
    if (result.error) {
      window.showToast('Could not update test: ' + result.error.message, 'error');
      return;
    }
    window.showToast('Test updated successfully.');
    await loadTests();
    renderPackageTestOptions($('#new-package-tests'), []);
    await loadPackages();
  }

  async function deleteTest(test) {
    if (!window.confirm('Delete "' + test.name + '"? This cannot be undone.')) return;
    const result = await client.from('tests').delete().eq('id', test.id);
    if (result.error) {
      window.showToast('Could not delete test: ' + result.error.message, 'error');
      return;
    }
    window.showToast('Test deleted successfully.');
    await loadTests();
    renderPackageTestOptions($('#new-package-tests'), []);
    await loadPackages();
  }

  async function addTest(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) {
      window.showToast('Test form is unavailable. Please try again.', 'error');
      return;
    }
    const data = new FormData(form);
    const result = await client.from('tests').insert({
      name: String(data.get('name')).trim(),
      category: String(data.get('category')).trim(),
      description: String(data.get('description') || '').trim(),
      sample_type: String(data.get('sample_type')).trim(),
      report_time: String(data.get('report_time')).trim(),
      price: Number(data.get('price')),
      is_active: data.get('is_active') === 'on'
    });
    if (result.error) {
      window.showToast('Could not add test: ' + result.error.message, 'error');
      return;
    }
    form.reset();
    window.showToast('Test added successfully.');
    await loadTests();
    renderPackageTestOptions($('#new-package-tests'), []);
    await loadPackages();
  }

  function renderPackageTestOptions(container, selectedTestIds) {
    container.replaceChildren();
    const selected = new Set(selectedTestIds || []);
    const knownIds = new Set(availableTests.map(function (test) { return test.id; }));
    if (!availableTests.length && !selected.size) {
      const message = document.createElement('span');
      message.className = 'help';
      message.textContent = 'No tests are available to include.';
      container.appendChild(message);
      return;
    }
    availableTests.forEach(function (test) {
      const label = document.createElement('label');
      label.className = 'selection-item';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'test_ids';
      checkbox.value = test.id;
      checkbox.checked = selected.has(test.id);
      checkbox.style.width = 'auto';
      label.append(checkbox, document.createTextNode(
        test.name + (test.is_active ? '' : ' (inactive)')
      ));
      container.appendChild(label);
    });
    selectedTestIds.forEach(function (testId) {
      if (knownIds.has(testId)) return;
      const label = document.createElement('label');
      label.className = 'selection-item muted';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'test_ids';
      checkbox.value = testId;
      checkbox.checked = true;
      checkbox.disabled = true;
      checkbox.style.width = 'auto';
      label.append(checkbox, document.createTextNode('Unavailable test (' + testId + ')'));
      container.appendChild(label);
    });
  }

  async function loadPackages() {
    const result = await client.from('packages').select('*').order('name');
    if (result.error) {
      window.showToast('Could not load health packages: ' + result.error.message, 'error');
      return;
    }
    const root = $('#package-admin-list');
    root.replaceChildren();
    if (!result.data || !result.data.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No packages found. Create a package above to get started.';
      root.appendChild(empty);
      return;
    }
    result.data.forEach(function (pkg) {
      const card = document.createElement('article');
      card.className = 'card';
      card.innerHTML = '<form class="form-grid">' +
        '<div class="field"><label>Package name<input name="name" required></label></div>' +
        '<div class="field"><label>Price (₹)<input name="price" type="number" min="0" step="0.01" required></label></div>' +
        '<div class="field full"><label>Description<textarea name="description"></textarea></label></div>' +
        '<div class="field full"><span class="help">Included tests</span><div class="selection-list" data-package-tests></div></div>' +
        '<div class="field full"><label><input name="is_active" type="checkbox" style="width:auto"> Active in public catalogue</label></div>' +
        '<div class="field full table-actions"><button type="submit" class="secondary">Save package</button>' +
        '<button type="button" class="danger" data-delete-package>Delete</button></div>' +
        '</form>';
      const form = card.querySelector('form');
      form.elements.name.value = pkg.name || '';
      form.elements.price.value = pkg.price;
      form.elements.description.value = pkg.description || '';
      if (typeof pkg.is_active === 'boolean') {
        form.elements.is_active.checked = pkg.is_active;
      } else {
        form.elements.is_active.closest('.field').classList.add('hidden');
      }
      renderPackageTestOptions(form.querySelector('[data-package-tests]'), pkg.test_ids || []);
      form.addEventListener('submit', function (event) { updatePackage(event, pkg.id); });
      form.querySelector('[data-delete-package]').addEventListener('click', function () {
        deletePackage(pkg);
      });
      root.appendChild(card);
    });
  }

  async function addPackage(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) {
      window.showToast('Package form is unavailable. Please try again.', 'error');
      return;
    }
    const data = new FormData(form);
    const name = String(data.get('name') || '').trim();
    const amount = Number(data.get('price'));
    if (!name || !Number.isFinite(amount) || amount < 0) {
      window.showToast('Enter a package name and a valid non-negative price.', 'error');
      return;
    }
    const result = await client.from('packages').insert({
      name: name,
      description: String(data.get('description') || '').trim(),
      test_ids: data.getAll('test_ids'),
      price: amount,
      is_active: data.get('is_active') === 'on'
    });
    if (result.error) {
      window.showToast('Could not create package: ' + result.error.message, 'error');
      return;
    }
    form.reset();
    renderPackageTestOptions($('#new-package-tests'), []);
    window.showToast('Health package created successfully.');
    await loadPackages();
  }

  async function updatePackage(event, packageId) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get('name') || '').trim();
    const amount = Number(data.get('price'));
    if (!name || !Number.isFinite(amount) || amount < 0) {
      window.showToast('Enter a package name and a valid non-negative price.', 'error');
      return;
    }
    const changes = {
      name: name,
      description: String(data.get('description') || '').trim(),
      test_ids: Array.from(form.querySelectorAll('[data-package-tests] input[name="test_ids"]:checked'))
        .map(function (checkbox) { return checkbox.value; }),
      price: amount
    };
    if (form.elements.is_active && !form.elements.is_active.closest('.field').classList.contains('hidden')) {
      changes.is_active = form.elements.is_active.checked;
    }
    const result = await client.from('packages').update(changes).eq('id', packageId);
    if (result.error) {
      window.showToast('Could not update package: ' + result.error.message, 'error');
      return;
    }
    window.showToast('Health package updated successfully.');
    await loadPackages();
  }

  async function deletePackage(pkg) {
    if (!window.confirm('Delete "' + pkg.name + '"? This cannot be undone.')) return;
    const result = await client.from('packages').delete().eq('id', pkg.id);
    if (result.error) {
      window.showToast('Could not delete package: ' + result.error.message, 'error');
      return;
    }
    window.showToast('Health package deleted successfully.');
    await loadPackages();
  }

  document.addEventListener('DOMContentLoaded', async function () {
    if (!$('#admin-panel')) return;
    if (!await guardAdmin()) return;
    $('#report-upload-form').addEventListener('submit', uploadReport);
    $('#add-test-form').addEventListener('submit', addTest);
    $('#add-package-form').addEventListener('submit', addPackage);
    await Promise.all([loadBookings(), loadTests()]);
    renderPackageTestOptions($('#new-package-tests'), []);
    await loadPackages();
    const bookingSelect = $('#report-booking');
    bookings.forEach(function (booking) {
      const label = booking.id.slice(0, 8) + ' · ' + (booking.profiles?.full_name || 'Patient') + ' · ' + new Date(booking.created_at).toLocaleDateString();
      bookingSelect.add(new Option(label, booking.id));
    });
  });
})();
