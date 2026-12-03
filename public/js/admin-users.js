(function () {
  'use strict';

  const panel = document.querySelector('[data-admin-users]');
  const dialog = document.querySelector('[data-credit-dialog]');
  if (!panel || !dialog) return;

  const PAGE_SIZE = 10;
  const TYPING_DELAY = 300;

  const q = function (sel, root) { return (root || panel).querySelector(sel); };
  const rows = q('[data-user-rows]');
  const tableWrap = q('.admin-table-wrap');
  const empty = q('[data-user-empty]');
  const listStatus = q('[data-user-status]');
  const pageText = q('[data-user-page]');
  const prevButton = q('[data-user-prev]');
  const nextButton = q('[data-user-next]');
  const filters = q('[data-user-filters]');

  const form = q('[data-credit-form]', dialog);
  const title = q('[data-credit-title]', dialog);
  const email = q('[data-credit-email]', dialog);
  const creditNow = q('[data-credit-now]', dialog);
  const dialogStatus = q('[data-credit-status]', dialog);
  const saveButton = q('[data-credit-save]', dialog);
  const historyList = q('[data-credit-list]', dialog);
  const historyNone = q('[data-credit-none]', dialog);

  let page = 1;
  let requestNumber = 0;
  let typingTimer = null;
  let current = null;

  function element(tag, className, content) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (content !== undefined) el.textContent = content;
    return el;
  }

  function money(amount) {
    const digits = Number.isInteger(amount) ? 0 : 2;
    return '$' + amount.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  function showDate(iso) {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function show(box, message, kind) {
    box.textContent = message;
    box.className = 'auth-status auth-status--' + kind;
    box.hidden = false;
  }

  async function call(url, options) {
    try {
      const response = await fetch(url, options);
      return { response: response, result: await response.json() };
    } catch (err) {
      return null;
    }
  }

  function problem(answer, fallback) {
    if (!answer) return "We can't reach the server right now. Please try again.";
    if (answer.response.status === 401) return 'Your session has ended. Please log in again.';
    if (answer.response.status === 403) return 'Only admins can change credit.';
    return answer.result.error || fallback;
  }

  const ID_STATUSES = {
    none: 'Not started', unverified: 'In progress', processing: 'Processing', pending: 'Manual review',
    info_required: 'Info requested', verified: 'Verified', rejected: 'Rejected'
  };

  function rowButton(label, user, extraClass) {
    const button = element('button', 'et-btn et-btn--outline admin-btn' + (extraClass ? ' ' + extraClass : ''));
    button.type = 'button';
    button.append(label, element('span', 'et-visually-hidden', ': ' + user.name));
    return button;
  }

  async function changeRole(user) {
    const role = user.role === 'admin' ? 'customer' : 'admin';
    const question = role === 'admin'
      ? 'Make ' + user.name + ' an admin? They will see this dashboard, change credit and delete accounts.'
      : 'Make ' + user.name + ' a customer? They will no longer open this dashboard.';
    if (!window.confirm(question)) return;
    const answer = await call('/api/admin/users/' + user.id, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: role })
    });
    await load();
    show(listStatus, answer && answer.response.ok ? answer.result.message : problem(answer, 'The role could not be changed.'),
      answer && answer.response.ok ? 'success' : 'error');
    listStatus.focus();
    document.dispatchEvent(new CustomEvent('easytrip:bookings-changed'));
  }

  async function deleteAccount(user) {
    const what = (user.bookings + user.tickets) > 0
      ? ' Their ' + user.bookings + ' bookings and ' + user.tickets + ' tickets are deleted too.'
      : '';
    if (!window.confirm('Delete the account of ' + user.name + ' (' + user.email + ')? This can\x27t be undone.' + what)) return;
    const answer = await call('/api/admin/users/' + user.id, { method: 'DELETE' });
    await load();
    show(listStatus, answer && answer.response.ok ? answer.result.message : problem(answer, 'The account could not be deleted.'),
      answer && answer.response.ok ? 'success' : 'error');
    listStatus.focus();
    document.dispatchEvent(new CustomEvent('easytrip:bookings-changed'));
  }

  async function changeStatus(user) {
    let reason = '';
    if (user.status !== 'suspended') {
      reason = window.prompt('Suspend ' + user.name + '? They are logged out at once and can\'t log in. Reason (kept in the audit log):', '');
      if (reason === null) return;
      if (!reason.trim()) return show(listStatus, 'A reason is needed to suspend an account.', 'error');
    } else if (!window.confirm('Reactivate ' + user.name + '\'s account?')) {
      return;
    }
    const answer = await call('/api/admin/users/' + user.id + '/status', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: user.status === 'suspended' ? 'active' : 'suspended', reason: reason })
    });
    show(listStatus, answer && answer.response.ok ? answer.result.message : problem(answer, 'The account could not be changed.'),
      answer && answer.response.ok ? 'success' : 'error');
    listStatus.focus();
    load();
  }

  function buildRow(user) {
    const tr = document.createElement('tr');

    const account = document.createElement('td');
    account.append(element('span', 'admin-table__name', user.name), element('span', 'admin-table__sub', user.email));
    const facts = [user.role === 'admin' ? 'Admin' : user.role === 'provider' ? 'Provider' + (user.businessName ? ' · ' + user.businessName : '') : 'Customer',
      user.emailVerified ? 'email verified' : 'email not verified'];
    account.append(element('span', 'admin-table__sub', facts.join(' · ')));
    if (user.status === 'suspended') account.append(element('span', 'messages-badge messages-badge--suspended', 'Suspended'));

    const credit = element('td', 'credit-amount admin-table__credit' + (user.credit === 0 ? ' admin-table__credit--none' : ''),
      money(user.credit));

    const identity = document.createElement('td');
    const idStatus = user.idStatus || 'none';
    identity.append(element('span', 'messages-badge messages-badge--' + idStatus, ID_STATUSES[idStatus] || idStatus));
    if (user.role === 'provider') identity.append(element('span', 'admin-table__sub', user.stage));

    const actions = element('td', 'admin-table__actions admin-table__actions--wrap');
    const button = rowButton('Wallet', user);
    button.dataset.userId = user.id;
    button.addEventListener('click', function () { openCredit(user); });
    actions.append(button);
    if (!user.isYou) {
      const roleButton = rowButton(user.role === 'admin' ? 'Make customer' : 'Make admin', user);
      roleButton.addEventListener('click', function () { changeRole(user); });
      const suspendButton = rowButton(user.status === 'suspended' ? 'Reactivate' : 'Suspend', user, user.status === 'suspended' ? '' : 'admin-btn--danger');
      suspendButton.addEventListener('click', function () { changeStatus(user); });
      const deleteButton = rowButton('Delete', user, 'admin-btn--danger');
      deleteButton.addEventListener('click', function () { deleteAccount(user); });
      actions.append(roleButton, suspendButton, deleteButton);
    } else {
      actions.append(element('span', 'admin-table__sub', 'Your account'));
    }

    tr.append(account, element('td', 'admin-table__date', showDate(user.createdAt)), identity,
      element('td', 'credit-amount', user.bookings + user.tickets), credit, actions);
    return tr;
  }

  async function load() {
    const thisRequest = ++requestNumber;
    const params = new URLSearchParams({ page: page, limit: PAGE_SIZE });
    const search = filters.elements.q.value.trim();
    if (search) params.set('q', search);
    ['role', 'status', 'idStatus'].forEach(function (name) {
      if (filters.elements[name] && filters.elements[name].value) params.set(name, filters.elements[name].value);
    });

    const answer = await call('/api/admin/users?' + params.toString());
    if (thisRequest !== requestNumber) return;
    if (!answer || !answer.response.ok) {
      show(listStatus, problem(answer, 'The accounts could not be loaded.'), 'error');
      return;
    }
    const result = answer.result;
    const total = result.pagination.total;
    const totalPages = Math.max(result.pagination.totalPages, 1);
    rows.replaceChildren(...result.users.map(buildRow));
    tableWrap.hidden = total === 0;
    empty.hidden = total !== 0;
    pageText.textContent = total === 0 ? ''
      : 'Page ' + page + ' of ' + totalPages + ' · ' + total + (total === 1 ? ' account' : ' accounts');
    prevButton.disabled = page <= 1;
    nextButton.disabled = page >= totalPages;
  }

  filters.addEventListener('submit', function (event) { event.preventDefault(); });
  filters.elements.q.addEventListener('input', function () {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(function () { page = 1; load(); }, TYPING_DELAY);
  });
  prevButton.addEventListener('click', function () { page -= 1; load(); });
  nextButton.addEventListener('click', function () { page += 1; load(); });

  function newRequestKey() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'k-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  }

  function describe(change) {
    const route = change.ticket ? change.ticket.type + ', ' + change.ticket.origin + ' to ' + change.ticket.destination : '';
    if (change.type === 'booking') return 'Paid for a booking: ' + (change.stay || 'a stay');
    if (change.type === 'ticket') return 'Paid for a ticket: ' + (route || 'a ticket');
    if (change.type === 'refund') return 'Refund: ' + (route || change.stay || 'a cancelled booking');
    const what = change.type === 'top_up' ? 'Credit added' : 'Credit removed';
    return change.note ? what + ' (' + change.note + ')' : what;
  }

  function showHistory(history) {
    historyList.replaceChildren(...history.map(function (change) {
      const item = element('li', 'admin-feed__item');
      const text = element('div', 'admin-feed__text');
      text.append(
        element('span', 'admin-feed__title', describe(change)),
        element('span', 'admin-feed__sub', showDate(change.createdAt) + ' · credit after: ' + money(change.balanceAfter))
      );
      const adding = change.amount > 0;
      item.append(text, element('span', 'admin-feed__amount' + (adding ? ' admin-feed__amount--in' : ''),
        (adding ? '+' : '−') + money(Math.abs(change.amount))));
      return item;
    }));
    historyNone.hidden = history.length > 0;
  }

  function clearErrors() {
    form.querySelectorAll('[data-error-for]').forEach(function (p) {
      p.textContent = '';
      p.hidden = true;
    });
    form.querySelectorAll('[aria-invalid]').forEach(function (field) { field.removeAttribute('aria-invalid'); });
  }

  async function openCredit(user) {
    form.dataset.requestKey = newRequestKey();
    const answer = await call('/api/admin/users/' + user.id + '/credit');
    if (!answer || !answer.response.ok) {
      show(listStatus, problem(answer, "This account's credit could not be opened."), 'error');
      listStatus.focus();
      load();
      return;
    }

    current = user;
    form.reset();
    clearErrors();
    dialogStatus.hidden = true;
    title.textContent = 'Credit of ' + user.name;
    email.textContent = user.email;
    creditNow.textContent = money(answer.result.credit);
    showHistory(answer.result.history);
    dialog.showModal();
    form.elements.amount.focus();
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    clearErrors();
    dialogStatus.hidden = true;

    const amount = form.elements.amount.value.trim();
    if (!/^[0-9]{1,6}(\.[0-9]{1,2})?$/.test(amount) || Number(amount) <= 0) {
      const errorText = form.querySelector('[data-error-for="amount"]');
      errorText.textContent = 'Enter an amount like 200 or 49.99.';
      errorText.hidden = false;
      form.elements.amount.setAttribute('aria-invalid', 'true');
      form.elements.amount.focus();
      return;
    }

    saveButton.disabled = true;
    saveButton.textContent = 'Saving...';
    const answer = await call('/api/admin/users/' + current.id + '/credit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: form.elements.action.value,
        amount: amount,
        note: form.elements.note.value,
        externalReference: form.elements.externalReference ? form.elements.externalReference.value : '',
        idempotencyKey: form.dataset.requestKey
      })
    });
    saveButton.disabled = false;
    saveButton.textContent = 'Save';

    if (answer && answer.response.ok) {
      form.reset();
      form.dataset.requestKey = newRequestKey();
      creditNow.textContent = money(answer.result.credit);
      showHistory(answer.result.history);
      show(dialogStatus, answer.result.message, 'success');
      dialogStatus.focus();
      load();
      return;
    }

    if (answer && answer.result.fields) {
      let first = null;
      Object.keys(answer.result.fields).forEach(function (name) {
        const errorText = form.querySelector('[data-error-for="' + name + '"]');
        if (!errorText) return;
        errorText.textContent = answer.result.fields[name];
        errorText.hidden = false;
        const field = form.elements[name];
        if (field && field.setAttribute) {
          field.setAttribute('aria-invalid', 'true');
          if (!first) first = field;
        }
      });
      if (first) {
        first.focus();
        return;
      }
    }
    show(dialogStatus, problem(answer, 'The credit could not be changed.'), 'error');
    dialogStatus.focus();
  });

  q('[data-credit-close]', dialog).addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('close', function () {
    const button = current ? panel.querySelector('[data-user-id="' + current.id + '"]') : null;
    if (button) button.focus();
  });

  document.addEventListener('easytrip:admin-ready', load);
  document.addEventListener('easytrip:bookings-changed', load);
})();

(function () {
  const filters = document.querySelector('[data-user-filters]');
  if (!filters) return;
  filters.querySelectorAll('select').forEach(function (select) {
    select.addEventListener('change', function () { filters.elements.q.dispatchEvent(new Event('input')); });
  });
})();
