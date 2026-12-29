(function () {
  const client = window.supabaseClient;
  let tests = [];
  let packages = [];
  const selected = new Map();

  function renderPackages() {
    const root = document.querySelector('#packages-list');
    if (!root) return;
    root.replaceChildren();
    if (!packages.length) {
      root.innerHTML = '<div class="empty">No health packages are available right now.</div>';
      return;
    }
    packages.forEach(function (pkg) {
      const article = document.createElement('article');
      article.className = 'card';
      article.innerHTML = '<span class="eyebrow">Health package</span><h3></h3><p></p><div class="split"><span class="price"></span><button type="button" class="secondary">Request details</button></div>';
      article.querySelector('h3').textContent = pkg.name;
      article.querySelector('p').textContent = pkg.description;
      article.querySelector('.price').textContent = window.formatMoney(pkg.price);
      article.querySelector('button').addEventListener('click', function () {
        window.showToast('Contact the lab to book this package: ' + pkg.name);
      });
      root.appendChild(article);
    });
  }

  function renderTests() {
    const root = document.querySelector('#tests-list');
    if (!root) return;
    const query = (document.querySelector('#test-search')?.value || '').trim().toLowerCase();
    const category = document.querySelector('#category-filter')?.value || '';
    const filtered = tests.filter(function (test) {
      return (!category || test.category === category)
        && (!query || (test.name + ' ' + test.category + ' ' + test.description).toLowerCase().includes(query));
    });
    root.replaceChildren();
    const categories = Array.from(new Set(tests.map(function (test) { return test.category; }))).sort();
    const filter = document.querySelector('#category-filter');
    if (filter && filter.options.length <= 1) {
      categories.forEach(function (item) { filter.add(new Option(item, item)); });
    }
    if (!filtered.length) {
      root.innerHTML = '<div class="empty">No tests match your search.</div>';
      return;
    }
    filtered.forEach(function (test) {
      const article = document.createElement('article');
      article.className = 'card';
      article.innerHTML = '<span class="badge"></span><h3></h3><p></p><p class="muted"></p><div class="split"><span class="price"></span><button type="button"></button></div>';
      article.querySelector('.badge').textContent = test.category;
      article.querySelector('h3').textContent = test.name;
      article.querySelector('p').textContent = test.description;
      article.querySelectorAll('p')[1].textContent = test.sample_type + ' · ' + test.report_time;
      article.querySelector('.price').textContent = window.formatMoney(test.price);
      const button = article.querySelector('button');
      button.className = selected.has(test.id) ? 'secondary' : '';
      button.textContent = selected.has(test.id) ? 'Remove' : 'Add to booking';
      button.addEventListener('click', function () {
        if (selected.has(test.id)) selected.delete(test.id);
        else selected.set(test.id, test);
        renderTests();
        renderSelection();
      });
      root.appendChild(article);
    });
  }

  function renderSelection() {
    const list = document.querySelector('#booking-selection');
    if (!list) return;
    list.replaceChildren();
    selected.forEach(function (test) {
      const row = document.createElement('div');
      row.className = 'selection-item';
      const name = document.createElement('span');
      name.textContent = test.name + ' — ' + window.formatMoney(test.price);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'secondary';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + test.name);
      remove.addEventListener('click', function () {
        selected.delete(test.id);
        renderSelection();
        renderTests();
      });
      row.append(name, remove);
      list.appendChild(row);
    });
    if (!selected.size) list.innerHTML = '<div class="help">Choose one or more tests from the catalogue.</div>';
    const total = Array.from(selected.values()).reduce(function (sum, test) { return sum + Number(test.price); }, 0);
    const totalEl = document.querySelector('#booking-total');
    if (totalEl) totalEl.textContent = window.formatMoney(total);
  }

  async function loadCatalog() {
    if (!window.requireSupabase()) return;
    const results = await Promise.all([
      client.from('tests').select('id,name,category,description,sample_type,report_time,price').eq('is_active', true).order('category').order('name'),
      client.from('packages').select('id,name,description,price').eq('is_active', true).order('name')
    ]);
    if (results[0].error || results[1].error) {
      window.showToast('Could not load catalogue: ' + (results[0].error || results[1].error).message, 'error');
      return;
    }
    tests = results[0].data || [];
    packages = results[1].data || [];
    renderPackages();
    renderTests();
    renderSelection();
  }

  async function submitBooking(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!(formElement instanceof HTMLFormElement)) {
      window.showToast('Booking form is unavailable. Please try again.', 'error');
      return;
    }
    if (!window.requireSupabase()) return;
    if (!selected.size) {
      window.showToast('Add at least one test before submitting.', 'error');
      return;
    }
    const auth = await client.auth.getUser();
    if (auth.error || !auth.data.user) {
      window.showToast('Please sign in or create a patient account to book tests.', 'error');
      window.location.href = 'login.html';
      return;
    }
    const form = new FormData(formElement);
    const bookingResult = await client.rpc('create_booking', {
      p_test_ids: Array.from(selected.keys()),
      p_collection_address: form.get('collection_address') || '',
      p_notes: form.get('notes') || ''
    });
    if (bookingResult.error) {
      window.showToast('Booking could not be created: ' + bookingResult.error.message, 'error');
      return;
    }
    selected.clear();
    formElement.reset();
    renderSelection();
    renderTests();
    window.showToast('Booking request submitted. Sign in to view its progress.');
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (!document.querySelector('#tests-list')) return;
    loadCatalog();
    document.querySelector('#test-search').addEventListener('input', renderTests);
    document.querySelector('#category-filter').addEventListener('change', renderTests);
    document.querySelector('#booking-form').addEventListener('submit', submitBooking);
  });
})();
