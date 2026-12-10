const section = document.querySelector('#guide-library-section');
const library = document.querySelector('#guide-library');

function card(resource) {
  const article = document.createElement('article');
  article.className = 'guide-card';
  const title = document.createElement('h3');
  title.textContent = resource.title;
  const summary = document.createElement('p');
  summary.textContent = resource.summary;
  const action = document.createElement('a');
  action.className = 'button';
  action.href = resource.url;
  action.target = '_blank';
  action.rel = 'noopener';
  action.textContent = 'Open the PDF ↗';
  article.append(title, summary, action);
  return article;
}

async function load() {
  try {
    const response = await fetch('/api/public-resources', { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    const resources = Array.isArray(data.resources) ? data.resources.filter(item => item.title && item.url) : [];
    if (!resources.length) return;
    library.replaceChildren(...resources.map(card));
    section.hidden = false;
  } catch {
    /* The two starter guides above still work without this section. */
  }
}

load();
