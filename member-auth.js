let passwordInputSequence = 0;

export function addPasswordVisibility(form) {
  for (const input of form.querySelectorAll('input[type="password"]')) {
    const label = input.closest('label');
    const caption = label.textContent.trim().toLowerCase();
    const field = document.createElement('div');
    field.className = 'member-password-field';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'member-password-visibility';
    input.id ||= 'member-password-' + (++passwordInputSequence);
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    button.setAttribute('aria-controls', input.id);
    label.before(field);
    field.append(label, button);

    const update = visible => {
      input.type = visible ? 'text' : 'password';
      const action = (visible ? 'Hide ' : 'Show ') + caption;
      button.setAttribute('aria-label', action);
      button.title = action;
      button.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>${visible ? '<path d="m4 3 16 18"/>' : ''}</svg>`;
    };
    button.onclick = () => update(input.type === 'password');
    form.addEventListener('reset', () => update(false));
    update(false);
  }
}

const demoNames = new Set(['admin', 'pro', 'sammyb', 'board', 'pool', 'lga']);

export async function memberSignIn(db, account, password) {
  const username = account.trim().toLowerCase();
  if (username.includes('@') || demoNames.has(username)) {
    const email = demoNames.has(username) ? username + '@lgcc-demo.example' : username;
    return db.auth.signInWithPassword({ email, password });
  }
  const { data, error } = await db.functions.invoke('member-onboarding', {
    body: { action: 'sign-in', username, password }
  });
  if (error || !data?.access_token || !data.refresh_token) {
    return { data: null, error: new Error('Check your username and password and try again.') };
  }
  return db.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
}

export function openPasswordSetup(db, token, openPage, onReady) {
  const page = document.createElement('section');
  page.innerHTML = `<h2>Set up your member account</h2>
    <p data-username hidden></p>
    <p data-link-status role="status">Checking your setup link…</p>
    <form hidden>
      <label>New password<input name="password" type="password" minlength="8" maxlength="256" autocomplete="new-password" required></label>
      <label>Confirm password<input name="confirmation" type="password" minlength="8" maxlength="256" autocomplete="new-password" required></label>
      <p>Use at least 8 characters.</p>
      <p role="status"></p>
      <button type="submit">Set password</button>
    </form>`;
  const form = page.querySelector('form');
  addPasswordVisibility(form);
  const status = form.querySelector('[role="status"]');
  const button = form.querySelector('[type="submit"]');
  form.onsubmit = async event => {
    event.preventDefault();
    if (form.elements.password.value !== form.elements.confirmation.value) {
      status.textContent = 'The passwords must match.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Setting your password…';
    try {
      const { data, error } = await db.functions.invoke('member-onboarding', {
        body: { action: 'setup', token, password: form.elements.password.value }
      });
      if (error || !data?.username) {
        const result = await error?.context?.json?.().catch(() => null);
        status.textContent = result?.message || 'Could not set your password. Try again, or contact the club office.';
        return;
      }
      form.reset();
      onReady(page, data.username);
    } catch {
      status.textContent = 'Could not reach account setup. Try again.';
    } finally {
      button.disabled = false;
    }
  };
  openPage(page);
  void showUsername();

  async function showUsername() {
    const linkStatus = page.querySelector('[data-link-status]');
    try {
      if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid link');
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
      const hash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
      const { data: username, error } = await db.rpc('member_setup_username', { p_hash: hash });
      if (error) throw error;
      if (!username) {
        linkStatus.textContent = 'This setup link has expired or was already used. Contact the club office if you need another link.';
        return;
      }
      const display = page.querySelector('[data-username]');
      const name = document.createElement('strong');
      name.textContent = username;
      display.append('Your username is ', name, '. Use it when you sign in after setting your password.');
      display.hidden = false;
      linkStatus.hidden = true;
      form.hidden = false;
    } catch {
      linkStatus.textContent = 'Could not check this setup link. Reopen the email link or contact the club office.';
    }
  }
}

export function openChangePassword(db, openPage, onBack) {
  const page = document.createElement('section');
  page.className = 'member-account';
  page.innerHTML = `<div class="lgcc-card-header">
      <button type="button" data-password-back>← My Account</button>
      <h2>Change Password</h2>
    </div>
    <form class="account-panel">
      <label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
      <label>New password<input name="password" type="password" minlength="8" maxlength="256" autocomplete="new-password" required></label>
      <label>Confirm new password<input name="confirmation" type="password" minlength="8" maxlength="256" autocomplete="new-password" required></label>
      <p>Use at least 8 characters.</p>
      <p role="status"></p>
      <button type="submit">Change password</button>
    </form>
    <div class="account-panel" data-password-success hidden>
      <p role="status">Your password has been changed.</p>
      <button type="button" data-password-done>Back to My Account</button>
    </div>`;
  const form = page.querySelector('form');
  addPasswordVisibility(form);
  const status = form.querySelector('[role="status"]');
  const submit = form.querySelector('[type="submit"]');
  const back = page.querySelector('[data-password-back]');
  const done = page.querySelector('[data-password-done]');
  back.onclick = done.onclick = () => onBack(page);

  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const { current, password, confirmation } = form.elements;
    if (password.value !== confirmation.value) {
      status.textContent = 'The new passwords must match.';
      return;
    }
    if (password.value === current.value) {
      status.textContent = 'Choose a password different from your current one.';
      return;
    }

    const currentPassword = current.value;
    const newPassword = password.value;
    submit.disabled = back.disabled = true;
    status.textContent = 'Changing your password…';
    try {
      const { data: { user }, error: userError } = await db.auth.getUser();
      if (userError || !user?.email) {
        status.textContent = 'Sign in again to change your password.';
        return;
      }
      const verified = await db.auth.signInWithPassword({ email: user.email, password: currentPassword });
      if (verified.error || verified.data.user?.id !== user.id) {
        status.textContent = verified.error?.code === 'invalid_credentials'
          ? 'The current password is incorrect.'
          : verified.error?.status === 429
            ? 'Too many attempts. Wait a few minutes and try again.'
            : 'Could not verify your current password. Try again.';
        return;
      }
      const { error } = await db.auth.updateUser({
        password: newPassword, current_password: currentPassword
      });
      if (error) {
        status.textContent = error.code === 'weak_password'
          ? 'Choose a stronger password and try again.'
          : 'Could not change your password. Try again or contact the club office.';
        return;
      }
      form.reset();
      form.hidden = true;
      page.querySelector('[data-password-success]').hidden = false;
      done.focus();
    } catch {
      status.textContent = 'Could not reach the password service. Try again.';
    } finally {
      submit.disabled = back.disabled = false;
    }
  };

  openPage(page);
}

export async function signOutToPublicSite(db, button, reportError) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    const { error } = await db.auth.signOut();
    if (error) throw error;
    window.location.replace('/');
  } catch {
    button.disabled = false;
    reportError('Could not sign out. Please try again.');
  }
}
