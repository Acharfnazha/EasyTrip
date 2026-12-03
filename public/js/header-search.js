(function () {
  'use strict';

  var header = document.querySelector('[data-et-header]');
  var bar = header && header.querySelector('.et-header__bar');
  if (!bar || bar.querySelector('[data-header-search]')) return;

  var DELAY = 200;
  var ICONS = {
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    destination: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
    hotel: '<path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-7h6v7"/>',
    chalet: '<path d="M3 12 12 4l9 8"/><path d="M5 10v11h14V10"/><path d="M10 21v-5h4v5"/>',
    flight: '<path d="M21 15.5 13.5 11V5a1.5 1.5 0 0 0-3 0v6L3 15.5V17l7.5-2.2V19l-2 1.5V22l3.5-1 3.5 1v-1.5l-2-1.5v-4.2L21 17z"/>',
    ground: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14"/><path d="M8 21l2-4"/><path d="M16 21l-2-4"/><circle cx="9" cy="14" r=".8"/><circle cx="15" cy="14" r=".8"/>',
    arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
    trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>'
  };
  var GROUPS = [
    { kind: 'destination', label: 'Destinations' },
    { kind: 'hotel', label: 'Hotels' },
    { kind: 'chalet', label: 'Chalets' },
    { kind: 'flight', label: 'Flights' },
    { kind: 'ground', label: 'Bus & train' }
  ];
  var BROWSE = [
    { kind: 'destination', label: 'Destinations', href: '/destinations' },
    { kind: 'hotel', label: 'Hotels', href: '/hotels' },
    { kind: 'chalet', label: 'Chalets', href: '/chalets' },
    { kind: 'flight', label: 'Flights', href: '/flight' },
    { kind: 'ground', label: 'Bus & train', href: '/bus-train' }
  ];
  var POPULAR = ['Beirut', 'Faraya', 'Dubai', 'Paris', 'Iceland', 'Italy'];

  function svg(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || ICONS.destination) + '</svg>';
  }

  var root = document.createElement('div');
  root.className = 'et-search';
  root.setAttribute('data-header-search', '');
  root.innerHTML =
    '<button class="et-search__toggle" type="button" aria-expanded="false" aria-controls="et-search-panel" aria-label="Search EasyTrip" title="Search (press /)">' +
      svg('search') +
    '</button>' +
    '<div class="et-search__backdrop" hidden></div>' +
    '<div class="et-search__panel" id="et-search-panel" role="dialog" aria-label="Search EasyTrip" hidden>' +
      '<div class="et-search__inner">' +
        '<form class="et-search__form" role="search" action="/stays" method="get">' +
          '<span class="et-search__icon">' + svg('search') + '</span>' +
          '<label class="et-visually-hidden" for="et-search-input">Search hotels, chalets, destinations and tickets</label>' +
          '<input class="et-search__input" id="et-search-input" name="q" type="search" autocomplete="off" spellcheck="false" ' +
            'placeholder="Where do you want to go?" maxlength="80" role="combobox" aria-autocomplete="list" ' +
            'aria-expanded="false" aria-controls="et-search-results" />' +
          '<span class="et-search__spinner" aria-hidden="true"></span>' +
          '<button class="et-search__close" type="button" aria-label="Close the search">' +
            '<kbd class="et-search__esc">Esc</kbd>' +
            '<svg class="et-search__x" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>' +
          '</button>' +
        '</form>' +
        '<div class="et-search__body">' +
          '<div class="et-search__suggest">' +
            '<p class="et-search__heading">Browse</p>' +
            '<div class="et-search__chips" data-search-browse></div>' +
            '<p class="et-search__heading">Popular searches</p>' +
            '<div class="et-search__chips" data-search-popular></div>' +
          '</div>' +
          '<div class="et-search__results" id="et-search-results" role="listbox" aria-label="Search results" hidden></div>' +
        '</div>' +
        '<div class="et-search__foot" aria-hidden="true">' +
          '<span><kbd>&uarr;</kbd><kbd>&darr;</kbd> to move</span>' +
          '<span><kbd>Enter</kbd> to open</span>' +
          '<span><kbd>Esc</kbd> to close</span>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<p class="et-search__status et-visually-hidden" role="status" aria-live="polite"></p>';

  bar.insertBefore(root, bar.querySelector('.et-theme-toggle') || bar.querySelector('.et-header__cta') || null);

  var toggle = root.querySelector('.et-search__toggle');
  var backdrop = root.querySelector('.et-search__backdrop');
  var panel = root.querySelector('.et-search__panel');
  var form = root.querySelector('.et-search__form');
  var input = root.querySelector('.et-search__input');
  var close = root.querySelector('.et-search__close');
  var suggest = root.querySelector('.et-search__suggest');
  var list = root.querySelector('.et-search__results');
  var status = root.querySelector('.et-search__status');

  BROWSE.forEach(function (item) {
    var link = document.createElement('a');
    link.className = 'et-search__chip';
    link.href = item.href;
    link.innerHTML = '<span class="et-search__chip-icon et-search__badge--' + item.kind + '">' + svg(item.kind) + '</span>';
    link.append(document.createTextNode(item.label));
    root.querySelector('[data-search-browse]').append(link);
  });
  POPULAR.forEach(function (term) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'et-search__chip et-search__chip--term';
    button.innerHTML = svg('trend');
    button.append(document.createTextNode(term));
    button.addEventListener('click', function () {
      input.value = term;
      input.focus();
      search(term);
    });
    root.querySelector('[data-search-popular]').append(button);
  });

  var timer = null;
  var requestNumber = 0;
  var items = [];
  var active = -1;
  var cache = {};
  var closeTimer = null;

  function isOpen() { return toggle.getAttribute('aria-expanded') === 'true'; }

  function open() {
    if (isOpen()) return;
    clearTimeout(closeTimer);
    toggle.setAttribute('aria-expanded', 'true');
    panel.hidden = false;
    backdrop.hidden = false;
    root.classList.add('is-open');
    header.classList.add('has-search-open');
    document.documentElement.classList.add('et-search-locked');
    requestAnimationFrame(function () {
      root.classList.add('is-expanded');
      input.focus();
      input.select();
      if (input.value.trim().length >= 2) search(input.value);
      else showSuggestions();
    });
  }

  function shut(returnFocus) {
    if (!isOpen()) return;
    toggle.setAttribute('aria-expanded', 'false');
    root.classList.remove('is-expanded');
    header.classList.remove('has-search-open');
    document.documentElement.classList.remove('et-search-locked');
    showList(false);
    closeTimer = setTimeout(function () {
      root.classList.remove('is-open');
      panel.hidden = true;
      backdrop.hidden = true;
    }, 180);
    if (returnFocus) toggle.focus();
  }

  function showSuggestions() {
    suggest.hidden = false;
    showList(false);
  }

  function showList(show) {
    list.hidden = !show;
    if (show) suggest.hidden = true;
    input.setAttribute('aria-expanded', String(show));
    if (!show) {
      active = -1;
      input.removeAttribute('aria-activedescendant');
    }
  }

  function setActive(index) {
    items.forEach(function (item, i) { item.setAttribute('aria-selected', String(i === index)); });
    active = index;
    if (index >= 0) {
      input.setAttribute('aria-activedescendant', items[index].id);
      items[index].scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function highlight(target, text, query) {
    var lower = text.toLowerCase();
    var needle = query.toLowerCase();
    var at = lower.indexOf(needle);
    if (!needle || at === -1) {
      target.textContent = text;
      return;
    }
    var mark = document.createElement('mark');
    mark.textContent = text.slice(at, at + needle.length);
    target.append(document.createTextNode(text.slice(0, at)), mark, document.createTextNode(text.slice(at + needle.length)));
  }

  function option(id, href, kind, titleText, subText, query) {
    var link = document.createElement('a');
    link.className = 'et-search__result';
    link.id = id;
    link.href = href;
    link.setAttribute('role', 'option');
    link.setAttribute('aria-selected', 'false');
    link.tabIndex = -1;
    var badge = document.createElement('span');
    badge.className = 'et-search__badge et-search__badge--' + kind;
    badge.innerHTML = svg(kind === 'all' ? 'search' : kind);
    var text = document.createElement('span');
    text.className = 'et-search__text';
    var title = document.createElement('span');
    title.className = 'et-search__title';
    highlight(title, titleText, query);
    var sub = document.createElement('span');
    sub.className = 'et-search__sub';
    sub.textContent = subText || '';
    text.append(title, sub);
    var go = document.createElement('span');
    go.className = 'et-search__go';
    go.innerHTML = svg('arrow');
    link.append(badge, text, go);
    return link;
  }

  function render(results, query) {
    list.replaceChildren();
    items = [];
    var index = 0;
    GROUPS.forEach(function (group) {
      var matches = results.filter(function (result) { return result.kind === group.kind; });
      if (!matches.length) return;
      var section = document.createElement('div');
      section.className = 'et-search__group';
      section.setAttribute('role', 'group');
      var headingId = 'et-search-group-' + group.kind;
      section.setAttribute('aria-labelledby', headingId);
      var heading = document.createElement('p');
      heading.className = 'et-search__heading';
      heading.id = headingId;
      heading.textContent = group.label;
      var count = document.createElement('span');
      count.className = 'et-search__count';
      count.textContent = matches.length;
      heading.append(count);
      section.append(heading);
      matches.forEach(function (result) {
        section.append(option('et-search-option-' + index, result.url, result.kind, result.title, result.subtitle, query));
        index++;
      });
      list.append(section);
    });

    if (index === 0) {
      var empty = document.createElement('div');
      empty.className = 'et-search__empty';
      var strong = document.createElement('strong');
      strong.textContent = 'No results for “' + query + '”';
      var hint = document.createElement('span');
      hint.textContent = 'Try a city, a country or a hotel name.';
      empty.append(strong, hint);
      list.append(empty);
    }

    var all = option('et-search-option-' + index, '/stays?q=' + encodeURIComponent(query), 'all',
      'See all stays for “' + query + '”', 'Hotels and chalets that match your search', '');
    all.classList.add('et-search__result--all');
    list.append(all);

    items = Array.prototype.slice.call(list.querySelectorAll('.et-search__result'));
    items.forEach(function (item, i) {
      item.addEventListener('mousemove', function () { if (active !== i) setActive(i); });
    });
    status.textContent = index ? index + (index === 1 ? ' result' : ' results') + ' available.' : 'No results.';
    showList(true);
    setActive(-1);
  }

  function search(value) {
    var query = value.trim().replace(/\s+/g, ' ');
    clearTimeout(timer);
    if (query.length < 2) {
      requestNumber++;
      root.classList.remove('is-loading');
      status.textContent = '';
      showSuggestions();
      return;
    }
    if (cache[query]) {
      requestNumber++;
      root.classList.remove('is-loading');
      render(cache[query], query);
      return;
    }
    timer = setTimeout(function () {
      var thisRequest = ++requestNumber;
      root.classList.add('is-loading');
      fetch('/api/search?q=' + encodeURIComponent(query))
        .then(function (response) {
          if (!response.ok) throw new Error('search failed');
          return response.json();
        })
        .then(function (result) {
          if (thisRequest !== requestNumber) return;
          cache[query] = result.results;
          render(result.results, query);
        })
        .catch(function () {
          if (thisRequest !== requestNumber) return;
          list.replaceChildren();
          var problem = document.createElement('div');
          problem.className = 'et-search__empty';
          var strong = document.createElement('strong');
          strong.textContent = window.location.protocol === 'file:' ? 'The search needs the server' : "We can't search right now";
          var hint = document.createElement('span');
          hint.textContent = window.location.protocol === 'file:' ? 'Run npm start, then open http://localhost:3000.' : 'Please try again in a moment.';
          problem.append(strong, hint);
          list.append(problem);
          items = [];
          showList(true);
        })
        .finally(function () {
          if (thisRequest === requestNumber) root.classList.remove('is-loading');
        });
    }, DELAY);
  }

  toggle.addEventListener('click', function () { if (isOpen()) shut(true); else open(); });
  close.addEventListener('click', function () { shut(true); });
  backdrop.addEventListener('click', function () { shut(false); });
  input.addEventListener('input', function () { search(input.value); });

  input.addEventListener('keydown', function (event) {
    if (event.key === 'ArrowDown' && items.length && !list.hidden) {
      event.preventDefault();
      setActive(active < items.length - 1 ? active + 1 : 0);
    } else if (event.key === 'ArrowUp' && items.length && !list.hidden) {
      event.preventDefault();
      setActive(active > 0 ? active - 1 : items.length - 1);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      window.location.href = items[active].href;
    }
  });

  form.addEventListener('submit', function (event) {
    if (input.value.trim().length < 1) event.preventDefault();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && isOpen()) {
      event.stopPropagation();
      shut(true);
      return;
    }
    var el = document.activeElement;
    var typing = el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
    if (event.key === '/' && !typing && !isOpen() && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      open();
    }
  }, true);

  document.addEventListener('pointerdown', function (event) {
    if (isOpen() && !root.contains(event.target)) shut(false);
  });

  root.addEventListener('focusout', function (event) {
    if (isOpen() && event.relatedTarget && !root.contains(event.relatedTarget)) shut(false);
  });
})();
