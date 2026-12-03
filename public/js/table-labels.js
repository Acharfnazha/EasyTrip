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

  document.querySelectorAll('.admin-app .admin-table, [data-account-page="provider"] .admin-table').forEach(function (table) {
    const body = table.querySelector('tbody');
    if (!body) return;
    new MutationObserver(function () { labelRows(table); }).observe(body, { childList: true });
    labelRows(table);
  });
})();
