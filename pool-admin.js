const dashboard = './admin?department=pool';
const badgePrefix = 'lgcc-pool:';
const centralTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit'
});

function node(tag, text) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  return element;
}

function button(text, action) {
  const element = node('button', text);
  element.type = 'button';
  element.onclick = action;
  return element;
}

function section(container, title, markup) {
  const panel = node('section');
  panel.className = 'pool-panel';
  panel.innerHTML = markup;
  panel.prepend(node('h3', title));
  container.append(panel);
  return panel;
}

async function request(db, action, args = {}) {
  const { data, error } = await db.rpc('pool_timekeeping', { p_action: action, ...args });
  if (error) throw error;
  return data;
}

export function poolContext(db) {
  return request(db, 'context');
}

export async function showPoolStatus(db, container, composeNotice) {
  const panel = section(container, 'Pool status', '<p role="status">Loading pool status…</p><div class="choices"></div><div data-closure></div>');
  const status = panel.querySelector('[role=status]');
  const choices = panel.querySelector('.choices');
  const closure = panel.querySelector('[data-closure]');
  const labels = { open: 'Open', closed: 'Closed', temporarily_closed: 'Temporarily closed' };
  const { data, error } = await db.from('facility_status').select('status,detail').eq('facility', 'pool').single();
  if (error) {
    status.textContent = 'Could not load the pool status.';
    return;
  }
  let current = data.status;
  let detail = data.detail;
  status.textContent = '';
  draw();

  function draw() {
    choices.replaceChildren();
    closure.replaceChildren();
    for (const [value, label] of Object.entries(labels)) {
      const control = button(label, () => {
        if (value === 'temporarily_closed') showClosureForm();
        else if (value !== current) void save(value, '');
      });
      control.className = 'choice ' + (value === current ? 'selected ' : '') +
        ({open: 'green', closed: 'red', temporarily_closed: 'amber'})[value];
      control.setAttribute('aria-pressed', String(value === current));
      choices.append(control);
    }
    if (detail) closure.append(node('p', detail));
    if (labels[current]) {
      closure.append(button('Send pool notice', () => composeNotice(notice(), '✓', 'pool', false)));
    }
  }

  function notice() {
    if (current === 'open') return 'The pool is open.';
    if (current === 'closed') return 'The pool is closed.';
    return 'The pool is temporarily closed' + (detail ? ' for ' + detail.toLowerCase() : '') + '.';
  }

  function showClosureForm() {
    const form = node('form');
    form.innerHTML = '<label>Reason <select name="reason" required><option value="">Choose a reason</option><option value="chemical treatment">Chemical treatment</option><option value="weather">Weather</option><option value="maintenance">Maintenance</option><option value="other">Other</option></select></label><div class="choices"><button>Save temporary closure</button></div>';
    if ([...form.elements.reason.options].some(option => option.value === detail)) form.elements.reason.value = detail;
    form.querySelector('.choices').append(button('Cancel', draw));
    form.onsubmit = event => {
      event.preventDefault();
      void save('temporarily_closed', form.elements.reason.value === 'other' ? '' : form.elements.reason.value);
    };
    closure.replaceChildren(form);
  }

  async function save(value, reason) {
    panel.querySelectorAll('button,select').forEach(control => control.disabled = true);
    status.textContent = 'Saving…';
    const { error } = await db.rpc('set_club_facility_status', {
      p_facility: 'pool', p_status: value, p_detail: reason
    });
    if (error) {
      status.textContent = error.message;
      panel.querySelectorAll('button,select').forEach(control => control.disabled = false);
      return;
    }
    current = value;
    detail = reason;
    status.textContent = 'Pool status saved.';
    draw();
    composeNotice(notice(), '✓', 'pool');
  }
}

export async function showPoolStaffAdmin(db, container, context) {
  const panel = section(container, 'Pool Staff & Attendance', '<div class="choices"><a href="./admin?department=pool&view=check-in">Open check-in screen</a></div><form data-create><h4>Create a staff login</h4><label>Name<input name="staffName" maxlength="100" required></label><label>Email<input type="email" name="email" maxlength="254" required autocomplete="off"></label><label>Password<input type="password" name="password" minlength="12" maxlength="72" required autocomplete="new-password"></label><div class="choices"><button type="button" data-generate>Generate password</button><button>Create login</button></div><p role="status"></p></form><form data-schedule><h4>Assign a daily manager</h4><label>Date<input type="date" name="date" required></label><label>Manager<select name="manager"></select></label><button>Save manager</button><p role="status"></p></form><h4>Staff logins</h4><div data-roster></div>');
  const create = panel.querySelector('[data-create]');
  const createStatus = create.querySelector('[role=status]');
  const schedule = panel.querySelector('[data-schedule]');
  const scheduleStatus = schedule.querySelector('[role=status]');
  const roster = panel.querySelector('[data-roster]');
  const date = schedule.elements.date;
  const manager = schedule.elements.manager;
  const saveManager = schedule.querySelector('button');
  let revision = 0;
  date.min = date.value = context.today;
  date.onchange = () => void refresh();

  panel.querySelector('[data-generate]').onclick = () => {
    const random = crypto.getRandomValues(new Uint8Array(18));
    create.elements.password.type = 'text';
    create.elements.password.value = btoa(String.fromCharCode(...random)) + '!a7';
  };

  create.onsubmit = async event => {
    event.preventDefault();
    const submit = create.querySelector('button:not([type=button])');
    submit.disabled = true;
    createStatus.textContent = 'Creating login…';
    try {
      const { error } = await db.functions.invoke('create-pool-staff', { body: {
        name: create.elements.staffName.value, email: create.elements.email.value,
        password: create.elements.password.value
      } });
      if (error) {
        const body = await error.context?.json?.().catch(() => null);
        throw new Error(body?.message || 'Could not create the staff login.');
      }
      createStatus.textContent = 'Login created. Give the employee this email, password and the Pool Staff sign-in link.';
      const link = node('a', ' Pool Staff sign-in');
      link.href = dashboard;
      createStatus.append(link);
      create.elements.password.type = 'text';
      await refresh();
    } catch (error) {
      createStatus.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  };

  schedule.onsubmit = async event => {
    event.preventDefault();
    saveManager.disabled = date.disabled = manager.disabled = true;
    try {
      await request(db, 'assign', { p_date: date.value, p_employee: manager.value || null });
      await refresh(manager.value ? 'Manager assigned.' : 'Manager cleared.');
    } catch (error) {
      scheduleStatus.textContent = error.message;
      saveManager.disabled = manager.disabled = false;
    } finally {
      date.disabled = false;
    }
  };

  async function refresh(message = '') {
    const version = ++revision;
    saveManager.disabled = manager.disabled = true;
    try {
      const data = await request(db, 'schedule', { p_date: date.value || context.today });
      if (version !== revision) return;
      manager.replaceChildren(new Option('No manager assigned', ''));
      roster.replaceChildren();
      for (const employee of data.staff) {
        if (employee.active) manager.append(new Option(employee.name, employee.id));
        const card = node('article');
        card.className = 'member-tile';
        card.append(node('strong', employee.name), node('p', employee.email));
        if (employee.active) {
          const disable = button('Deactivate login', async () => {
            if (!confirm('Deactivate Pool Staff access for ' + employee.name + '?')) return;
            disable.disabled = true;
            try {
              await request(db, 'deactivate', { p_employee: employee.id });
              await refresh();
            } catch (error) {
              scheduleStatus.textContent = error.message;
              disable.disabled = false;
            }
          });
          card.append(disable);
        } else card.append(node('p', 'Inactive'));
        roster.append(card);
      }
      if (!data.staff.length) roster.textContent = 'No Pool Staff logins yet.';
      if ([...manager.options].some(option => option.value === data.assigned)) manager.value = data.assigned;
      scheduleStatus.textContent = message;
      saveManager.disabled = manager.disabled = false;
    } catch (error) {
      if (version === revision) scheduleStatus.textContent = error.message;
    }
  }
  await refresh();
}

export async function showPoolBadge(container, context) {
  if (!context.badge) return;
  const panel = section(container, 'My staff QR code', '<p>Show this badge to the manager when you arrive.</p>');
  const { qrcode } = await import('./vendor/pool-qrcode.mjs');
  const qr = qrcode(0, 'M');
  qr.addData(badgePrefix + context.badge);
  qr.make();
  const img = node('img');
  img.src = qr.createDataURL(8, 32);
  img.alt = 'Pool Staff QR badge for ' + context.staff_name;
  img.className = 'pool-badge';
  const download = node('a', 'Save QR badge');
  download.href = img.src;
  download.download = 'lgcc-pool-staff-badge.gif';
  panel.append(node('strong', context.staff_name), img, download);
}

export async function showPoolCheckIn(db, container, context) {
  const panel = section(container, 'Pool Staff Check-in', '<p>Scan a staff badge as each employee arrives.</p><div class="choices"><button type="button" data-start>Start camera</button><button type="button" data-stop hidden>Stop camera</button></div><video data-camera playsinline muted hidden></video><label>Or open a QR image<input type="file" accept="image/*" data-image></label><p data-scan-status role="status"></p><h4>Arrivals</h4><div data-attendance></div>');
  const result = panel.querySelector('[data-scan-status]');
  const list = panel.querySelector('[data-attendance]');
  const date = node('input');
  date.type = 'date';
  date.value = context.today;
  date.max = context.today;
  date.onchange = () => void refresh();
  if (context.coordinator) {
    const label = node('label', 'Attendance date');
    label.append(date);
    list.before(label);
  }
  const start = panel.querySelector('[data-start]');
  const stop = panel.querySelector('[data-stop]');
  const video = panel.querySelector('video');
  const canvas = node('canvas');
  const pixels = canvas.getContext('2d', { willReadFrequently: true });
  let stream;
  let timer;
  let cameraAttempt = 0;
  let busy = false;
  let attendanceRevision = 0;
  let lastCode = '';
  let lastScan = 0;

  async function refresh() {
    const version = ++attendanceRevision;
    try {
      const data = await request(db, 'attendance', { p_date: date.value || context.today });
      if (version !== attendanceRevision) return;
      list.replaceChildren();
      if (data.manager_name) list.append(node('p', 'Manager today · ' + data.manager_name));
      for (const entry of data.arrivals) {
        const card = node('div', entry.name + ' · ' + centralTime.format(new Date(entry.at)));
        card.className = 'member-tile';
        list.append(card);
      }
      if (!data.arrivals.length) list.append(node('p', 'No arrivals recorded for this date.'));
    } catch (error) {
      if (version === attendanceRevision) list.textContent = error.message;
    }
  }

  async function submit(value) {
    if (!value || busy) return;
    if (!/^lgcc-pool:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
      result.textContent = 'Use an LGCC Pool Staff badge.';
      return;
    }
    if (lastCode === value && Date.now() - lastScan < 4000) return;
    lastCode = value;
    lastScan = Date.now();
    busy = true;
    try {
      const saved = await request(db, 'check-in', { p_code: value.slice(badgePrefix.length) });
      const time = centralTime.format(new Date(saved.at));
      result.textContent = saved.name + (saved.duplicate ? ' already checked in at ' : ' checked in at ') + time + '.';
      if (date.value === context.today) await refresh();
    } catch (error) {
      result.textContent = error.message;
    } finally {
      busy = false;
    }
  }

  function decode(source, width, height) {
    const scale = Math.min(1, 1000 / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    pixels.drawImage(source, 0, 0, canvas.width, canvas.height);
    const image = pixels.getImageData(0, 0, canvas.width, canvas.height);
    return window.jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data;
  }

  function closeCamera() {
    cameraAttempt++;
    clearInterval(timer);
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
    video.hidden = stop.hidden = true;
    start.disabled = false;
  }

  start.onclick = async () => {
    const attempt = ++cameraAttempt;
    start.disabled = true;
    try {
      await import('./vendor/pool-jsqr.js');
      if (cameraAttempt !== attempt || document.hidden || !panel.isConnected) return;
      const camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (cameraAttempt !== attempt || document.hidden || !panel.isConnected) {
        camera.getTracks().forEach(track => track.stop());
        return;
      }
      stream = camera;
      video.srcObject = stream;
      video.hidden = stop.hidden = false;
      await video.play();
      if (cameraAttempt !== attempt) return;
      result.textContent = 'Point the camera at a staff QR badge.';
      timer = setInterval(() => {
        if (!panel.isConnected) return closeCamera();
        if (!busy && video.videoWidth) void submit(decode(video, video.videoWidth, video.videoHeight));
      }, 250);
    } catch {
      if (attempt !== cameraAttempt) return;
      closeCamera();
      result.textContent = 'Camera unavailable. Allow camera access or open a QR image.';
    }
  };
  stop.onclick = closeCamera;
  window.addEventListener('pagehide', closeCamera, { once: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) closeCamera(); });
  panel.querySelector('[data-image]').onchange = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || busy) return;
    const url = URL.createObjectURL(file);
    try {
      await import('./vendor/pool-jsqr.js');
      const image = new Image();
      image.src = url;
      await image.decode();
      const code = decode(image, image.naturalWidth, image.naturalHeight);
      if (code) await submit(code);
      else result.textContent = 'No QR code was found in that image.';
    } catch {
      result.textContent = 'Could not read that image. Try the camera or another image.';
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  await refresh();
}
