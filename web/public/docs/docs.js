(() => {
  const base = document.body.dataset.base || '';
  const menu = document.querySelector('.menu-toggle');
  const sidebar = document.querySelector('.sidebar');
  const scrim = document.querySelector('.nav-scrim');
  const mobile = matchMedia('(max-width: 800px)');
  sidebar.inert = mobile.matches;
  const setMenu = (open) => {
    document.body.classList.toggle('nav-open', open);
    menu.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-label', open ? 'Close documentation navigation' : 'Open documentation navigation');
    scrim.hidden = !open;
    sidebar.inert = mobile.matches && !open;
    if (open) sidebar.querySelector('[aria-current="page"]').focus();
  };
  menu.addEventListener('click', () => setMenu(!document.body.classList.contains('nav-open')));
  scrim.addEventListener('click', () => { setMenu(false); menu.focus(); });
  document.addEventListener('keydown', event => {
    if (!document.body.classList.contains('nav-open')) return;
    if (event.key === 'Escape') { setMenu(false); menu.focus(); }
    if (event.key === 'Tab') {
      const links = [...sidebar.querySelectorAll('a')];
      const first = links[0], last = links.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === menu)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); menu.focus();
      }
    }
  });
  mobile.addEventListener('change', () => setMenu(false));

  document.querySelectorAll('pre').forEach(pre => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy-button';
    button.textContent = 'Copy';
    button.setAttribute('aria-label', 'Copy code block');
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(pre.querySelector('code').textContent);
        button.textContent = 'Copied';
      } catch {
        button.textContent = 'Select code';
        const selection = getSelection();
        const range = document.createRange();
        range.selectNodeContents(pre.querySelector('code'));
        selection.removeAllRanges();
        selection.addRange(range);
      }
    });
    pre.append(button);
  });

  const tocLinks = [...document.querySelectorAll('.toc a')];
  const observer = new IntersectionObserver(entries => {
    const visible = entries.filter(entry => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
    if (!visible.length) return;
    const id = visible[0].target.id;
    tocLinks.forEach(link => {
      if (link.hash === '#' + id) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }, { rootMargin: '-90px 0px -55% 0px' });
  tocLinks.forEach(link => { const target = document.getElementById(link.hash.slice(1)); if (target) observer.observe(target); });

  const dialog = document.querySelector('.search-dialog');
  const input = document.querySelector('#docs-search');
  const results = document.querySelector('.search-results');
  let index;
  let indexPromise;
  const empty = message => {
    const element = document.createElement('p');
    element.className = 'search-empty'; element.textContent = message;
    results.replaceChildren(element);
  };
  const render = () => {
    const query = input.value.trim().toLocaleLowerCase();
    if (!index) return;
    const matches = index.flatMap(page => [
      { title: page.title, context: 'Page', url: page.url },
      ...page.headings.map(heading => ({ title: heading.title, context: page.title, url: page.url + '#' + heading.id }))
    ]).filter(item => !query || (item.title + ' ' + item.context).toLocaleLowerCase().includes(query)).slice(0, 24);
    results.replaceChildren();
    if (!matches.length) { empty('No matching pages or headings. Try “cap”, “registry” or “verification”.'); return; }
    for (const match of matches) {
      const link = document.createElement('a');
      link.href = base + match.url;
      link.textContent = match.title;
      const context = document.createElement('small'); context.textContent = match.context;
      link.append(context); results.append(link);
      link.addEventListener('click', () => dialog.close());
    }
  };
  const openSearch = async () => {
    if (document.body.classList.contains('nav-open')) setMenu(false);
    dialog.showModal(); input.focus();
    if (!index) {
      empty('Loading page index…');
      try {
        indexPromise ||= fetch(base + 'search-index.json').then(response => {
          if (!response.ok) throw new Error('Unavailable index');
          return response.json();
        });
        index = await indexPromise;
      } catch {
        indexPromise = undefined;
        empty('Search is unavailable. Use the documentation sidebar to browse.');
        return;
      }
    }
    render();
  };
  document.querySelector('.search-trigger').addEventListener('click', openSearch);
  document.querySelector('.search-close').addEventListener('click', () => dialog.close());
  input.addEventListener('input', render);
  dialog.addEventListener('click', event => { if (event.target === dialog) {
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  } });
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !dialog.open) {
      event.preventDefault(); openSearch();
    }
  });
})();
