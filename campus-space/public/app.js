const state = {
  user: null,
  activeTab: 'availability',
  statusFilter: '',
  ttViewMode: 'grid',
  departments: [],
  classrooms: [],
  roomsAvailability: [],
};

function offsetDateISO(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function nextMondayISO() {
  const d = new Date();
  const day = d.getDay();
  const delta = day === 0 ? 1 : 8 - day;
  return offsetDateISO(delta);
}

function todayISO() {
  return offsetDateISO(0);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3800);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });

  if (tabName === 'timetables') loadTimetables();
  if (tabName === 'bookings') loadBookings();
  if (tabName === 'admin') loadAdminPanel();
}

function applyAuthUI() {
  const user = state.user;
  const authBadge = document.getElementById('authBadge');
  const hodLoginLink = document.getElementById('hodLoginLink');
  const loginPageLink = document.getElementById('loginPageLink');
  const logoutBtn = document.getElementById('logoutBtn');
  const adminTabBtn = document.getElementById('adminTabBtn');
  const adminTabLabel = document.getElementById('adminTabLabel');
  const classroomsCard = document.getElementById('adminClassroomsCard');

  if (user) {
    authBadge.textContent =
      user.role === 'hod'
        ? `HOD (${user.department_code})`
        : 'Campus Admin';
    authBadge.classList.remove('hidden');
    hodLoginLink.classList.add('hidden');
    loginPageLink.classList.add('hidden');
    logoutBtn.classList.remove('hidden');
    adminTabBtn.classList.remove('hidden');
    adminTabLabel.textContent =
      user.role === 'hod' ? `HOD Panel (${user.department_code})` : 'Admin Panel';
    classroomsCard.classList.toggle('hidden', user.role !== 'admin');
    loadPendingCount();
  } else {
    authBadge.classList.add('hidden');
    hodLoginLink.classList.remove('hidden');
    loginPageLink.classList.remove('hidden');
    logoutBtn.classList.add('hidden');
    adminTabBtn.classList.add('hidden');
    if (state.activeTab === 'admin') {
      switchTab('availability');
    }
  }
}

async function fetchSession() {
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
  } catch {
    state.user = null;
  }
  applyAuthUI();
}

async function loadMetadata() {
  const [{ departments }, { classrooms }] = await Promise.all([
    api('/api/departments'),
    api('/api/classrooms'),
  ]);
  state.departments = departments;
  state.classrooms = classrooms;

  const deptSelectIds = [
    'filterDept',
    'ttFilterDept',
    'bookingDept',
    'adminRoomDept',
    'adminTtDept',
    'loginDept',
  ];
  for (const id of deptSelectIds) {
    const el = document.getElementById(id);
    if (!el) continue;
    const hasAll = id.startsWith('filter') || id.startsWith('ttFilter');
    el.innerHTML = hasAll ? '<option value="">All Departments</option>' : '';
    for (const d of departments) {
      const opt = document.createElement('option');
      opt.value = d.code;
      opt.textContent = `${d.code} — ${d.name}`;
      el.appendChild(opt);
    }
  }

  const buildings = [...new Set(classrooms.map((c) => c.building))].sort();
  const buildingSelect = document.getElementById('filterBuilding');
  buildingSelect.innerHTML = '<option value="">All Buildings</option>';
  for (const b of buildings) {
    const opt = document.createElement('option');
    opt.value = b;
    opt.textContent = b;
    buildingSelect.appendChild(opt);
  }

  const adminTtRoom = document.getElementById('adminTtRoom');
  adminTtRoom.innerHTML = '';
  for (const r of classrooms) {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = `${r.room_number} — ${r.name}`;
    adminTtRoom.appendChild(opt);
  }
}

async function loadAvailability() {
  const date = document.getElementById('filterDate').value || todayISO();
  const startTime = document.getElementById('filterStart').value || '10:00';
  const endTime = document.getElementById('filterEnd').value || '11:30';
  const department = document.getElementById('filterDept').value;
  const building = document.getElementById('filterBuilding').value;
  const minCapacity = document.getElementById('filterCapacity').value;
  const q = document.getElementById('filterSearch').value;

  const params = new URLSearchParams({
    date,
    startTime,
    endTime,
    department,
    building,
    minCapacity,
    status: state.statusFilter,
    q,
  });

  try {
    const data = await api(`/api/availability?${params.toString()}`);
    state.roomsAvailability = data.rooms;

    document.getElementById('kpiTotal').textContent = data.summary.total;
    document.getElementById('kpiGreen').textContent = data.summary.green;
    document.getElementById('kpiRed').textContent = data.summary.red;
    document.getElementById('kpiYellow').textContent = data.summary.yellow;

    const weekday = new Date(`${date}T00:00:00`).toLocaleDateString('en-US', {
      weekday: 'long',
    });
    document.getElementById('selectedDayLabel').textContent =
      `${weekday}, ${date} • ${startTime}–${endTime}`;

    renderRoomsGrid(data.rooms);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

function renderMiniTimeline(roomId, daySlots = [], selStart, selEnd) {
  const minStart = 8 * 60; // 08:00
  const minEnd = 17 * 60; // 17:00
  const span = minEnd - minStart;

  const toPct = (mins) =>
    Math.max(0, Math.min(100, ((mins - minStart) / span) * 100));

  const slotHtml = (daySlots || [])
    .map((s) => {
      const left = toPct(timeToMinutes(s.startTime));
      const right = toPct(timeToMinutes(s.endTime));
      const width = Math.max(1.5, right - left);
      const title = `${s.startTime}–${s.endTime}: ${s.title}`;
      return `<span class="mini-slot ${s.status}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%" title="${escapeHtml(title)}"></span>`;
    })
    .join('');

  const winLeft = toPct(timeToMinutes(selStart));
  const winRight = toPct(timeToMinutes(selEnd));
  const winWidth = Math.max(2, winRight - winLeft);

  return `
    <div class="mini-timeline-wrap">
      <div class="mini-timeline-label">
        <span>08:00</span>
        <span>Day Timeline (click to inspect)</span>
        <span>17:00</span>
      </div>
      <div class="mini-timeline" data-schedule-room="${roomId}" title="Click to view full day schedule">
        ${slotHtml}
        <span class="mini-window-marker" style="left:${winLeft.toFixed(2)}%;width:${winWidth.toFixed(2)}%"></span>
      </div>
    </div>
  `;
}

function renderRoomsGrid(rooms) {
  const grid = document.getElementById('roomsGrid');
  if (!rooms.length) {
    grid.innerHTML =
      '<div class="empty-state">No classrooms match the selected filters and status.</div>';
    return;
  }

  const selStart = document.getElementById('filterStart').value || '10:40';
  const selEnd = document.getElementById('filterEnd').value || '11:35';

  grid.innerHTML = rooms
    .map((room) => {
      const { status, statusLabel, conflicts } = room.availability;
      const isOccupied = status === 'red';
      const conflictHtml = conflicts.length
        ? `<div class="conflict-box ${status}">
            ${conflicts
              .map(
                (c) =>
                  `<div><strong>${escapeHtml(c.startTime)}–${escapeHtml(c.endTime)}</strong>: ${escapeHtml(c.title)} <br/><span class="muted">${escapeHtml(c.detail)}</span></div>`
              )
              .join('')}
          </div>`
        : '';

      const amenitiesHtml = room.amenitiesList
        .map((a) => `<span class="amenity-tag">${escapeHtml(a)}</span>`)
        .join('');

      return `
        <article class="room-card status-${status}">
          <div class="room-card-top">
            <div>
              <div class="room-code">${escapeHtml(room.room_number)} • ${escapeHtml(room.department_code)}</div>
              <h3 class="room-title">${escapeHtml(room.name)}</h3>
            </div>
            <span class="status-pill pill-${status}">${escapeHtml(statusLabel)}</span>
          </div>

          <div class="room-meta">
            <span>${escapeHtml(room.building)}, ${escapeHtml(room.floor)}</span>
            <span>Capacity: <strong>${room.capacity}</strong></span>
            <span>${escapeHtml(room.room_type)}</span>
          </div>

          ${renderMiniTimeline(room.id, room.daySlots, selStart, selEnd)}

          <div class="amenities-list">${amenitiesHtml}</div>

          ${conflictHtml}

          <div class="room-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-schedule-room="${room.id}">
              Day Schedule
            </button>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-book-room="${room.id}"
              ${isOccupied ? 'disabled title="Room is occupied during this slot"' : ''}
            >
              ${isOccupied ? 'Occupied' : 'Request Booking'}
            </button>
          </div>
        </article>
      `;
    })
    .join('');
}

function openBookingDialog(roomId) {
  const room = state.roomsAvailability.find((r) => r.id === Number(roomId));
  if (!room) return;

  document.getElementById('bookingRoomId').value = room.id;
  document.getElementById('bookingRoomSubtitle').textContent =
    `${room.room_number} — ${room.name} (${room.building}, Capacity ${room.capacity})`;

  document.getElementById('bookingDate').value =
    document.getElementById('filterDate').value || todayISO();
  document.getElementById('bookingStart').value =
    document.getElementById('filterStart').value || '10:00';
  document.getElementById('bookingEnd').value =
    document.getElementById('filterEnd').value || '11:30';

  const warning = document.getElementById('bookingOverlapWarning');
  warning.classList.toggle('hidden', room.availability.status !== 'yellow');

  document.getElementById('bookingDialog').showModal();
}

async function openScheduleDialog(roomId) {
  const date = document.getElementById('filterDate').value || todayISO();
  try {
    const data = await api(`/api/classrooms/${roomId}/schedule?date=${date}`);
    document.getElementById('scheduleRoomTitle').textContent =
      `${data.classroom.room_number} — ${data.classroom.name}`;
    document.getElementById('scheduleRoomSubtitle').textContent =
      `${data.dayOfWeek}, ${data.date} • ${data.classroom.building}`;

    const container = document.getElementById('scheduleTimeline');
    if (!data.items.length) {
      container.innerHTML =
        '<p class="muted">No classes or booking requests scheduled for this day. Room is open all day.</p>';
    } else {
      container.innerHTML = data.items
        .map(
          (item) => `
          <div class="timeline-item ${item.status}">
            <div><strong>${escapeHtml(item.startTime)} – ${escapeHtml(item.endTime)}</strong> • ${escapeHtml(item.title)}</div>
            <div class="muted">${escapeHtml(item.subtitle)}</div>
          </div>
        `
        )
        .join('');
    }
    document.getElementById('scheduleDialog').showModal();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderTimetableGrid(timetables) {
  const wrap = document.getElementById('timetableGridWrap');
  if (!timetables.length) {
    wrap.innerHTML = '<div class="empty-state">No timetable entries match the selected filters.</div>';
    return;
  }

  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const selectedDay = document.getElementById('ttFilterDay').value;
  const activeDays = selectedDay ? days.filter((d) => d === selectedDay) : days;

  const buckets = [
    { label: '08:30 – 09:25', min: '08:00', max: '09:25' },
    { label: '09:25 – 10:20', min: '09:25', max: '10:35' },
    { label: '10:40 – 12:30', min: '10:35', max: '12:45' },
    { label: '13:25 – 15:15', min: '12:45', max: '15:15' },
    { label: '15:15 – 16:05', min: '15:15', max: '18:00' },
  ];

  const rowsHtml = activeDays
    .map((day) => {
      const dayItems = timetables.filter((t) => t.day_of_week === day);
      const cells = buckets
        .map((b) => {
          const matches = dayItems.filter(
            (t) => t.start_time >= b.min && t.start_time < b.max
          );
          if (!matches.length) return '<td class="muted">—</td>';
          return `<td>${matches
            .map(
              (m) => `
            <div class="tt-slot-card">
              <strong>${escapeHtml(m.subject_code)} • ${escapeHtml(m.room_number)}</strong>
              <span>${escapeHtml(m.subject_name)}</span>
              <span>${escapeHtml(m.start_time)}–${escapeHtml(m.end_time)} • ${escapeHtml(m.department_code)}</span>
            </div>`
            )
            .join('')}</td>`;
        })
        .join('');
      return `<tr><td class="tt-day-cell">${escapeHtml(day)}</td>${cells}</tr>`;
    })
    .join('');

  wrap.innerHTML = `
    <table class="tt-matrix">
      <thead>
        <tr>
          <th>Day</th>
          ${buckets.map((b) => `<th>${b.label}</th>`).join('')}
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}

async function loadTimetables() {
  const dept = document.getElementById('ttFilterDept').value;
  const day = document.getElementById('ttFilterDay').value;
  const params = new URLSearchParams({ department: dept, day });
  try {
    const { timetables } = await api(`/api/timetables?${params.toString()}`);

    const gridWrap = document.getElementById('timetableGridWrap');
    const listWrap = document.getElementById('timetableListWrap');
    gridWrap.classList.toggle('hidden', state.ttViewMode !== 'grid');
    listWrap.classList.toggle('hidden', state.ttViewMode !== 'list');

    renderTimetableGrid(timetables);

    const tbody = document.getElementById('timetableBody');
    if (!timetables.length) {
      tbody.innerHTML =
        '<tr><td colspan="7" class="muted">No timetable entries found.</td></tr>';
      return;
    }
    tbody.innerHTML = timetables
      .map(
        (t) => `
        <tr>
          <td><strong>${escapeHtml(t.day_of_week)}</strong></td>
          <td>${escapeHtml(t.start_time)} – ${escapeHtml(t.end_time)}</td>
          <td>${escapeHtml(t.room_number)} (${escapeHtml(t.building)})</td>
          <td>${escapeHtml(t.department_code)}</td>
          <td><strong>${escapeHtml(t.subject_code)}</strong> — ${escapeHtml(t.subject_name)}</td>
          <td>${escapeHtml(t.faculty_name)}</td>
          <td>${escapeHtml(t.semester)}</td>
        </tr>
      `
      )
      .join('');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadBookings() {
  const status = document.getElementById('bookingStatusFilter').value;
  const params = new URLSearchParams({ status });
  try {
    const { bookings } = await api(`/api/bookings?${params.toString()}`);
    const tbody = document.getElementById('bookingsBody');
    if (!bookings.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="muted">No booking requests found.</td></tr>';
      return;
    }

    const statusMap = {
      pending: { cls: 'pill-yellow', label: 'Pending (Yellow)' },
      approved: { cls: 'pill-red', label: 'Approved (Occupied)' },
      rejected: { cls: 'pill-green', label: 'Rejected' },
    };

    tbody.innerHTML = bookings
      .map((b) => {
        const badge = statusMap[b.status] || { cls: '', label: b.status };
        return `
          <tr>
            <td><strong>${escapeHtml(b.booking_date)}</strong><br/><span class="muted">${escapeHtml(b.start_time)} – ${escapeHtml(b.end_time)}</span></td>
            <td>${escapeHtml(b.room_number)}<br/><span class="muted">${escapeHtml(b.classroom_name)}</span></td>
            <td><strong>${escapeHtml(b.event_title)}</strong><br/><span class="muted">${escapeHtml(b.purpose || '—')}</span></td>
            <td>${escapeHtml(b.requester_name)}<br/><span class="muted">${escapeHtml(b.department_code)} • ${escapeHtml(b.requester_email)}</span></td>
            <td><span class="status-pill ${badge.cls}">${badge.label}</span></td>
            <td>${escapeHtml(b.admin_remarks || '—')}</td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadPendingCount() {
  if (!state.user) return;
  try {
    const { bookings } = await api('/api/bookings?status=pending');
    const visible =
      state.user.role === 'hod'
        ? bookings.filter((b) => {
            const room = state.classrooms.find((c) => c.id === b.classroom_id);
            return room && room.department_code === state.user.department_code;
          })
        : bookings;
    document.getElementById('pendingBadge').textContent = visible.length;
  } catch {
    // ignore
  }
}

async function loadAdminPanel() {
  if (!state.user) return;
  try {
    const [{ bookings }, { classrooms }, { timetables }] = await Promise.all([
      api('/api/bookings?status=pending'),
      api('/api/classrooms'),
      api('/api/timetables'),
    ]);

    const isHod = state.user.role === 'hod';
    const hodDept = state.user.department_code;

    const visibleBookings = isHod
      ? bookings.filter((b) => {
          const room = classrooms.find((c) => c.id === b.classroom_id);
          return room && room.department_code === hodDept;
        })
      : bookings;

    document.getElementById('pendingBadge').textContent = visibleBookings.length;

    const pendingEl = document.getElementById('adminPendingList');
    if (!visibleBookings.length) {
      pendingEl.innerHTML = isHod
        ? `<p class="muted">No pending booking requests for ${escapeHtml(hodDept)} classrooms.</p>`
        : '<p class="muted">No pending booking requests to review.</p>';
    } else {
      pendingEl.innerHTML = visibleBookings
        .map(
          (b) => `
          <div class="pending-item" data-booking-id="${b.id}">
            <div>
              <div><strong>${escapeHtml(b.event_title)}</strong> • <span class="room-code">${escapeHtml(b.room_number)}</span></div>
              <div class="muted">${escapeHtml(b.booking_date)} (${escapeHtml(b.start_time)}–${escapeHtml(b.end_time)}) • ${escapeHtml(b.requester_name)} (${escapeHtml(b.department_code)})</div>
              <div class="muted">${escapeHtml(b.purpose || 'No additional notes')}</div>
            </div>
            <div class="pending-actions">
              <input type="text" placeholder="Optional remarks" data-remarks-for="${b.id}" />
              <button type="button" class="btn btn-approve btn-sm" data-review-id="${b.id}" data-decision="approved">Approve</button>
              <button type="button" class="btn btn-reject btn-sm" data-review-id="${b.id}" data-decision="rejected">Reject</button>
            </div>
          </div>
        `
        )
        .join('');
    }

    const adminTtDept = document.getElementById('adminTtDept');
    if (isHod) {
      adminTtDept.value = hodDept;
      adminTtDept.disabled = true;
    } else {
      adminTtDept.disabled = false;
    }

    const roomsList = document.getElementById('adminRoomsList');
    roomsList.innerHTML = classrooms
      .map(
        (r) => `
        <li>
          <span><strong>${escapeHtml(r.room_number)}</strong> — ${escapeHtml(r.name)} (${r.capacity} seats)</span>
          <button type="button" class="btn btn-secondary btn-sm" data-delete-room="${r.id}">Remove</button>
        </li>
      `
      )
      .join('');

    const visibleTimetables = isHod
      ? timetables.filter((t) => t.department_code === hodDept)
      : timetables;

    const ttList = document.getElementById('adminTtList');
    ttList.innerHTML = visibleTimetables
      .slice(0, 20)
      .map(
        (t) => `
        <li>
          <span><strong>${escapeHtml(t.day_of_week)} ${escapeHtml(t.start_time)}–${escapeHtml(t.end_time)}</strong> • ${escapeHtml(t.room_number)} (${escapeHtml(t.subject_code)})</span>
          <button type="button" class="btn btn-secondary btn-sm" data-delete-tt="${t.id}">Remove</button>
        </li>
      `
      )
      .join('');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function wireEvents() {
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    applyAuthUI();
    showToast('Logged out.', 'info');
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('.kpi-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.statusFilter = card.dataset.statusFilter || '';
      document.querySelectorAll('.kpi-card').forEach((c) => {
        c.classList.toggle('active', c === card);
      });
      loadAvailability();
    });
  });

  document
    .getElementById('availabilityFilterForm')
    .addEventListener('submit', (e) => {
      e.preventDefault();
      loadAvailability();
    });

  ['filterDate', 'filterStart', 'filterEnd', 'filterDept', 'filterBuilding'].forEach(
    (id) => {
      document.getElementById(id).addEventListener('change', loadAvailability);
    }
  );

  let searchTimer = null;
  document.getElementById('filterSearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadAvailability, 180);
  });
  document.getElementById('filterCapacity').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadAvailability, 180);
  });

  // Quick Date Presets
  document.querySelectorAll('[data-date-offset], [data-date-next]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document
        .querySelectorAll('[data-date-offset], [data-date-next]')
        .forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const val =
        btn.dataset.dateNext === 'monday'
          ? nextMondayISO()
          : offsetDateISO(Number(btn.dataset.dateOffset || 0));
      document.getElementById('filterDate').value = val;
      loadAvailability();
    });
  });

  // Quick Period Presets
  document.querySelectorAll('[data-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-slot]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const [start, end] = btn.dataset.slot.split('-');
      document.getElementById('filterStart').value = start;
      document.getElementById('filterEnd').value = end;
      loadAvailability();
    });
  });

  // Quick Amenity / Capacity Chips
  document.getElementById('amenityChipsBar').addEventListener('click', (e) => {
    const btn = e.target.closest('.chip-btn');
    if (!btn) return;
    document
      .querySelectorAll('#amenityChipsBar .chip-btn')
      .forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    if (btn.dataset.quickCap) {
      document.getElementById('filterSearch').value = '';
      document.getElementById('filterCapacity').value = btn.dataset.quickCap;
    } else {
      document.getElementById('filterCapacity').value = '';
      document.getElementById('filterSearch').value = btn.dataset.quickQuery || '';
    }
    loadAvailability();
  });

  // Reset Filters
  document.getElementById('resetFiltersBtn').addEventListener('click', () => {
    document.getElementById('filterDate').value = todayISO();
    document.getElementById('filterStart').value = '10:40';
    document.getElementById('filterEnd').value = '11:35';
    document.getElementById('filterDept').value = '';
    document.getElementById('filterBuilding').value = '';
    document.getElementById('filterCapacity').value = '';
    document.getElementById('filterSearch').value = '';
    state.statusFilter = '';
    document.querySelectorAll('.kpi-card').forEach((c) => {
      c.classList.toggle('active', c.dataset.statusFilter === '');
    });
    document.querySelectorAll('#amenityChipsBar .chip-btn').forEach((b, idx) => {
      b.classList.toggle('active', idx === 0);
    });
    loadAvailability();
  });

  // Timetable Grid vs List toggle
  document.querySelectorAll('[data-tt-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.ttViewMode = btn.dataset.ttView;
      document.querySelectorAll('[data-tt-view]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      loadTimetables();
    });
  });

  // Booking Quick-Title Presets
  document.getElementById('bookingTitlePresets').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-title-preset]');
    if (!btn) return;
    document.getElementById('bookingTitle').value = btn.dataset.titlePreset;
  });

  document.getElementById('roomsGrid').addEventListener('click', (e) => {
    const bookBtn = e.target.closest('[data-book-room]');
    if (bookBtn) {
      openBookingDialog(bookBtn.dataset.bookRoom);
      return;
    }
    const schedBtn = e.target.closest('[data-schedule-room]');
    if (schedBtn) {
      openScheduleDialog(schedBtn.dataset.scheduleRoom);
    }
  });

  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeDialog).close();
    });
  });

  document.getElementById('bookingForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          classroom_id: Number(document.getElementById('bookingRoomId').value),
          booking_date: document.getElementById('bookingDate').value,
          start_time: document.getElementById('bookingStart').value,
          end_time: document.getElementById('bookingEnd').value,
          requester_name: document.getElementById('bookingName').value,
          requester_email: document.getElementById('bookingEmail').value,
          department_code: document.getElementById('bookingDept').value,
          event_title: document.getElementById('bookingTitle').value,
          purpose: document.getElementById('bookingPurpose').value,
        }),
      });
      document.getElementById('bookingDialog').close();
      document.getElementById('bookingForm').reset();
      showToast('Booking request submitted (Status: Pending / Yellow).', 'success');
      await loadAvailability();
      loadPendingCount();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('ttFilterDept').addEventListener('change', loadTimetables);
  document.getElementById('ttFilterDay').addEventListener('change', loadTimetables);
  document
    .getElementById('bookingStatusFilter')
    .addEventListener('change', loadBookings);

  document
    .getElementById('adminPendingList')
    .addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-review-id]');
      if (!btn) return;
      const id = btn.dataset.reviewId;
      const decision = btn.dataset.decision;
      const remarksInput = document.querySelector(`[data-remarks-for="${id}"]`);
      try {
        await api(`/api/bookings/${id}/review`, {
          method: 'PATCH',
          body: JSON.stringify({
            decision,
            admin_remarks: remarksInput ? remarksInput.value : '',
          }),
        });
        showToast(`Request ${decision}.`, 'success');
        await loadAdminPanel();
        loadAvailability();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

  document
    .getElementById('addClassroomForm')
    .addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/api/classrooms', {
          method: 'POST',
          body: JSON.stringify(Object.fromEntries(fd.entries())),
        });
        e.target.reset();
        showToast('Classroom added.', 'success');
        await loadMetadata();
        await loadAdminPanel();
        loadAvailability();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

  document
    .getElementById('adminRoomsList')
    .addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-delete-room]');
      if (!btn) return;
      try {
        await api(`/api/classrooms/${btn.dataset.deleteRoom}`, {
          method: 'DELETE',
        });
        showToast('Classroom removed.', 'success');
        await loadMetadata();
        await loadAdminPanel();
        loadAvailability();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

  document
    .getElementById('addTimetableForm')
    .addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      if (state.user && state.user.role === 'hod') {
        payload.department_code = state.user.department_code;
      }
      try {
        await api('/api/timetables', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        e.target.reset();
        showToast('Timetable entry added.', 'success');
        await loadAdminPanel();
        loadAvailability();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

  document
    .getElementById('adminTtList')
    .addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-delete-tt]');
      if (!btn) return;
      try {
        await api(`/api/timetables/${btn.dataset.deleteTt}`, {
          method: 'DELETE',
        });
        showToast('Timetable entry removed.', 'success');
        await loadAdminPanel();
        loadAvailability();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
}

async function init() {
  document.getElementById('filterDate').value = todayISO();
  wireEvents();
  await loadMetadata();
  await fetchSession();
  await loadAvailability();

  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('tab') === 'admin' && state.user) {
    switchTab('admin');
  }
}

init();
