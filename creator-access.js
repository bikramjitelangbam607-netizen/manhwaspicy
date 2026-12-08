async function creatorRequest(action, body) {
  const response = await fetch('/api/creator/' + action, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}

function loadEditorScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(Error('Could not load the Creator Editor.')); };
    document.head.append(script);
  });
}
let creatorScripts;

async function showCreatorAccess(container) {
  const gate = document.createElement('section');
  gate.className = 'creator creator-access';
  gate.innerHTML = '<h1>Creator sign-in</h1><p role="status">Checking creator access…</p>';
  container.replaceChildren(gate);
  const status = gate.querySelector('[role=status]');
  try {
    const session = await creatorRequest('session');
    if (!gate.isConnected) return;
    if (session.signedIn) {
      creatorScripts ??= loadEditorScript('/creator-import.js').then(() => loadEditorScript('/creator.js'));
      try { await creatorScripts; } catch (error) { creatorScripts = undefined; throw error; }
      if (!gate.isConnected) return;
      await renderCreator(container);
      const editor = container.querySelector('.creator');
      if (!editor || location.hash !== '#creator') return;
      const logout = document.createElement('button');
      logout.className = 'chip';
      logout.textContent = 'Sign out';
      logout.onclick = async () => {
        try { await creatorRequest('logout', {}); location.reload(); }
        catch (error) { logout.textContent = error.message + ' Retry sign-out'; }
      };
      editor.prepend(logout);
      attachHomepageLayout(editor);
      return;
    }
    status.textContent = '';
    const form = document.createElement('form');
    form.innerHTML = '<label>Username <input name="username" autocomplete="username" maxlength="64" required></label><label>Password <input name="password" type="password" autocomplete="current-password" maxlength="256" required></label><button class="action">Sign in</button>';
    const button = form.querySelector('button');
    form.onsubmit = async event => {
      event.preventDefault();
      button.disabled = true;
      try {
        await creatorRequest('login', Object.fromEntries(new FormData(form)));
        if (gate.isConnected) await showCreatorAccess(container);
      } catch (error) { status.textContent = error.message; }
      finally { button.disabled = false; }
    };
    gate.insertBefore(form, status);
  } catch { status.textContent = 'Creator sign-in is unavailable. Reload to try again.'; }
}
