/* Quartz Eon sign-in page */
(() => {
  const auth = window.QEAuth;
  const $ = (id) => document.getElementById(id);
  const title = $('title'), lead = $('lead'), actions = $('actions'), google = $('google');
  if (!auth) return;

  google.addEventListener('click', () => {
    google.disabled = true;
    google.querySelector('span').textContent = 'Opening Google…';
    auth.signIn('/login/');
  });

  const err = auth.error();
  if (err) { lead.textContent = err; lead.dataset.kind = 'error'; }

  if (!auth.signedIn()) return;
  auth.user().then((u) => {
    if (!u) return;
    const first = (u.name || '').split(' ')[0];
    title.textContent = first ? `Hi, ${first}` : 'You are signed in';
    lead.textContent = `Signed in as ${u.email}`;
    delete lead.dataset.kind;

    auth.memberId().then((id) => {
      if (!id) return;
      const tag = document.createElement('p');
      tag.className = 'member-id';
      const b = document.createElement('b');
      b.textContent = id;
      tag.append('Your ID ', b);
      lead.after(tag);
    });

    const home = document.createElement('a');
    home.className = 'btn btn-dark';
    home.href = '/';
    home.textContent = 'Go to home';
    const out = document.createElement('button');
    out.className = 'btn btn-light';
    out.type = 'button';
    out.textContent = 'Sign out';
    out.addEventListener('click', () => { auth.signOut(); location.reload(); });
    actions.replaceChildren(home, out);
  });
})();
