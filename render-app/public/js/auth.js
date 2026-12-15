/**
 * Mobile Number + User-Chosen Password Sign In / Create Account Modal
 * No OTP, no SMS timers, no webcam face-scan.
 * Used by NGO / Rescue Staff and Donors across index.html and dashboard.html.
 */
(function (global) {
  'use strict';

  function getT() {
    return global.FloodI18n ? global.FloodI18n.t : (k) => k;
  }

  function ensureModalMounted() {
    const root = document.getElementById('auth-modal-root');
    if (!root || root.dataset.mounted === 'true') return;
    root.dataset.mounted = 'true';

    root.innerHTML = `
      <div id="auth-modal-backdrop" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
        <div class="modal-dialog">
          <button type="button" id="auth-modal-close" class="modal-close-btn" aria-label="Close modal">&times;</button>

          <div style="margin-bottom:0.9rem; padding-right:2rem;">
            <h2 id="auth-modal-title" class="section-title" data-i18n="authTitle">
              NGO &amp; Donor Sign In
            </h2>
            <p class="section-subtitle" data-i18n="authDesc">
              Sign in or create an account with your 10-digit mobile number and password to dispatch rescue teams and coordinate aid.
            </p>
          </div>

          <div class="tabs-row" role="tablist">
            <button type="button" class="tab-btn auth-tab-btn active" data-tab="login" data-i18n="tabLogin">
              Sign In
            </button>
            <button type="button" class="tab-btn auth-tab-btn" data-tab="register" data-i18n="tabRegister">
              Create Account
            </button>
          </div>

          <!-- Sign In Form -->
          <div id="panel-login">
            <form id="login-form">
              <div class="form-group">
                <label class="form-label" for="login-mobile" data-i18n="mobileLabel">Mobile Number</label>
                <input
                  id="login-mobile"
                  type="tel"
                  class="form-control"
                  data-i18n-placeholder="mobilePlaceholder"
                  placeholder="Enter 10-digit mobile number"
                  required
                />
              </div>
              <div class="form-group">
                <label class="form-label" for="login-password" data-i18n="passwordLabel">Password</label>
                <input
                  id="login-password"
                  type="password"
                  class="form-control"
                  data-i18n-placeholder="passwordPlaceholder"
                  placeholder="Enter password (min 6 characters)"
                  required
                />
              </div>
              <button type="submit" id="btn-login-submit" class="btn btn-ngo" style="width:100%;" data-i18n="btnLogin">
                Sign In
              </button>
            </form>
          </div>

          <!-- Create Account Form (Mobile Number + User-Chosen Password) -->
          <div id="panel-register" class="hidden">
            <form id="register-form">
              <div class="form-group">
                <label class="form-label" for="reg-org-name" data-i18n="orgNameLabel">Name / Organization</label>
                <input
                  id="reg-org-name"
                  type="text"
                  class="form-control"
                  data-i18n-placeholder="orgNamePlaceholder"
                  placeholder="e.g., Rapid Relief Foundation / Volunteer Name"
                  required
                />
              </div>

              <div class="grid-2" style="gap:0.75rem;">
                <div class="form-group">
                  <label class="form-label" for="reg-role" data-i18n="roleLabel">Responder / Donor Role</label>
                  <select id="reg-role" class="form-select">
                    <option value="NGO Staff" data-i18n="roleNGO">NGO Staff</option>
                    <option value="Rescue Volunteer" data-i18n="roleVolunteer">Rescue Volunteer</option>
                    <option value="Field Coordinator" data-i18n="roleCoordinator">Field Coordinator</option>
                    <option value="Donor" data-i18n="roleDonor">Relief Donor</option>
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label" for="reg-mobile" data-i18n="mobileLabel">Mobile Number</label>
                  <input
                    id="reg-mobile"
                    type="tel"
                    class="form-control"
                    data-i18n-placeholder="mobilePlaceholder"
                    placeholder="Enter 10-digit mobile number"
                    required
                  />
                </div>
              </div>

              <div class="grid-2" style="gap:0.75rem;">
                <div class="form-group">
                  <label class="form-label" for="reg-password" data-i18n="passwordLabel">Password</label>
                  <input
                    id="reg-password"
                    type="password"
                    class="form-control"
                    data-i18n-placeholder="passwordPlaceholder"
                    placeholder="Choose a password (min 6 characters)"
                    required
                  />
                </div>
                <div class="form-group">
                  <label class="form-label" for="reg-confirm-password" data-i18n="confirmPasswordLabel">Confirm Password</label>
                  <input id="reg-confirm-password" type="password" class="form-control" placeholder="Re-enter password" required />
                </div>
              </div>

              <button type="submit" id="btn-register-submit" class="btn btn-ngo" style="width:100%;" data-i18n="btnCreateAccount">
                Create Account
              </button>
            </form>
          </div>
        </div>
      </div>
    `;

    if (global.FloodI18n) {
      global.FloodI18n.applyTranslations();
    }

    bindModalEvents();
  }

  function switchTab(tab) {
    document.querySelectorAll('#auth-modal-backdrop .auth-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    const loginPanel = document.getElementById('panel-login');
    const regPanel = document.getElementById('panel-register');
    if (loginPanel) loginPanel.classList.toggle('hidden', tab !== 'login');
    if (regPanel) regPanel.classList.toggle('hidden', tab !== 'register');
  }

  function openModal(defaultTab = 'login') {
    ensureModalMounted();
    switchTab(defaultTab);
    const backdrop = document.getElementById('auth-modal-backdrop');
    if (backdrop) {
      backdrop.classList.remove('hidden');
      const firstInput = backdrop.querySelector(
        defaultTab === 'register' ? '#reg-org-name' : '#login-mobile'
      );
      if (firstInput) setTimeout(() => firstInput.focus(), 40);
    }
  }

  function closeModal() {
    const backdrop = document.getElementById('auth-modal-backdrop');
    if (backdrop) backdrop.classList.add('hidden');
  }

  function bindModalEvents() {
    const backdrop = document.getElementById('auth-modal-backdrop');
    const closeBtn = document.getElementById('auth-modal-close');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (backdrop) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    document.querySelectorAll('#auth-modal-backdrop .auth-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    const loginForm = document.getElementById('login-form');
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = getT();
      const { showToast } = global.FloodApp;
      const mobile = global.FloodStore.normalizeMobile(document.getElementById('login-mobile').value);
      const password = document.getElementById('login-password').value;

      if (mobile.length !== 10 || !password) {
        showToast('Enter your 10-digit mobile number and password.', 'warning');
        return;
      }

      const submitBtn = document.getElementById('btn-login-submit');
      submitBtn.disabled = true;
      try {
        await global.FloodStore.loginUser(mobile, password);
        showToast(t('signedInToast'), 'success');
        loginForm.reset();
        closeModal();
      } catch (err) {
        showToast(err.message || t('invalidCreds'), 'error');
      } finally {
        submitBtn.disabled = false;
      }
    });

    const regForm = document.getElementById('register-form');
    regForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = getT();
      const { showToast } = global.FloodApp;
      const orgName = document.getElementById('reg-org-name').value.trim();
      const role = document.getElementById('reg-role').value;
      const mobile = global.FloodStore.normalizeMobile(document.getElementById('reg-mobile').value);
      const password = document.getElementById('reg-password').value;
      const confirm = document.getElementById('reg-confirm-password').value;

      if (!orgName) {
        showToast('Please enter your Name or Organization.', 'warning');
        return;
      }
      if (mobile.length !== 10) {
        showToast('Enter a valid 10-digit mobile number.', 'warning');
        return;
      }
      if (password.length < 6) {
        showToast('Password must be at least 6 characters.', 'warning');
        return;
      }
      if (password !== confirm) {
        showToast('Passwords do not match.', 'error');
        return;
      }

      const submitBtn = document.getElementById('btn-register-submit');
      submitBtn.disabled = true;
      try {
        await global.FloodStore.registerUser({
          mobile_no: mobile,
          password,
          org_name: orgName,
          role
        });
        showToast(t('regSuccessMsg'), 'success');
        regForm.reset();
        closeModal();
      } catch (err) {
        showToast(err.message || 'Account creation failed', 'error');
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    ensureModalMounted();
    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('.js-open-auth-modal');
      if (trigger) {
        e.preventDefault();
        openModal(trigger.dataset.authTab || 'login');
      }
    });
  });

  global.FloodAuth = {
    openModal,
    closeModal
  };
})(window);
