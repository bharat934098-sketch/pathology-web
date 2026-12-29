(function () {
  const client = window.supabaseClient;

  async function getProfile(userId) {
    const result = await client.from('profiles').select('role').eq('id', userId).single();
    if (result.error) throw result.error;
    return result.data;
  }

  function redirectForRole(role) {
    window.location.replace(role === 'admin' ? 'admin.html' : 'dashboard.html');
  }

  async function redirectIfSignedIn() {
    if (!window.requireSupabase()) return;
    const result = await client.auth.getSession();
    if (result.error) {
      window.showToast(result.error.message, 'error');
      return;
    }
    if (result.data.session) {
      try {
        const profile = await getProfile(result.data.session.user.id);
        redirectForRole(profile.role);
      } catch (error) {
        window.showToast('Could not load your account: ' + error.message, 'error');
      }
    }
  }

  async function signUp(event) {
    event.preventDefault();
    if (!window.requireSupabase()) return;
    const form = event.currentTarget;
    const formData = new FormData(form);
    const result = await client.auth.signUp({
      email: formData.get('email'),
      password: formData.get('password'),
      options: { data: { full_name: formData.get('full_name'), phone: formData.get('phone') } }
    });
    if (result.error) {
      window.showToast(result.error.message, 'error');
      return;
    }
    if (!result.data.session) {
      window.showToast('Account created. Check your email to confirm, then sign in.');
      return;
    }
    redirectForRole('customer');
  }

  async function signIn(event) {
    event.preventDefault();
    if (!window.requireSupabase()) return;
    const form = new FormData(event.currentTarget);
    const result = await client.auth.signInWithPassword({
      email: form.get('email'),
      password: form.get('password')
    });
    if (result.error) {
      window.showToast(result.error.message, 'error');
      return;
    }
    try {
      const profile = await getProfile(result.data.user.id);
      redirectForRole(profile.role);
    } catch (error) {
      window.showToast('Could not load your account: ' + error.message, 'error');
    }
  }

  async function signOut() {
    if (!window.requireSupabase()) return;
    const result = await client.auth.signOut();
    if (result.error) {
      window.showToast(result.error.message, 'error');
      return;
    }
    window.location.replace('login.html');
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (document.querySelector('[data-login-page]')) redirectIfSignedIn();
    const login = document.querySelector('#login-form');
    const signup = document.querySelector('#signup-form');
    if (login) login.addEventListener('submit', signIn);
    if (signup) signup.addEventListener('submit', signUp);
    document.querySelectorAll('[data-sign-out]').forEach(function (button) {
      button.addEventListener('click', signOut);
    });
    document.querySelectorAll('[data-tab]').forEach(function (button) {
      button.addEventListener('click', function () {
        const selected = button.dataset.tab;
        document.querySelectorAll('[data-tab]').forEach(function (tab) {
          tab.setAttribute('aria-selected', tab === button ? 'true' : 'false');
        });
        document.querySelectorAll('[data-auth-panel]').forEach(function (panel) {
          panel.classList.toggle('hidden', panel.dataset.authPanel !== selected);
        });
      });
    });
  });
})();
