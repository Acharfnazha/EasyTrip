(function () {
  'use strict';

  const panel = document.querySelector('[data-admin-bookings]');
  if (!panel) return;

  const PAGE_SIZE = 10;
  const TYPING_DELAY = 300;
  const STATUSES = {
    pending: 'Awaiting confirmation', confirmed: 'Confirmed', rejected: 'Rejected', cancelled: 'Cancelled',
    completed: 'Completed', refunded: 'Refunded'
  };

  const q = function (sel) { return panel.querySelector(sel); };
  const rows = q('[data-booking-rows]');
  const tableWrap = q('.admin-table-wrap');
  const empty = q('[data-booking-empty]');
  const status = q('[data-booking-status]');
  const pageText = q('[data-booking-page]');
  const prevButton = q('[data-booking-prev]');
  const nextButton = q('[data-booking-next]');
  const filters = q('[data-booking-filters]');

  let page = 1;
  let requestNumber = 0;
  let typingTimer = null;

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

  function showDay(iso) {
    return new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function showDateTime(iso) {
    return new Date(iso).toLocaleString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  }

  function show(message, kind) {
    status.textContent = message;
    status.className = 'auth-status auth-status--' + kind;
    status.hidden = false;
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
    if (answer.response.status === 403) return 'Only admins can manage bookings.';
    return answer.result.error || fallback;
  }

  function rowButton(label, booking, extraClass) {
    const button = element('button', 'et-btn et-btn--outline admin-btn' + (extraClass ? ' ' + extraClass : ''));
    button.type = 'button';
    button.append(label, element('span', 'et-visually-hidden', ': ' + booking.stay.name + ', ' + booking.user.name));
    return button;
  }

  function buildRow(booking) {
    const tr = document.createElement('tr');

    const customer = document.createElement('td');
    customer.append(element('span', 'admin-table__name', booking.user.name), element('span', 'admin-table__sub', booking.user.email));

    const stay = document.createElement('td');
    stay.append(
      element('span', 'admin-table__name', booking.stay.name),
      element('span', 'admin-table__sub', showDay(booking.startDate) + ' to ' + showDay(booking.endDate)),
      element('span', 'admin-table__sub',
        booking.nights + (booking.nights === 1 ? ' night' : ' nights') + ' · ' +
        booking.travelers + (booking.travelers === 1 ? ' traveler' : ' travelers'))
    );

    const total = element('td', 'credit-amount');
    total.append(element('span', 'admin-table__name', money(booking.total)));
    total.append(element('span', 'admin-table__sub', booking.paymentLabel || (booking.paidWithCredit === null ? 'Not paid' : 'Paid from wallet')));
    if (booking.reference) total.append(element('span', 'admin-table__sub', 'Ref. ' + booking.reference));

    const statusCell = document.createElement('td');
    statusCell.append(element('span', 'messages-badge messages-badge--' + booking.status, STATUSES[booking.status]));

    const actions = element('td', 'admin-table__actions');
    if (booking.invoice) {
      const invoiceLink = element('a', 'et-btn et-btn--outline admin-btn', 'Invoice');
      invoiceLink.href = '/api/invoices/' + booking.invoice.id + '/pdf';
      invoiceLink.target = '_blank';
      invoiceLink.rel = 'noopener';
      actions.append(invoiceLink);
    }
    if (booking.status === 'pending') {
      const confirmButton = rowButton('Confirm', booking);
      confirmButton.addEventListener('click', function () { change(booking, 'confirmed'); });
      actions.append(confirmButton);
    }
    if (booking.status === 'pending') {
      const rejectButton = rowButton('Reject', booking, 'admin-btn--danger');
      rejectButton.addEventListener('click', function () { change(booking, 'rejected'); });
      actions.append(rejectButton);
    }
    if (booking.status === 'confirmed') {
      const cancelButton = rowButton('Cancel', booking, 'admin-btn--danger');
      cancelButton.addEventListener('click', function () { change(booking, 'cancelled'); });
      actions.append(cancelButton);
    }

    tr.append(element('td', '', showDateTime(booking.createdAt)), customer, stay, total, statusCell, actions);
    return tr;
  }

  async function load() {
    const thisRequest = ++requestNumber;
    const params = new URLSearchParams({ page: page, limit: PAGE_SIZE });
    const search = filters.elements.q.value.trim();
    if (search) params.set('q', search);
    if (filters.elements.status.value) params.set('status', filters.elements.status.value);

    const answer = await call('/api/admin/bookings?' + params.toString());
    if (thisRequest !== requestNumber) return;
    if (!answer || !answer.response.ok) {
      show(problem(answer, 'The bookings could not be loaded.'), 'error');
      return;
    }
    const result = answer.result;
    const total = result.pagination.total;
    if (result.bookings.length === 0 && total > 0) {
      page = result.pagination.totalPages;
      return load();
    }
    const totalPages = Math.max(result.pagination.totalPages, 1);
    rows.replaceChildren(...result.bookings.map(buildRow));
    tableWrap.hidden = total === 0;
    empty.hidden = total !== 0;
    pageText.textContent = total === 0 ? ''
      : 'Page ' + page + ' of ' + totalPages + ' · ' + total + (total === 1 ? ' booking' : ' bookings');
    prevButton.disabled = page <= 1;
    nextButton.disabled = page >= totalPages;
  }

  async function change(booking, newStatus) {
    let note = '';
    if (newStatus === 'rejected') {
      note = window.prompt('Why can\'t ' + '"' + booking.stay.name + '"' + ' be confirmed? The customer receives this reason, and the reserved amount is released.', 'Not available on these dates');
      if (note === null) return;
      if (!note.trim()) return show('A reason is needed to reject a request.', 'error');
    } else if (newStatus === 'confirmed') {
      if (!window.confirm('Confirm ' + '"' + booking.stay.name + '"' + '? The payment is captured, an invoice is issued and emailed to the customer.')) return;
    } else if (newStatus === 'cancelled') {
      const refund = booking.paidWithCredit === null
        ? 'It was not paid with credit, so nothing is refunded.'
        : money(booking.paidWithCredit) + ' is refunded to ' + booking.user.name + "'s wallet.";
      if (!window.confirm('Cancel the booking of "' + booking.stay.name + '"? ' + refund)) return;
    }

    const answer = await call('/api/admin/bookings/' + booking.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus, note: note })
    });
    await load();
    if (answer && answer.response.ok) {
      show(answer.result.message, 'success');
      document.dispatchEvent(new CustomEvent('easytrip:bookings-changed'));
    } else {
      show(problem(answer, 'The booking could not be changed.'), 'error');
    }
    status.focus();
  }

  filters.addEventListener('submit', function (event) { event.preventDefault(); });
  filters.elements.q.addEventListener('input', function () {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(function () { page = 1; load(); }, TYPING_DELAY);
  });
  filters.elements.status.addEventListener('change', function () { page = 1; load(); });
  prevButton.addEventListener('click', function () { page -= 1; load(); });
  nextButton.addEventListener('click', function () { page += 1; load(); });

  document.addEventListener('easytrip:admin-ready', load);
})();
