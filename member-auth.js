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
      <label>New password<input name="password" type="password" minlength="12" maxlength="256" autocomplete="new-password" required></label>
      <label>Confirm password<input name="confirmation" type="password" minlength="12" maxlength="256" autocomplete="new-password" required></label>
      <p>Use at least 12 characters.</p>
      <p role="status"></p>
      <button type="submit">Set password</button>
    </form>`;
  const form = page.querySelector('form');
  const status = page.querySelector('[role="status"]');
  const button = form.querySelector('button');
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
