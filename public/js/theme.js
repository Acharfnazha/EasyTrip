(function () {
  'use strict';

  var KEY = 'et-theme';
  var root = document.documentElement;
  var system = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var META_COLORS = { light: '#ffffff', dark: '#121c2d' };
  var ICONS = {
    moon: '<path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z"/>',
    sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>'
  };

  function stored() {
    try {
      var value = localStorage.getItem(KEY);
      return value === 'light' || value === 'dark' ? value : null;
    } catch (err) {
      return null;
    }
  }

  function preferred() {
    return stored() || (system && system.matches ? 'dark' : 'light');
  }

  function current() {
    return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  function updateMeta(theme) {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      if (!document.head) return;
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = META_COLORS[theme];
  }

  function updateButtons(theme) {
    var next = theme === 'dark' ? 'light' : 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach(function (button) {
      button.setAttribute('aria-label', 'Switch to ' + next + ' mode');
      button.setAttribute('aria-pressed', String(theme === 'dark'));
      button.title = 'Switch to ' + next + ' mode';
      var label = button.querySelector('[data-theme-label]');
      if (label) label.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
      var icon = button.querySelector('[data-theme-icon]');
      if (icon) icon.innerHTML = theme === 'dark' ? ICONS.sun : ICONS.moon;
    });
  }

  function apply(theme, animate) {
    if (animate) {
      root.classList.add('et-theme-switching');
      window.setTimeout(function () { root.classList.remove('et-theme-switching'); }, 260);
    }
    root.setAttribute('data-theme', theme);
    updateMeta(theme);
    updateButtons(theme);
    document.dispatchEvent(new CustomEvent('easytrip:theme-change', { detail: { theme: theme } }));
  }

  function toggle() {
    var next = current() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (err) {}
    apply(next, true);
  }

  root.setAttribute('data-theme', preferred());

  function headerButton() {
    var bar = document.querySelector('[data-et-header] .et-header__bar');
    if (!bar || bar.querySelector('[data-theme-toggle]')) return;
    var button = document.createElement('button');
    button.className = 'et-theme-toggle';
    button.type = 'button';
    button.setAttribute('data-theme-toggle', '');
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" data-theme-icon></svg>';
    bar.insertBefore(button, bar.querySelector('.et-header__cta'));

    var navList = bar.querySelector('.et-nav__list');
    if (!navList) return;
    var item = document.createElement('li');
    item.className = 'et-nav__item et-nav__item--theme';
    item.innerHTML =
      '<button class="et-nav__link et-theme-row" type="button" data-theme-toggle>' +
        '<svg viewBox="0 0 24 24" aria-hidden="true" data-theme-icon></svg>' +
        '<span data-theme-label>Dark mode</span>' +
      '</button>';
    navList.appendChild(item);
  }

  function init() {
    headerButton();
    document.addEventListener('click', function (event) {
      if (event.target.closest && event.target.closest('[data-theme-toggle]')) toggle();
    });
    apply(current(), false);
  }

  if (system) {
    var onSystemChange = function () { if (!stored()) apply(preferred(), true); };
    if (system.addEventListener) system.addEventListener('change', onSystemChange);
    else if (system.addListener) system.addListener(onSystemChange);
  }

  window.addEventListener('storage', function (event) {
    if (event.key === KEY) apply(preferred(), true);
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
