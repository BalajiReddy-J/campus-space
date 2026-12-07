function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function init() {
  const deptSelect = document.getElementById('hodDeptSelect');
  const quickGrid = document.getElementById('deptQuickGrid');
  const errorBox = document.getElementById('hodLoginError');
  const passwordInput = document.getElementById('hodPasswordInput');
  const toggleBtn = document.getElementById('toggleHodPwdBtn');
  const form = document.getElementById('hodLoginForm');

  toggleBtn.addEventListener('click', () => {
    const isHidden = passwordInput.type === 'password';
    passwordInput.type = isHidden ? 'text' : 'password';
    toggleBtn.textContent = isHidden ? 'Hide' : 'Show';
  });

  // If already logged in as HOD or Admin, redirect to main portal
  try {
    const meRes = await fetch('/api/auth/me');
    const meData = await meRes.json();
    if (meData.user) {
      window.location.href = '/?tab=admin';
      return;
    }
  } catch {
    // ignore
  }

  try {
    const res = await fetch('/api/departments');
    if (!res.ok) throw new Error('Could not load departments.');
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
    errorBox.textContent =
      'Unable to reach Campus Space server. Start the server with "npm start" and open http://localhost:3000/hod-login.';
    errorBox.classList.remove('hidden');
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
    document.getElementById('hodPasswordInput').focus();
  });

  deptSelect.addEventListener('change', syncActiveCard);
  syncActiveCard();

  document.querySelectorAll('[data-fill-pwd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      deptSelect.value = btn.dataset.fillDept;
      syncActiveCard();
      passwordInput.value = btn.dataset.fillPwd;
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.classList.add('hidden');
    const department_code = deptSelect.value;
    const password = document.getElementById('hodPasswordInput').value;

    try {
      const loginRes = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'hod', department_code, password }),
      });
      const data = await loginRes.json().catch(() => ({}));
      if (!loginRes.ok) {
        errorBox.textContent = data.error || 'Login failed.';
        errorBox.classList.remove('hidden');
        return;
      }
      window.location.href = '/?tab=admin';
    } catch (err) {
      errorBox.textContent = err.message || 'Network error.';
      errorBox.classList.remove('hidden');
    }
  });
}

init();
