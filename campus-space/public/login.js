function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function init() {
  let selectedRole = 'hod';

  const deptSelect = document.getElementById('loginDeptSelect');
  const deptSelectWrap = document.getElementById('loginDeptSelectWrap');
  const hodDeptSection = document.getElementById('hodDeptSection');
  const quickGrid = document.getElementById('loginDeptQuickGrid');
  const hodHintBox = document.getElementById('hodHintBox');
  const adminHintBox = document.getElementById('adminHintBox');
  const submitBtn = document.getElementById('loginSubmitBtn');
  const errorBox = document.getElementById('separateLoginError');
  const passwordInput = document.getElementById('loginPasswordInput');
  const togglePwdBtn = document.getElementById('togglePwdBtn');
  const form = document.getElementById('separateLoginForm');

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.classList.remove('hidden');
  }

  togglePwdBtn.addEventListener('click', () => {
    const isHidden = passwordInput.type === 'password';
    passwordInput.type = isHidden ? 'text' : 'password';
    togglePwdBtn.textContent = isHidden ? 'Hide' : 'Show';
  });

  // If already logged in, redirect straight to the management panel
  try {
    const meRes = await fetch('/api/auth/me');
    if (meRes.ok) {
      const meData = await meRes.json();
      if (meData.user) {
        window.location.href = '/?tab=admin';
        return;
      }
    }
  } catch {
    // ignore
  }

  try {
    const res = await fetch('/api/departments');
    if (!res.ok) {
      throw new Error('Could not load departments from server.');
    }
    const { departments } = await res.json();

    deptSelect.innerHTML = departments
      .map(
        (d) =>
          `<option value="${escapeHtml(d.code)}">${escapeHtml(d.code)} — ${escapeHtml(d.name)}</option>`
      )
      .join('');

    quickGrid.innerHTML = departments
      .map(
        (d) => `
        <button type="button" class="dept-pill-btn" data-dept="${escapeHtml(d.code)}">
          <strong>${escapeHtml(d.code)}</strong>
          <span>${escapeHtml(d.name)}</span>
        </button>
      `
      )
      .join('');
  } catch {
    showError(
      'Unable to reach Campus Space server. Start the server with "npm start" and open http://localhost:3000/login.'
    );
  }

  function syncActiveCard() {
    const selected = deptSelect.value;
    quickGrid.querySelectorAll('.dept-pill-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dept === selected);
    });
  }

  quickGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-dept]');
    if (!btn) return;
    deptSelect.value = btn.dataset.dept;
    syncActiveCard();
    passwordInput.focus();
  });

  deptSelect.addEventListener('change', syncActiveCard);
  syncActiveCard();

  function setRole(role) {
    selectedRole = role;
    document.querySelectorAll('[data-login-role]').forEach((btn) => {
      const active = btn.dataset.loginRole === role;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    const isHod = role === 'hod';
    hodDeptSection.classList.toggle('hidden', !isHod);
    deptSelectWrap.classList.toggle('hidden', !isHod);
    deptSelect.required = isHod;
    hodHintBox.classList.toggle('hidden', !isHod);
    adminHintBox.classList.toggle('hidden', isHod);
    submitBtn.textContent = isHod ? 'Sign In as HOD' : 'Sign In as Admin';
    errorBox.classList.add('hidden');
    passwordInput.value = '';
    passwordInput.focus();
  }

  document.querySelectorAll('[data-login-role]').forEach((btn) => {
    btn.addEventListener('click', () => setRole(btn.dataset.loginRole));
  });

  document.querySelectorAll('[data-fill-pwd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setRole('hod');
      deptSelect.value = btn.dataset.fillDept;
      syncActiveCard();
      passwordInput.value = btn.dataset.fillPwd;
    });
  });

  document.querySelectorAll('[data-fill-admin]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setRole('admin');
      passwordInput.value = btn.dataset.fillAdmin;
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.classList.add('hidden');
    const department_code = selectedRole === 'hod' ? deptSelect.value : '';
    const password = passwordInput.value;

    submitBtn.disabled = true;
    const origText = submitBtn.textContent;
    submitBtn.textContent = 'Signing in...';

    try {
      const loginRes = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: selectedRole, department_code, password }),
      });
      const data = await loginRes.json().catch(() => ({}));
      if (!loginRes.ok) {
        showError(data.error || 'Login failed. Please check your password.');
        submitBtn.disabled = false;
        submitBtn.textContent = origText;
        return;
      }
      window.location.href = '/?tab=admin';
    } catch (err) {
      showError(err.message || 'Network error.');
      submitBtn.disabled = false;
      submitBtn.textContent = origText;
    }
  });
}

init();
