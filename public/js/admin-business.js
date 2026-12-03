(function () {
  'use strict';

  if (!document.querySelector('[data-admin-providers]')) return;

  const TYPING_DELAY = 300;
  const PROVIDER_STATUS = {
    draft: 'Draft', pending: 'Waiting for review', info_required: 'Information requested', approved: 'Approved',
    rejected: 'Rejected', suspended: 'Suspended'
  };
  const CATEGORIES = {
    hotel: 'Hotel', chalet: 'Chalet', accommodation: 'Accommodation', travel_agency: 'Travel agency',
    tickets: 'Ticket provider', tourism: 'Tours and activities', other: 'Other'
  };
  const WITHDRAWAL_STATUS = {
    pending: 'Pending', under_review: 'Under review', approved: 'Approved', processing: 'Processing',
    completed: 'Completed', rejected: 'Rejected', cancelled: 'Cancelled'
  };
  const NEXT_LABELS = { under_review: 'Start review', approved: 'Approve', processing: 'Mark processing', completed: 'Mark paid', rejected: 'Reject' };
  const LEDGER_TYPES = { top_up: 'Deposit', deduction: 'Correction', booking: 'Stay payment', ticket: 'Ticket payment', refund: 'Release / refund' };
  const ID_STATUS = { unverified: 'In progress', processing: 'Processing', pending: 'Manual review', info_required: 'Info requested', verified: 'Verified', rejected: 'Rejected' };

  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }
  function cellWith(child) {
    const cell = document.createElement('td');
    cell.append(child);
    return cell;
  }
  function money(amount) {
    return '$' + Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function dateTime(iso) {
    return iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  }
  async function call(url, options) {
    try {
      const response = await fetch(url, options);
      return { response: response, result: await response.json() };
    } catch (err) {
      return null;
    }
  }
  function json(method, body) {
    return { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) };
  }
  function problem(answer, fallback) {
    if (!answer) return "We can't reach the server right now. Please try again.";
    if (answer.response.status === 401) return 'Your session has ended. Please log in again.';
    if (answer.response.status === 403) return 'Only admins can do this.';
    return answer.result.error || fallback;
  }
  function badge(status, label) {
    return element('span', 'messages-badge messages-badge--' + status, label || status);
  }
  function button(label, extra) {
    const b = element('button', 'et-btn et-btn--outline admin-btn' + (extra ? ' ' + extra : ''), label);
    b.type = 'button';
    return b;
  }

  function makeList(config) {
    const q = function (attr) { return document.querySelector('[' + attr + '="' + config.name + '"]'); };
    const filters = q('data-biz-filters');
    const status = q('data-biz-status');
    const empty = q('data-biz-empty');
    const rows = q('data-biz-rows');
    const tableWrap = rows ? rows.closest('.admin-table-wrap') : null;
    const pageText = q('data-biz-page');
    const prev = q('data-biz-prev');
    const next = q('data-biz-next');
    let page = 1;
    let requestNumber = 0;
    let timer = null;

    function say(text, kind) {
      status.textContent = text;
      status.className = 'auth-status auth-status--' + kind;
      status.hidden = !text;
    }

    async function load() {
      const thisRequest = ++requestNumber;
      const params = new URLSearchParams({ page: page, limit: config.limit || 15 });
      Array.prototype.forEach.call(filters.elements, function (field) {
        if (field.name && field.value.trim()) params.set(field.name, field.value.trim());
      });
      const answer = await call(config.url + '?' + params.toString());
      if (thisRequest !== requestNumber) return;
      if (!answer || !answer.response.ok) {
        say(problem(answer, 'This list could not be loaded.'), 'error');
        return;
      }
      const items = answer.result[config.key];
      const total = answer.result.pagination.total;
      const totalPages = Math.max(answer.result.pagination.totalPages, 1);
      if (items.length === 0 && total > 0 && page > 1) {
        page = totalPages;
        return load();
      }
      config.render(items, answer.result);
      if (tableWrap) tableWrap.hidden = total === 0;
      empty.hidden = total !== 0;
      pageText.textContent = total === 0 ? '' : 'Page ' + page + ' of ' + totalPages + ' · ' + total + ' in total';
      prev.disabled = page <= 1;
      next.disabled = page >= totalPages;
    }

    filters.addEventListener('submit', function (event) { event.preventDefault(); });
    Array.prototype.forEach.call(filters.elements, function (field) {
      field.addEventListener(field.tagName === 'SELECT' || field.type === 'date' ? 'change' : 'input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () { page = 1; load(); }, field.tagName === 'SELECT' ? 0 : TYPING_DELAY);
      });
    });
    prev.addEventListener('click', function () { page -= 1; load(); });
    next.addEventListener('click', function () { page += 1; load(); });
    return { load: load, say: say, status: status };
  }

  function statsChanged() {
    document.dispatchEvent(new CustomEvent('easytrip:finance-changed'));
  }

  const providers = makeList({
    name: 'providers', url: '/api/admin/providers', key: 'providers', limit: 10,
    render: function (items) {
      document.querySelector('[data-biz-list="providers"]').replaceChildren(...items.map(providerCard));
    }
  });

  function fact(label, value) {
    const row = element('div');
    row.append(element('dt', '', label), element('dd', '', value || '—'));
    return row;
  }

  function providerCard(p) {
    const card = element('article', 'biz-card');
    const head = element('div', 'biz-card__head');
    const titleBox = element('div');
    titleBox.append(element('h3', 'biz-card__title', p.businessName), element('p', 'admin-table__sub',
      (CATEGORIES[p.category] || p.category) + ' · ' + p.location));
    head.append(titleBox, badge(p.status, PROVIDER_STATUS[p.status]));
    const facts = element('dl', 'biz-card__facts');
    const phone = element('a', '', p.phone);
    phone.href = 'tel:' + p.phone;
    const phoneRow = element('div');
    phoneRow.append(element('dt', '', 'Phone'), (function () { const dd = element('dd'); dd.append(phone); return dd; })());
    facts.append(
      fact('Applicant', p.legalName + ' (' + p.name + ')'),
      fact('Email', p.email + (p.emailVerified ? ' · verified' : ' · not verified')),
      phoneRow,
      fact('Identity', ID_STATUS[p.idStatus] || 'Not started'),
      fact('Account', p.accountStatus === 'active' ? 'Active' : 'Suspended'),
      fact('Submitted', dateTime(p.submittedAt)),
      fact('Listings / bookings', p.listings + ' / ' + p.bookings),
      fact('Earnings', p.wallet ? 'available ' + money(p.wallet.available) + ' · pending ' + money(p.wallet.pending) + ' · withdrawn ' + money(p.wallet.totalWithdrawn) : '—')
    );
    const description = element('p', 'biz-card__text', p.description);
    const card2 = [head, facts, description];
    if (p.extraInfo) card2.push(element('p', 'biz-card__text biz-card__text--muted', 'More: ' + p.extraInfo));
    if (p.reviewNote) card2.push(element('p', 'biz-card__text biz-card__text--muted', 'Last note: ' + p.reviewNote));

    const actions = element('div', 'admin-table__actions admin-table__actions--wrap');
    const decide = function (decision, label, needsNote) {
      const b = button(label, decision === 'reject' || decision === 'suspend' ? 'admin-btn--danger' : decision === 'approve' ? 'et-btn--primary' : '');
      b.addEventListener('click', async function () {
        let note = '';
        if (needsNote) {
          note = window.prompt(label + ' — write the ' + (decision === 'request_info' ? 'information you need' : 'reason') + '. It is emailed to the applicant.', '');
          if (note === null) return;
          if (!note.trim()) return providers.say('A note is needed for this decision.', 'error');
        } else if (!window.confirm(label + ' ' + p.businessName + '? The applicant is emailed.')) {
          return;
        }
        const answer = await call('/api/admin/providers/' + p.userId + '/decision', json('POST', { decision: decision, note: note }));
        providers.say(answer && answer.response.ok ? answer.result.message : problem(answer, 'The decision could not be saved.'),
          answer && answer.response.ok ? 'success' : 'error');
        providers.status.focus();
        providers.load();
        document.dispatchEvent(new CustomEvent('easytrip:providers-changed'));
      });
      actions.append(b);
    };
    if (p.status === 'pending' || p.status === 'info_required') {
      decide('approve', 'Approve', false);
      if (p.status === 'pending') decide('request_info', 'Ask for information', true);
      decide('reject', 'Reject', true);
    } else if (p.status === 'approved') {
      decide('suspend', 'Suspend', true);
    } else if (p.status === 'suspended' || p.status === 'rejected') {
      decide('approve', p.status === 'suspended' ? 'Reactivate' : 'Approve after all', false);
    }
    const details = button('Listings, bookings and money');
    const more = element('div', 'biz-card__more');
    more.hidden = true;
    details.setAttribute('aria-expanded', 'false');
    details.addEventListener('click', async function () {
      const open = more.hidden;
      more.hidden = !open;
      details.setAttribute('aria-expanded', String(open));
      if (!open || more.dataset.loaded) return;
      const answer = await call('/api/admin/providers/' + p.userId);
      if (!answer || !answer.response.ok) {
        more.textContent = problem(answer, 'The details could not be loaded.');
        return;
      }
      more.dataset.loaded = '1';
      const r = answer.result;
      more.append(element('h4', 'biz-card__sub', 'Listings (' + r.listings.length + ')'));
      const listingList = element('ul', 'biz-card__list');
      r.listings.forEach(function (l) { listingList.append(element('li', '', l.name + ' · ' + l.type + ' · ' + money(l.price) + '/night · ' + l.status + ' · ' + l.bookings + ' bookings')); });
      more.append(listingList);
      more.append(element('h4', 'biz-card__sub', 'Latest bookings (' + r.bookings.length + ')'));
      const bookingList = element('ul', 'biz-card__list');
      r.bookings.slice(0, 10).forEach(function (b) { bookingList.append(element('li', '', b.reference + ' · ' + b.stay.name + ' · ' + b.user.name + ' · ' + money(b.total) + ' · ' + b.statusLabel)); });
      more.append(bookingList);
      more.append(element('h4', 'biz-card__sub', 'Wallet: available ' + money(r.wallet.available) + ', pending ' + money(r.wallet.pending) +
        ', reserved ' + money(r.wallet.reserved) + ', earned ' + money(r.wallet.totalEarned) + ', withdrawn ' + money(r.wallet.totalWithdrawn)));
      const txList = element('ul', 'biz-card__list');
      r.transactions.slice(0, 10).forEach(function (t) {
        txList.append(element('li', '', dateTime(t.createdAt) + ' · ' + t.reference + ' · ' + t.type.replace(/_/g, ' ') +
          (t.availableChange ? ' · available ' + (t.availableChange > 0 ? '+' : '') + money(t.availableChange) : '') +
          (t.pendingChange ? ' · pending ' + (t.pendingChange > 0 ? '+' : '') + money(t.pendingChange) : '')));
      });
      more.append(txList);
      more.append(element('h4', 'biz-card__sub', 'Withdrawals (' + r.withdrawals.length + ')'));
      const wList = element('ul', 'biz-card__list');
      r.withdrawals.forEach(function (w) { wList.append(element('li', '', w.reference + ' · ' + money(w.amount) + ' · ' + WITHDRAWAL_STATUS[w.status])); });
      more.append(wList);
    });
    actions.append(details);
    card.append(...card2, actions, more);
    return card;
  }

  const withdrawals = makeList({
    name: 'withdrawals', url: '/api/admin/withdrawals', key: 'withdrawals',
    render: function (items, result) {
      const open = document.querySelector('[data-fin="openAmount"]');
      if (open) open.textContent = money(result.open.amount) + ' requested';
      document.querySelector('[data-biz-rows="withdrawals"]').replaceChildren(...items.map(withdrawalRow));
    }
  });

  function withdrawalRow(w) {
    const tr = element('tr');
    const provider = element('td');
    provider.append(element('span', 'admin-table__name', w.provider.business || w.provider.name),
      element('span', 'admin-table__sub', w.provider.name + ' · ' + w.provider.email));
    if (w.provider.phone) {
      const tel = element('a', 'admin-table__sub', w.provider.phone);
      tel.href = 'tel:' + w.provider.phone;
      provider.append(tel);
    }
    const payTo = element('td');
    payTo.append(element('span', 'admin-table__name', w.payoutMethod.replace(/_/g, ' ')), element('span', 'admin-table__sub', w.payoutDetails));
    if (w.providerNote) payTo.append(element('span', 'admin-table__sub', 'Note: ' + w.providerNote));
    const amount = element('td', 'credit-amount');
    amount.append(element('span', 'admin-table__name', money(w.amount)), element('span', 'admin-table__sub', w.reference));
    const status = element('td');
    status.append(badge(w.status, WITHDRAWAL_STATUS[w.status]));
    if (w.externalReference) status.append(element('span', 'admin-table__sub', 'Paid: ' + w.externalReference));
    if (w.adminNote) status.append(element('span', 'admin-table__sub', w.adminNote));
    const actions = element('td', 'admin-table__actions admin-table__actions--wrap');
    (w.nextStatuses || []).forEach(function (next) {
      const b = button(NEXT_LABELS[next] || next, next === 'rejected' ? 'admin-btn--danger' : next === 'completed' ? 'et-btn--primary' : '');
      b.addEventListener('click', function () { changeWithdrawal(w, next); });
      actions.append(b);
    });
    tr.append(element('td', '', dateTime(w.createdAt)), provider, payTo, amount, status, actions);
    return tr;
  }

  async function changeWithdrawal(w, next) {
    const body = { status: next };
    if (next === 'completed') {
      const ref = window.prompt('Mark ' + w.reference + ' (' + money(w.amount) + ') as PAID. Only do this after the money was actually sent.\n\nPayment reference (bank transfer or receipt number):', '');
      if (ref === null) return;
      if (!ref.trim()) return withdrawals.say('The payment reference is required to mark a withdrawal as paid.', 'error');
      body.externalReference = ref.trim();
    } else if (next === 'rejected') {
      const note = window.prompt('Reject ' + w.reference + '? The reserved amount becomes available to the provider again. Reason (emailed to the provider):', '');
      if (note === null) return;
      if (!note.trim()) return withdrawals.say('A reason is needed to reject a withdrawal.', 'error');
      body.note = note.trim();
    } else if (next === 'approved' && !window.confirm('Approve ' + w.reference + '? This does NOT pay it: send the payment, then mark it paid.')) {
      return;
    }
    const answer = await call('/api/admin/withdrawals/' + w.id, json('PATCH', body));
    withdrawals.say(answer && answer.response.ok ? answer.result.message : problem(answer, 'The withdrawal could not be changed.'),
      answer && answer.response.ok ? 'success' : 'error');
    withdrawals.status.focus();
    withdrawals.load();
    statsChanged();
  }

  const ledger = makeList({
    name: 'ledger', url: '/api/admin/finance/ledger', key: 'transactions', limit: 20,
    render: function (items, result) {
      const wallets = document.querySelector('[data-fin="walletBalances"]');
      if (wallets) wallets.textContent = money(result.totals.walletBalances);
      document.querySelector('[data-biz-rows="ledger"]').replaceChildren(...items.map(function (t) {
        const tr = element('tr');
        const ref = element('td');
        ref.append(element('span', 'admin-table__name', t.reference || '—'));
        if (t.externalReference) ref.append(element('span', 'admin-table__sub', 'Payment ref. ' + t.externalReference));
        if (t.bookingReference) ref.append(element('span', 'admin-table__sub', 'For ' + t.bookingReference));
        const customer = element('td');
        customer.append(element('span', 'admin-table__name', t.user.name), element('span', 'admin-table__sub', t.user.email));
        const type = element('td');
        type.append(element('span', '', LEDGER_TYPES[t.type] || t.type));
        if (t.note) type.append(element('span', 'admin-table__sub', t.note));
        if (t.adminEmail) type.append(element('span', 'admin-table__sub', 'By ' + t.adminEmail));
        tr.append(element('td', '', dateTime(t.createdAt)), ref, customer, type,
          element('td', 'credit-amount credit-amount--' + (t.amount > 0 ? 'in' : 'out'), (t.amount > 0 ? '+' : '−') + money(Math.abs(t.amount))),
          element('td', 'credit-amount', money(t.balanceAfter)));
        return tr;
      }));
    }
  });

  const emails = makeList({
    name: 'emails', url: '/api/admin/emails', key: 'emails', limit: 25,
    render: function (items, result) {
      const counts = result.counts || {};
      document.querySelector('[data-emails-counts]').textContent = ['sent', 'queued', 'failed', 'skipped']
        .map(function (s) { return (counts[s] || 0) + ' ' + s; }).join(' · ');
      document.querySelector('[data-biz-rows="emails"]').replaceChildren(...items.map(function (e) {
        const tr = element('tr');
        const subject = element('td');
        subject.append(element('span', 'admin-table__name', e.subject), element('span', 'admin-table__sub', e.template));
        const status = element('td');
        status.append(badge(e.status, e.status.charAt(0).toUpperCase() + e.status.slice(1)));
        status.append(element('span', 'admin-table__sub', e.sentAt ? 'Sent ' + dateTime(e.sentAt) : e.attempts + ' attempt' + (e.attempts === 1 ? '' : 's')));
        if (e.lastError) status.append(element('span', 'admin-table__sub', e.lastError));
        const actions = element('td', 'admin-table__actions');
        if (e.retryable) {
          const retry = button('Retry');
          retry.addEventListener('click', async function () {
            const answer = await call('/api/admin/emails/' + e.id + '/retry', json('POST'));
            emails.say(answer && answer.response.ok ? answer.result.message : problem(answer, 'It could not be retried.'), answer && answer.response.ok ? 'success' : 'error');
            emails.load();
            statsChanged();
          });
          actions.append(retry);
        }
        tr.append(element('td', '', dateTime(e.createdAt)), element('td', '', e.to), subject, status, actions);
        return tr;
      }));
    }
  });
  document.querySelector('[data-emails-process]').addEventListener('click', async function () {
    const answer = await call('/api/admin/emails/process', json('POST'));
    emails.say(answer && answer.response.ok ? answer.result.message : problem(answer, 'The queue could not be processed.'), answer && answer.response.ok ? 'success' : 'error');
    emails.load();
  });

  const audit = makeList({
    name: 'audit', url: '/api/admin/audit', key: 'entries', limit: 30,
    render: function (items) {
      document.querySelector('[data-biz-rows="audit"]').replaceChildren(...items.map(function (a) {
        const tr = element('tr');
        const details = a.details ? Object.keys(a.details).filter(function (k) { return a.details[k] !== null; })
          .map(function (k) { return k + ': ' + (typeof a.details[k] === 'object' ? JSON.stringify(a.details[k]) : a.details[k]); }).join(' · ') : '';
        const who = element('td');
        who.append(element('span', 'admin-table__name', a.actor), element('span', 'admin-table__sub', a.ip || ''));
        tr.append(element('td', '', dateTime(a.createdAt)), who, element('td', '', a.action),
          element('td', '', (a.targetType || '') + (a.targetId ? ' #' + a.targetId : '')), cellWith(element('span', 'admin-table__sub', details)));
        return tr;
      }));
    }
  });

  const loaders = { providers: providers.load, finance: function () { withdrawals.load(); ledger.load(); }, emails: emails.load, audit: audit.load };
  const loaded = {};
  function loadVisible() {
    const name = window.location.hash.slice(1).split('/')[0];
    if (loaders[name] && !loaded[name]) {
      loaded[name] = true;
      loaders[name]();
    }
  }
  document.addEventListener('easytrip:admin-ready', loadVisible);
  window.addEventListener('hashchange', loadVisible);
  document.addEventListener('easytrip:providers-changed', function () { loaded.providers = false; });
})();
