const authView = document.querySelector('#auth-view');
const dashboard = document.querySelector('#dashboard');
const loginForm = document.querySelector('#login-form');
const loginPasswordToggle = document.querySelector('#toggle-login-password');
const resetForm = document.querySelector('#reset-form');
const showResetFormButton = document.querySelector('#show-reset-form');
const cancelPasswordResetButton = document.querySelector('#cancel-password-reset');
const setupForm = document.querySelector('#setup-form');
const unavailableView = document.querySelector('#auth-unavailable');
const authMessage = document.querySelector('#auth-message');
const dashboardMessage = document.querySelector('#dashboard-message');
const editorMessage = document.querySelector('#editor-message');
const editorCard = document.querySelector('#editor-card');
const postForm = document.querySelector('#post-form');
const publicationList = document.querySelector('#publication-list');
const attachmentBox = document.querySelector('#attachment-box');
const attachmentList = document.querySelector('#attachment-list');

let currentPostId = null;
let publications = [];

async function api(url, options = {}) {
  const headers = new Headers(options.headers || {});
  const isFormData = options.body instanceof FormData;
  if (options.body && !isFormData) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
    body: options.body && !isFormData ? JSON.stringify(options.body) : options.body,
  });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || 'La demande n’a pas abouti.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function setMessage(element, text = '', kind = '') {
  element.textContent = text;
  element.classList.toggle('is-error', kind === 'error');
  element.classList.toggle('is-success', kind === 'success');
}

function showDashboard(email) {
  authView.hidden = true;
  dashboard.hidden = false;
  document.querySelector('#admin-email').textContent = email;
  refreshPublications();
}

function showLogin() {
  dashboard.hidden = true;
  authView.hidden = false;
  editorCard.hidden = true;
  loginForm.hidden = false;
  resetForm.hidden = true;
  setupForm.hidden = true;
  unavailableView.hidden = true;
}

function dateLabel(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(date);
}

function makeButton(label, className, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

function findPublication(id) {
  return publications.find((publication) => publication.id === id);
}

function renderPublications() {
  publicationList.replaceChildren();
  if (publications.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-publications';
    const title = document.createElement('strong');
    title.textContent = 'Aucune publication pour le moment';
    const copy = document.createElement('p');
    copy.textContent = 'Créez une annonce ou une actualité pour commencer.';
    empty.append(title, copy);
    publicationList.append(empty);
    return;
  }

  publications.forEach((publication) => {
    const row = document.createElement('article');
    row.className = 'publication-row';
    const main = document.createElement('div');
    main.className = 'publication-main';
    const meta = document.createElement('div');
    meta.className = 'publication-meta';
    const status = document.createElement('span');
    status.className = `status-pill ${publication.status === 'published' ? 'status-published' : 'status-draft'}`;
    status.textContent = publication.status === 'published' ? 'Publié' : 'Brouillon';
    const date = document.createElement('span');
    date.className = 'publication-date';
    date.textContent = publication.status === 'published'
      ? `Publié le ${dateLabel(publication.published_at)}`
      : `Modifié le ${dateLabel(publication.updated_at)}`;
    meta.append(status, date);
    const title = document.createElement('h3');
    title.textContent = publication.title;
    const summary = document.createElement('p');
    summary.textContent = publication.summary || 'Sans résumé';
    main.append(meta, title, summary);

    const actions = document.createElement('div');
    actions.className = 'publication-actions';
    actions.append(makeButton('Modifier', 'small-button', () => openEditor(publication)));
    if (publication.status === 'published') {
      const preview = document.createElement('a');
      preview.className = 'small-button';
      preview.href = `/actualite.html?slug=${encodeURIComponent(publication.slug)}`;
      preview.target = '_blank';
      preview.rel = 'noopener';
      preview.textContent = 'Voir en ligne';
      actions.append(preview);
      actions.append(makeButton('Dépublier', 'small-button', () => changeStatus(publication, 'draft')));
    } else {
      actions.append(makeButton('Publier', 'small-button', () => changeStatus(publication, 'published')));
    }
    actions.append(makeButton('Supprimer', 'small-button danger', () => deletePublication(publication)));
    row.append(main, actions);
    publicationList.append(row);
  });
}

async function refreshPublications() {
  try {
    const data = await api('/api/admin/posts');
    publications = Array.isArray(data.publications) ? data.publications : [];
    renderPublications();
    if (currentPostId) renderAttachments(findPublication(currentPostId));
    setMessage(dashboardMessage);
  } catch (error) {
    if (error.status === 401) return showLogin();
    setMessage(dashboardMessage, error.message, 'error');
  }
}

function renderAttachments(publication) {
  attachmentList.replaceChildren();
  (publication?.media || []).forEach((media) => {
    const item = document.createElement('li');
    item.className = 'attachment-item';
    const name = document.createElement('span');
    name.className = 'attachment-name';
    name.textContent = media.fileName;
    const remove = makeButton('Retirer', 'attachment-delete', async () => {
      if (!window.confirm(`Retirer le fichier « ${media.fileName} » ?`)) return;
      try {
        await api(`/api/admin/media/${encodeURIComponent(media.id)}`, { method: 'DELETE' });
        await refreshPublications();
      } catch (error) { setMessage(editorMessage, error.message, 'error'); }
    });
    item.append(name, remove);
    attachmentList.append(item);
  });
}

function openEditor(publication = null) {
  currentPostId = publication?.id || null;
  postForm.reset();
  document.querySelector('#post-title').value = publication?.title || '';
  document.querySelector('#post-summary').value = publication?.summary || '';
  document.querySelector('#post-content').value = publication?.content || '';
  document.querySelector('#editor-title').textContent = publication ? 'Modifier la publication' : 'Nouvelle publication';
  attachmentBox.hidden = !currentPostId;
  renderAttachments(publication);
  setMessage(editorMessage);
  editorCard.hidden = false;
  editorCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.querySelector('#post-title').focus({ preventScroll: true });
}

async function changeStatus(publication, status) {
  const action = status === 'published' ? 'publier' : 'dépublier';
  if (!window.confirm(`Voulez-vous ${action} « ${publication.title} » ?`)) return;
  try {
    await api(`/api/admin/posts/${encodeURIComponent(publication.id)}`, {
      method: 'PUT',
      body: { title: publication.title, summary: publication.summary, content: publication.content, status },
    });
    await refreshPublications();
    setMessage(dashboardMessage, status === 'published' ? 'Publication mise en ligne.' : 'Publication retirée du site public.', 'success');
  } catch (error) { setMessage(dashboardMessage, error.message, 'error'); }
}

async function deletePublication(publication) {
  if (!window.confirm(`Supprimer définitivement « ${publication.title} » et ses pièces jointes ?`)) return;
  try {
    await api(`/api/admin/posts/${encodeURIComponent(publication.id)}`, { method: 'DELETE' });
    if (currentPostId === publication.id) editorCard.hidden = true;
    await refreshPublications();
    setMessage(dashboardMessage, 'Publication supprimée.', 'success');
  } catch (error) { setMessage(dashboardMessage, error.message, 'error'); }
}

loginPasswordToggle.addEventListener('click', () => {
  const passwordInput = document.querySelector('#login-password');
  const visible = passwordInput.type === 'password';
  passwordInput.type = visible ? 'text' : 'password';
  loginPasswordToggle.textContent = visible ? 'Masquer' : 'Afficher';
  loginPasswordToggle.setAttribute('aria-label', visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
  loginPasswordToggle.setAttribute('aria-pressed', String(visible));
});

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = loginForm.querySelector('[type="submit"]');
  submit.disabled = true;
  setMessage(authMessage, 'Connexion en cours…');
  try {
    const data = await api('/api/admin/login', {
      method: 'POST',
      body: { email: loginForm.elements.email.value, password: loginForm.elements.password.value },
    });
    loginForm.reset();
    setMessage(authMessage);
    showDashboard(data.admin.email);
  } catch (error) { setMessage(authMessage, error.message, 'error'); }
  finally { submit.disabled = false; }
});

showResetFormButton.addEventListener('click', () => {
  loginForm.hidden = true;
  resetForm.hidden = false;
  setMessage(authMessage);
});

cancelPasswordResetButton.addEventListener('click', () => {
  resetForm.hidden = true;
  loginForm.hidden = false;
  setMessage(authMessage);
});

resetForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = resetForm.querySelector('[type="submit"]');
  const email = resetForm.elements.email.value;
  submit.disabled = true;
  setMessage(authMessage, 'Réinitialisation en cours…');
  try {
    const data = await api('/api/admin/password-reset', {
      method: 'POST',
      body: {
        resetKey: resetForm.elements.resetKey.value,
        email,
        password: resetForm.elements.password.value,
      },
    });
    resetForm.reset();
    resetForm.hidden = true;
    loginForm.hidden = false;
    loginForm.elements.email.value = email;
    setMessage(authMessage, data.message, 'success');
  } catch (error) { setMessage(authMessage, error.message, 'error'); }
  finally { submit.disabled = false; }
});

setupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = setupForm.querySelector('[type="submit"]');
  submit.disabled = true;
  setMessage(authMessage, 'Création du compte en cours…');
  try {
    const data = await api('/api/admin/setup', {
      method: 'POST',
      body: {
        setupKey: setupForm.elements.setupKey.value,
        email: setupForm.elements.email.value,
        password: setupForm.elements.password.value,
      },
    });
    setupForm.reset();
    setMessage(authMessage);
    showDashboard(data.admin.email);
  } catch (error) { setMessage(authMessage, error.message, 'error'); }
  finally { submit.disabled = false; }
});

document.querySelector('#new-post-button').addEventListener('click', () => openEditor());
document.querySelector('#close-editor').addEventListener('click', () => { editorCard.hidden = true; });
document.querySelector('#cancel-editor').addEventListener('click', () => { editorCard.hidden = true; });

postForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = event.submitter?.dataset.status || 'draft';
  const buttons = [...postForm.querySelectorAll('button[type="submit"]')];
  buttons.forEach((button) => { button.disabled = true; });
  setMessage(editorMessage, 'Enregistrement en cours…');
  const body = {
    title: postForm.elements.title.value,
    summary: postForm.elements.summary.value,
    content: postForm.elements.content.value,
    status,
  };
  try {
    const result = currentPostId
      ? await api(`/api/admin/posts/${encodeURIComponent(currentPostId)}`, { method: 'PUT', body })
      : await api('/api/admin/posts', { method: 'POST', body });
    currentPostId = result.publication.id;
    attachmentBox.hidden = false;
    document.querySelector('#editor-title').textContent = 'Modifier la publication';
    await refreshPublications();
    setMessage(editorMessage, status === 'published' ? 'Publication mise en ligne sur le site.' : 'Brouillon enregistré.', 'success');
  } catch (error) { setMessage(editorMessage, error.message, 'error'); }
  finally { buttons.forEach((button) => { button.disabled = false; }); }
});

document.querySelector('#upload-file-button').addEventListener('click', async () => {
  const input = document.querySelector('#post-file');
  const file = input.files?.[0];
  if (!currentPostId) return setMessage(editorMessage, 'Enregistrez d’abord la publication avant d’ajouter un fichier.', 'error');
  if (!file) return setMessage(editorMessage, 'Choisissez une image ou un document.', 'error');
  if (file.size > 10 * 1024 * 1024) return setMessage(editorMessage, 'La taille maximale par fichier est de 10 Mo.', 'error');
  const button = document.querySelector('#upload-file-button');
  button.disabled = true;
  setMessage(editorMessage, 'Envoi du fichier en cours…');
  try {
    const formData = new FormData();
    formData.append('file', file);
    await api(`/api/admin/posts/${encodeURIComponent(currentPostId)}/media`, { method: 'POST', body: formData });
    input.value = '';
    await refreshPublications();
    setMessage(editorMessage, 'Fichier ajouté.', 'success');
  } catch (error) { setMessage(editorMessage, error.message, 'error'); }
  finally { button.disabled = false; }
});

document.querySelector('#logout-button').addEventListener('click', async () => {
  try { await api('/api/admin/logout', { method: 'POST' }); }
  finally { showLogin(); }
});

async function initialize() {
  try {
    const data = await api('/api/admin/me');
    showDashboard(data.admin.email);
    return;
  } catch (error) {
    if (error.status !== 401) {
      unavailableView.hidden = false;
      return;
    }
  }
  try {
    const status = await api('/api/admin/setup-status');
    if (status.setupRequired) {
      setupForm.hidden = false;
    } else if (status.hasAdmin) {
      loginForm.hidden = false;
    } else {
      unavailableView.hidden = false;
    }
  } catch {
    unavailableView.hidden = false;
  }
}

initialize();
