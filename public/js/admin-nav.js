(function () {
  'use strict';

  const sections = Array.prototype.slice.call(document.querySelectorAll('[data-admin-section]'));
  const links = Array.prototype.slice.call(document.querySelectorAll('[data-admin-link]'));
  const main = document.getElementById('main');
  if (sections.length === 0) return;

  const names = sections.map(function (section) { return section.dataset.adminSection; });
  let shown = null;

  function show(moveFocus) {
    let name = window.location.hash.slice(1).split('/')[0];
    if (names.indexOf(name) === -1) {
      if (shown) return;
      name = names[0];
    }
    if (name === shown) return;
    shown = name;

    sections.forEach(function (section) {
      const isCurrent = section.dataset.adminSection === name;
      section.hidden = !isCurrent;
      if (isCurrent) document.title = section.dataset.adminTitle + ' — EasyTrip admin';
    });
    links.forEach(function (link) {
      if (link.dataset.adminLink === name) {
        link.setAttribute('aria-current', 'page');
        link.parentElement.scrollLeft = link.offsetLeft - 16;
      } else {
        link.removeAttribute('aria-current');
      }
    });

    if (moveFocus) {
      window.scrollTo(0, 0);
      main.focus({ preventScroll: true });
    }
  }

  window.addEventListener('hashchange', function () { show(true); });
  document.addEventListener('easytrip:admin-ready', function () {
    const link = document.querySelector('[data-admin-link][aria-current]');
    if (link) link.parentElement.scrollLeft = link.offsetLeft - 16;
  });
  show(false);
})();

(function () {
  'use strict';

  function labelRows(table) {
    const names = Array.prototype.map.call(table.querySelectorAll('thead th'), function (th) {
      const hidden = th.querySelector('.et-visually-hidden');
      return hidden && hidden.textContent.trim() === th.textContent.trim() ? '' : th.textContent.trim();
    });
    table.querySelectorAll('tbody tr').forEach(function (tr) {
      Array.prototype.forEach.call(tr.children, function (td, index) {
        if (names[index]) td.dataset.label = names[index];
      });
    });
  }

  document.querySelectorAll('.admin-app .admin-table').forEach(function (table) {
    const body = table.querySelector('tbody');
    if (!body) return;
    new MutationObserver(function () { labelRows(table); }).observe(body, { childList: true });
    labelRows(table);
  });
})();
