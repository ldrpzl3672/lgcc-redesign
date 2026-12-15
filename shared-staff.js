export function openSharedStaffLogins(db, openEditor, closeEditor) {
  const panel = document.createElement('section');
  panel.className = 'full-editor';
  panel.innerHTML = `<button type="button" data-back>‹ System Settings</button>
    <h3>Shared staff logins</h3>
    <p>Create a username and password for staff who do not have a club membership. Each login opens one department.</p>
    <form>
      <label for="shared-staff-department">Department</label><select id="shared-staff-department" name="department" required>
        <option value="">Choose a department</option>
        <option value="restaurant">Restaurant</option>
        <option value="pro_shop">Pro Shop</option>
        <option value="pool">Pool</option>
        <option value="lga">LGA</option>
      </select>
      <label>Username<input name="username" placeholder="rest9999" autocomplete="off" autocapitalize="none" spellcheck="false" minlength="4" maxlength="32" pattern="[a-zA-Z][a-zA-Z0-9_\u005C-]{3,31}" required></label>
      <label>Password<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="72" required></label>
      <button type="button" data-generate>Generate a password</button>
      <label class="closed-toggle"><input name="showPassword" type="checkbox"> Show password</label>
      <button type="submit">Create staff login</button>
    </form>
    <p role="status"></p>`;
  panel.querySelector('[data-back]').onclick = () => closeEditor(panel);
  const form = panel.querySelector('form');
  const fields = form.elements;
  const status = panel.querySelector('[role="status"]');
  const submit = form.querySelector('[type="submit"]');
  fields.showPassword.onchange = () => {
    fields.password.type = fields.showPassword.checked ? 'text' : 'password';
  };
  form.querySelector('[data-generate]').onclick = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    fields.password.value = btoa(String.fromCharCode(...bytes)) + '!a7';
    fields.showPassword.checked = true;
    fields.showPassword.onchange();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    status.textContent = 'Creating staff login…';
    try {
      const { data, error } = await db.functions.invoke('member-onboarding', {
        body: {
          action: 'create-shared-staff',
          username: fields.username.value.trim().toLowerCase(),
          department: fields.department.value,
          password: fields.password.value
        }
      });
      if (error || !data?.username) {
        const result = await error?.context?.json?.().catch(() => null);
        status.textContent = result?.message || 'Could not create the staff login.';
        return;
      }
      status.textContent = 'Created ' + data.username + '. Staff can use this username and password at the admin sign-in.';
      form.querySelectorAll('input, select, button').forEach(input => {
        if (input !== fields.showPassword) input.disabled = true;
      });
      return;
    } catch {
      status.textContent = 'Could not reach account setup. Try again.';
    } finally {
      if (!fields.username.disabled) submit.disabled = false;
    }
  };
  openEditor(panel);
}
