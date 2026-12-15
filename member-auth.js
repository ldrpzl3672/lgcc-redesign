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
    <form>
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
}
