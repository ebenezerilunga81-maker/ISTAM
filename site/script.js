const menuToggle = document.querySelector('.menu-toggle');
const primaryNavigation = document.querySelector('#primary-navigation');

function closeMenu() {
  if (!menuToggle || !primaryNavigation) return;
  menuToggle.setAttribute('aria-expanded', 'false');
  menuToggle.setAttribute('aria-label', 'Ouvrir le menu');
  primaryNavigation.classList.remove('is-open');
}

if (menuToggle && primaryNavigation) {
  menuToggle.addEventListener('click', () => {
    const isOpen = menuToggle.getAttribute('aria-expanded') === 'true';
    menuToggle.setAttribute('aria-expanded', String(!isOpen));
    menuToggle.setAttribute('aria-label', isOpen ? 'Ouvrir le menu' : 'Fermer le menu');
    primaryNavigation.classList.toggle('is-open', !isOpen);
  });
  primaryNavigation.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeMenu));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenu(); });
}

const searchForm = document.querySelector('#site-search');
const searchInput = document.querySelector('#site-search-input');
const searchStatus = document.querySelector('#search-status');

if (searchForm && searchInput && searchStatus) {
  const normalize = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr');
  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = normalize(searchInput.value.trim());
    if (!query) {
      searchStatus.textContent = 'Saisissez un mot à rechercher.';
      searchInput.focus();
      return;
    }
    const sections = [...document.querySelectorAll('[data-search-section]')];
    const match = sections.find((section) => normalize(section.innerText).includes(query));
    if (!match) {
      searchStatus.textContent = 'Aucun résultat sur cette page.';
      return;
    }
    const heading = match.querySelector('h1, h2');
    searchStatus.textContent = `Section trouvée : ${heading?.textContent.trim() || 'Accueil'}.`;
    match.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  });
  searchInput.addEventListener('input', () => { if (!searchInput.value.trim()) searchStatus.textContent = ''; });
  document.addEventListener('click', (event) => { if (!searchForm.contains(event.target)) searchStatus.textContent = ''; });
}

const year = document.querySelector('[data-current-year]');
if (year) year.textContent = String(new Date().getFullYear());

const publicationsList = document.querySelector('#publications-list');
const publicationsStatus = document.querySelector('#news-status');

function publicationDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(date);
}

function publicationCard(publication) {
  const card = document.createElement('article');
  card.className = 'news-card';

  if (publication.imageUrl) {
    const image = document.createElement('img');
    image.className = 'news-card-image';
    image.src = publication.imageUrl;
    image.alt = '';
    image.loading = 'lazy';
    image.addEventListener('error', () => image.remove(), { once: true });
    card.append(image);
  }

  const copy = document.createElement('div');
  copy.className = 'news-card-copy';
  const date = document.createElement('p');
  date.className = 'news-card-date';
  date.textContent = publicationDate(publication.published_at);
  const title = document.createElement('h3');
  title.textContent = publication.title;
  const summary = document.createElement('p');
  summary.className = 'news-card-summary';
  summary.textContent = publication.summary || 'Consulter cette information publiée par l’ISTAM.';
  const link = document.createElement('a');
  link.className = 'text-link';
  link.href = `actualite.html?slug=${encodeURIComponent(publication.slug)}`;
  link.textContent = 'Lire la suite →';
  copy.append(date, title, summary, link);
  card.append(copy);
  return card;
}

async function loadPublications() {
  if (!publicationsList || !publicationsStatus) return;
  try {
    const response = await fetch('/api/publications', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!response.ok) throw new Error('publications_unavailable');
    const data = await response.json();
    publicationsList.replaceChildren();
    if (!Array.isArray(data.publications) || data.publications.length === 0) {
      publicationsStatus.textContent = 'Aucune actualité n’est publiée pour le moment.';
      return;
    }
    data.publications.forEach((publication) => publicationsList.append(publicationCard(publication)));
    publicationsStatus.textContent = '';
  } catch {
    publicationsStatus.textContent = 'Les actualités sont temporairement indisponibles. Réessayez un peu plus tard.';
  }
}

loadPublications();
