(function () {
  'use strict';

  const bookingsPanel = document.querySelector('[data-my-bookings]');
  const ticketsPanel = document.querySelector('[data-my-tickets]');
  const historyPanel = document.querySelector('[data-credit-history]');
  if (!bookingsPanel || !ticketsPanel || !historyPanel) return;

  const balance = document.querySelector('[data-credit-balance]');
  const creditRows = historyPanel.querySelector('[data-credit-rows]');
  const creditWrap = historyPanel.querySelector('[data-credit-wrap]');
  const creditEmpty = historyPanel.querySelector('[data-credit-empty]');

  const STATUSES = {
    pending: 'Awaiting confirmation', confirmed: 'Confirmed', rejected: 'Not confirmed', cancelled: 'Cancelled',
    completed: 'Completed', refunded: 'Refunded'
  };
  const reserved = document.querySelector('[data-credit-reserved]');
  const TRANSPORTS = { flight: 'Flight', bus: 'Bus', train: 'Train' };
  const CLASSES = {
    flight: { economy: 'Economy', premium: 'Premium Economy', business: 'Business', first: 'First' },
    bus: { standard: 'Standard seating', premium: 'Premium seating' },
    train: { standard: 'Standard class', first: 'First class', sleeper: 'Sleeper' }
  };

  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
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

  function todayIso() {
    const now = new Date();
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
  }

  function count(number, one, many) {
    return number + ' ' + (number === 1 ? one : many);
  }

  async function call(url, options) {
    try {
      const response = await fetch(url, options);
      return { response: response, result: await response.json() };
    } catch (err) {
      return null;
    }
  }

  function totalLine(item) {
    if (item.total === null) return 'Not paid with your wallet';
    return money(item.total) + (item.paymentLabel ? ' · ' + item.paymentLabel : '');
  }

  function extras(item) {
    const box = element('p', 'booking-item__text booking-item__meta');
    if (item.reference) box.append(element('span', '', 'Ref. ' + item.reference));
    if (item.invoice) {
      const link = document.createElement('a');
      link.href = '/api/invoices/' + item.invoice.id + '/pdf';
      link.target = '_blank';
      link.rel = 'noopener';
      link.className = 'booking-item__link';
      link.textContent = 'Invoice ' + item.invoice.number + ' (PDF)';
      box.append(link);
    }
    if (item.status === 'pending' && item.expiresAt) {
      box.append(element('span', '', 'Confirmation expected by ' + showDateTime(item.expiresAt)));
    }
    if (item.decisionNote && ['rejected', 'cancelled', 'refunded'].indexOf(item.status) !== -1) {
      box.append(element('span', '', 'Note: ' + item.decisionNote));
    }
    return box;
  }

  function reviewForm(booking, reload) {
    const form = document.createElement('form');
    form.className = 'review-form';
    form.noValidate = true;
    const legend = element('p', 'review-form__title', 'How was your stay?');
    const stars = element('div', 'review-form__stars');
    stars.setAttribute('role', 'radiogroup');
    stars.setAttribute('aria-label', 'Rating from 1 to 5 stars');
    for (let i = 5; i >= 1; i--) {
      const id = 'rate-' + booking.id + '-' + i;
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'rating';
      input.value = String(i);
      input.id = id;
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = '★';
      label.title = i + (i === 1 ? ' star' : ' stars');
      label.setAttribute('aria-label', label.title);
      stars.append(input, label);
    }
    const comment = document.createElement('textarea');
    comment.name = 'comment';
    comment.maxLength = 1000;
    comment.rows = 2;
    comment.className = 'auth-form__input';
    comment.placeholder = 'Tell other travelers about your stay (optional)';
    comment.setAttribute('aria-label', 'Your review');
    const send = element('button', 'et-btn et-btn--primary admin-btn', 'Send my review');
    send.type = 'submit';
    const note = element('p', 'auth-form__error');
    note.hidden = true;
    form.append(legend, stars, comment, send, note);
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const rating = form.querySelector('input[name="rating"]:checked');
      if (!rating) {
        note.textContent = 'Choose from 1 to 5 stars.';
        note.hidden = false;
        return;
      }
      send.disabled = true;
      const answer = await call('/api/bookings/' + booking.id + '/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: Number(rating.value), comment: comment.value })
      });
      send.disabled = false;
      if (answer && answer.response.ok) {
        reload();
        return;
      }
      note.textContent = (answer && answer.result.error) || 'Your review could not be sent.';
      note.hidden = false;
    });
    return form;
  }

  function routeOf(ticket) {
    return TRANSPORTS[ticket.type] + ', ' + ticket.origin + ' to ' + ticket.destination;
  }

  function describe(change) {
    if (change.type === 'booking') return 'Booking: ' + (change.stay || 'a stay');
    if (change.type === 'ticket') return 'Ticket: ' + (change.ticket ? routeOf(change.ticket) : 'a ticket');
    if (change.type === 'refund') {
      if (change.ticket) return 'Refund: ' + routeOf(change.ticket);
      return 'Refund: ' + (change.stay || 'a cancelled booking');
    }
    const what = change.type === 'top_up' ? 'Deposit to your wallet' : 'Adjustment by EasyTrip';
    return change.note ? what + ' (' + change.note + ')' : what;
  }

  function historyRow(change) {
    const tr = document.createElement('tr');
    const adding = change.amount > 0;
    tr.append(
      element('td', '', showDateTime(change.createdAt)),
      (function () {
        const cell = element('td', '', describe(change));
        if (change.reference) cell.append(element('span', 'admin-table__sub', 'Ref. ' + change.reference));
        return cell;
      })(),
      element('td', 'credit-amount credit-amount--' + (adding ? 'in' : 'out'),
        (adding ? '+' : '−') + money(Math.abs(change.amount))),
      element('td', 'credit-amount', money(change.balanceAfter))
    );
    tr.children[2].dataset.label = 'Amount';
    tr.children[3].dataset.label = 'Credit after';
    return tr;
  }

  async function loadCredit() {
    const answer = await call('/api/credit/mine');
    if (!answer || !answer.response.ok) return;
    balance.textContent = money(answer.result.available !== undefined ? answer.result.available : answer.result.credit);
    if (reserved) {
      reserved.textContent = answer.result.reserved > 0
        ? money(answer.result.reserved) + ' is reserved by booking requests waiting for confirmation.'
        : '';
      reserved.hidden = !(answer.result.reserved > 0);
    }
    creditRows.replaceChildren(...answer.result.history.map(historyRow));
    creditWrap.hidden = answer.result.history.length === 0;
    creditEmpty.hidden = answer.result.history.length !== 0;
  }

  function makeList(panel, config) {
    const list = panel.querySelector('[data-list]');
    const status = panel.querySelector('[data-list-status]');

    function showStatus(text, kind) {
      status.textContent = text;
      status.className = 'auth-status' + (kind ? ' auth-status--' + kind : '');
      status.hidden = false;
    }

    function cancelButton(item) {
      const button = element('button', 'et-btn et-btn--outline admin-btn admin-btn--danger');
      button.type = 'button';
      button.append('Cancel this ' + config.noun, element('span', 'et-visually-hidden', ': ' + config.nameOf(item)));
      button.addEventListener('click', function () { cancel(item, button); });
      return button;
    }

    async function load() {
      const answer = await call(config.listUrl);
      if (!answer) {
        showStatus("We can't reach the server right now, so your " + config.noun + "s can't be shown.", 'error');
        return;
      }
      if (!answer.response.ok) {
        showStatus(answer.result.error || 'Your ' + config.noun + "s couldn't be loaded.", 'error');
        return;
      }
      const items = answer.result[config.key];
      list.replaceChildren(...items.map(function (item) {
        const canCancel = (item.status === 'pending' || item.status === 'confirmed') && config.startOf(item) > todayIso();
        return config.draw(item, canCancel ? cancelButton(item) : null);
      }));
      if (items.length === 0) showStatus(config.empty);
      else status.hidden = true;
    }

    async function cancel(item, button) {
      const refund = item.paidWithCredit ? ' ' + money(item.paidWithCredit) + ' goes back to your wallet.' : '';
      if (!window.confirm('Cancel your ' + config.noun + ' (' + config.nameOf(item) + ')?' + refund)) return;

      button.disabled = true;
      const answer = await call(config.cancelUrl(item), { method: 'POST' });
      if (!answer) {
        button.disabled = false;
        showStatus("We can't reach the server right now. Please try again.", 'error');
        status.focus();
        return;
      }
      await Promise.all([load(), loadCredit()]);
      showStatus(answer.response.ok ? answer.result.message : (answer.result.error || 'It could not be cancelled.'),
        answer.response.ok ? 'success' : 'error');
      status.focus();
    }

    return { load: load };
  }

  function badge(item) {
    return element('span', 'messages-badge messages-badge--' + item.status, STATUSES[item.status]);
  }

  const bookings = makeList(bookingsPanel, {
    key: 'bookings',
    noun: 'booking',
    listUrl: '/api/bookings/mine',
    cancelUrl: function (booking) { return '/api/bookings/' + booking.id + '/cancel'; },
    nameOf: function (booking) { return booking.stay.name; },
    startOf: function (booking) { return booking.startDate; },
    empty: 'You have no bookings yet. Open a hotel or a chalet and send a booking request.',
    draw: function (booking, button) {
      const item = element('li', 'messages-item booking-item');

      const img = document.createElement('img');
      img.className = 'booking-item__img';
      img.src = booking.stay.image;
      img.alt = '';
      img.width = 96;
      img.height = 72;
      img.loading = 'lazy';

      const body = document.createElement('div');
      const head = element('div', 'messages-item__head');
      head.append(element('span', 'messages-item__topic', booking.stay.name), badge(booking));
      body.append(
        head,
        element('p', 'booking-item__text', booking.stay.location),
        element('p', 'booking-item__text',
          showDay(booking.startDate) + ' to ' + showDay(booking.endDate) + ' · ' +
          count(booking.nights, 'night', 'nights') + ' · ' + count(booking.travelers, 'traveler', 'travelers')),
        element('p', 'booking-item__total', totalLine(booking)),
        extras(booking)
      );
      if (booking.canReview) body.append(reviewForm(booking, bookings.load));
      if (booking.review) body.append(element('p', 'booking-item__text', 'Your rating: ' + '★'.repeat(booking.review.rating)));
      if (button) body.append(button);

      item.append(img, body);
      return item;
    }
  });

  const tickets = makeList(ticketsPanel, {
    key: 'tickets',
    noun: 'ticket',
    listUrl: '/api/tickets/mine',
    cancelUrl: function (ticket) { return '/api/tickets/' + ticket.id + '/cancel'; },
    nameOf: function (ticket) { return TRANSPORTS[ticket.type].toLowerCase() + ', ' + ticket.origin + ' to ' + ticket.destination; },
    startOf: function (ticket) { return ticket.departDate; },
    empty: 'You have no tickets yet. Plan a flight, or a bus or train journey, and choose "Buy with my credit".',
    draw: function (ticket, button) {
      const item = element('li', 'messages-item');
      const head = element('div', 'messages-item__head');

      const route = element('span', 'messages-item__topic');
      const arrow = element('span', '', ticket.tripType === 'round' ? ' ⇄ ' : ' → ');
      arrow.setAttribute('aria-hidden', 'true');
      route.append(TRANSPORTS[ticket.type] + ' · ' + ticket.origin, arrow, element('span', 'et-visually-hidden', ' to '), ticket.destination);
      head.append(route, badge(ticket));

      item.append(
        head,
        element('p', 'booking-item__text',
          ticket.tripType === 'round'
            ? 'Round trip · ' + showDay(ticket.departDate) + ', back on ' + showDay(ticket.returnDate)
            : 'One way · ' + showDay(ticket.departDate)),
        element('p', 'booking-item__text',
          count(ticket.travelers, 'traveler', 'travelers') + ' · ' + CLASSES[ticket.type][ticket.seatClass]),
        element('p', 'booking-item__total', totalLine(ticket)),
        extras(ticket)
      );
      if (button) item.append(button);
      return item;
    }
  });

  document.addEventListener('easytrip:account-ready', function () {
    bookings.load();
    tickets.load();
    loadCredit();
  });
})();
