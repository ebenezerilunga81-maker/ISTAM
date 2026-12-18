const statusNode = document.querySelector('#article-status');
const article = document.querySelector('#article-content');

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(date);
}

function renderBody(text) {
  const wrapper = document.querySelector('#article-body');
  wrapper.replaceChildren();
  const paragraphs = String(text || '').trim().split(/\n\s*\n/).filter(Boolean);
  paragraphs.forEach((paragraph) => {
    const p = document.createElement('p');
    p.textContent = paragraph;
    wrapper.append(p);
  });
}

function renderMedia(items) {
  const wrapper = document.querySelector('#article-attachments');
  wrapper.replaceChildren();
  items.forEach((item) => {
    if (item.mime_type.startsWith('image/')) {
      const figure = document.createElement('figure');
      const image = document.createElement('img');
      image.src = item.url;
      image.alt = item.file_name;
      image.loading = 'lazy';
      figure.append(image);
      wrapper.append(figure);
      return;
    }
    const link = document.createElement('a');
    link.className = 'article-document';
    link.href = item.url;
    link.textContent = `Télécharger le document : ${item.file_name}`;
    link.setAttribute('aria-label', `Télécharger ${item.file_name}`);
    wrapper.append(link);
  });
}

async function loadArticle() {
  const slug = new URLSearchParams(window.location.search).get('slug');
  if (!slug) {
    statusNode.textContent = 'Cette publication est introuvable.';
    return;
  }
  try {
    const response = await fetch(`/api/publications/${encodeURIComponent(slug)}`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!response.ok) throw new Error('not_found');
    const data = await response.json();
    const publication = data.publication;
    document.title = `${publication.title} — ISTAM`;
    document.querySelector('#article-date').textContent = formatDate(publication.published_at);
    document.querySelector('#article-title').textContent = publication.title;
    const summary = document.querySelector('#article-summary');
    summary.textContent = publication.summary || '';
    summary.hidden = !publication.summary;
    renderMedia(publication.media || []);
    renderBody(publication.content);
    statusNode.textContent = '';
    article.hidden = false;
  } catch {
    statusNode.textContent = 'Cette publication n’est pas disponible ou a été retirée du site.';
  }
}

const year = document.querySelector('[data-current-year]');
if (year) year.textContent = String(new Date().getFullYear());
loadArticle();
