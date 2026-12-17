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
