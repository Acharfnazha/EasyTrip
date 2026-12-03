(function () {
  'use strict';

  const page = document.querySelector('[data-account-page="provider"]');
  if (!page) return;
  const q = function (sel) { return page.querySelector(sel); };
  const qa = function (sel) { return Array.prototype.slice.call(page.querySelectorAll(sel)); };

  const STATUS_LABELS = {
    pending: 'Awaiting your confirmation', confirmed: 'Confirmed', rejected: 'Rejected', cancelled: 'Cancelled',
    completed: 'Completed', refunded: 'Refunded'
  };
  const WITHDRAWAL_LABELS = {
    pending: 'Pending', under_review: 'Under review', approved: 'Approved (payment not sent yet)', processing: 'Processing',
    completed: 'Completed (paid)', rejected: 'Rejected', cancelled: 'Cancelled'
  };
  const TRANSACTION_LABELS = {
    earning_pending: 'Earning from a confirmed booking', earning_released: 'Stay completed: earning available',
    earning_reversed: 'Booking refunded: earning reversed', withdrawal_reserved: 'Reserved for a withdrawal',
    withdrawal_released: 'Withdrawal declined or cancelled: amount released', withdrawal_paid: 'Withdrawal paid out', adjustment: 'Adjustment'
  };

  let listings = [];
  let editing = null;

  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function money(amount) {
    return '$' + Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function day(iso) {
    return new Date(String(iso).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function dateTime(iso) {
    return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  async function call(url, options) {
    try {
      const response = await fetch(url, options);
      const type = response.headers.get('content-type') || '';
      return { response: response, result: type.indexOf('json') !== -1 ? await response.json() : {} };
    } catch (err) {
      return null;
    }
  }
  function json(method, body) {
    return { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) };
  }
  function show(box, text, kind) {
    box.textContent = text;
    box.className = 'auth-status auth-status--' + (kind || 'info');
    box.hidden = !text;
  }
  function problem(answer, fallback) {
    if (!answer) return "We can't reach the server right now. Please try again.";
    return answer.result.error || fallback;
  }
  function badge(status, label) {
    return element('span', 'messages-badge messages-badge--' + status, label);
  }
  function setErrors(form, fields) {
    form.querySelectorAll('[data-error-for]').forEach(function (p) { p.hidden = true; p.textContent = ''; });
    form.querySelectorAll('[aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
    let first = null;
    Object.keys(fields || {}).forEach(function (name) {
      const p = form.querySelector('[data-error-for="' + name + '"]');
      const input = form.elements[name];
      if (p) { p.textContent = fields[name]; p.hidden = false; }
      if (input && input.setAttribute) { input.setAttribute('aria-invalid', 'true'); if (!first) first = input; }
    });
    if (first) first.focus();
  }

  const appForm = q('[data-pv-app-form]');
  const appStatus = q('[data-pv-app-status]');
  const stageText = q('[data-pv-stage]');
  const reviewNote = q('[data-pv-review-note]');

  function markStep(name, state) {
    const li = q('[data-step="' + name + '"]');
    li.className = 'pv-steps__item pv-steps__item--' + state;
    li.setAttribute('aria-label', li.querySelector('strong').textContent + ': ' + { done: 'done', current: 'in progress', todo: 'not started', problem: 'needs attention' }[state]);
  }

  function renderMe(me) {
    stageText.textContent = 'Status: ' + me.stageLabel;
    markStep('email', me.emailVerified ? 'done' : 'current');
    const id = me.idStatus;
    markStep('identity', id === 'verified' ? 'done' : id === 'rejected' || id === 'info_required' ? 'problem' : id ? 'current' : 'todo');
    const profile = me.profile;
    const status = profile ? profile.status : null;
    markStep('application', status && status !== 'draft' ? (status === 'info_required' ? 'problem' : 'done') : profile ? 'current' : 'todo');
    markStep('approval', status === 'approved' ? 'done' : status === 'rejected' || status === 'suspended' ? 'problem' : status === 'pending' ? 'current' : 'todo');

    if (profile && profile.reviewNote) {
      show(reviewNote, (status === 'info_required' ? 'Information requested by our team: ' : status === 'suspended' ? 'Suspended: ' : 'Reason: ') + profile.reviewNote,
        status === 'info_required' ? 'info' : 'error');
    } else {
      reviewNote.hidden = true;
    }

    if (profile) {
      ['legalName', 'phone', 'businessName', 'category', 'location', 'description', 'extraInfo'].forEach(function (name) {
        appForm.elements[name].value = profile[name] || '';
      });
    }
    if (typeof countDescription === 'function') countDescription();
    const locked = status === 'pending' || status === 'approved' || status === 'suspended';
    Array.prototype.forEach.call(appForm.elements, function (el) { el.disabled = locked; });
    q('[data-pv-application]').hidden = status === 'approved';
    if (status === 'pending') show(appStatus, 'Your application was submitted on ' + dateTime(profile.submittedAt) + ' and is waiting for review. We will email you the decision.', 'info');

    q('[data-pv-business]').hidden = !me.canUseBusinessTools;
    if (me.canUseBusinessTools) {
      loadBookings();
      loadListings();
      loadWallet();
    }
  }

  async function loadMe() {
    const answer = await call('/api/provider/me');
    if (!answer || !answer.response.ok) {
      show(stageText, problem(answer, 'Your business account could not be loaded.'), 'error');
      return;
    }
    renderMe(answer.result);
  }

  async function saveApplication(submit) {
    const body = { submit: submit };
    ['legalName', 'phone', 'businessName', 'category', 'location', 'description', 'extraInfo'].forEach(function (name) {
      body[name] = appForm.elements[name].value;
    });
    const answer = await call('/api/provider/profile', json('PUT', body));
    if (answer && answer.response.ok) {
      setErrors(appForm, {});
      show(appStatus, answer.result.message, 'success');
      loadMe();
      return;
    }
    if (answer && answer.result.fields) setErrors(appForm, answer.result.fields);
    show(appStatus, problem(answer, 'Your application could not be saved.'), 'error');
    appStatus.focus();
  }

  const descriptionCount = q('[data-pv-description-count]');
  function countDescription() {
    const length = appForm.elements.description.value.trim().length;
    descriptionCount.textContent = length < 30
      ? length + ' / 30 characters minimum (' + (30 - length) + ' more needed)'
      : length + ' / 2000 characters';
    descriptionCount.classList.toggle('pv-count--short', length > 0 && length < 30);
  }
  appForm.elements.description.addEventListener('input', countDescription);
  countDescription();

  appForm.addEventListener('submit', function (event) { event.preventDefault(); saveApplication(true); });
  q('[data-pv-draft]').addEventListener('click', function () { saveApplication(false); });

  const tabs = qa('[data-pv-tab]');
  function selectTab(tab, focus) {
    tabs.forEach(function (other) {
      const on = other === tab;
      other.setAttribute('aria-selected', String(on));
      other.tabIndex = on ? 0 : -1;
      q('[data-pv-panel="' + other.dataset.pvTab + '"]').hidden = !on;
    });
    if (focus) tab.focus();
  }
  tabs.forEach(function (tab, index) {
    tab.addEventListener('click', function () { selectTab(tab); });
    tab.addEventListener('keydown', function (event) {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (step) {
        event.preventDefault();
        selectTab(tabs[(index + step + tabs.length) % tabs.length], true);
      }
    });
  });
  if (window.location.hash === '#requests') selectTab(tabs[0]);

  const bookingRows = q('[data-pv-booking-rows]');
  const bookingStatus = q('[data-pv-bookings-status]');
  const bookingFilter = q('[data-pv-booking-filter]');

  async function loadBookings() {
    const params = new URLSearchParams({ limit: 50 });
    if (bookingFilter.value) params.set('status', bookingFilter.value);
    const answer = await call('/api/provider/bookings?' + params.toString());
    if (!answer || !answer.response.ok) {
      show(bookingStatus, problem(answer, 'The bookings could not be loaded.'), 'error');
      return;
    }
    const list = answer.result.bookings;
    bookingRows.replaceChildren(...list.map(bookingRow));
    q('[data-pv-bookings-empty]').hidden = list.length > 0;
    if (!bookingFilter.value || bookingFilter.value === 'pending') {
      const pending = list.filter(function (b) { return b.status === 'pending'; }).length;
      const count = q('[data-pv-pending-count]');
      count.textContent = pending || '';
      count.dataset.value = pending;
    }
  }

  function bookingRow(booking) {
    const tr = document.createElement('tr');
    const guest = element('td');
    guest.append(element('span', 'admin-table__name', booking.user.name), element('span', 'admin-table__sub', booking.travelers + (booking.travelers === 1 ? ' guest' : ' guests')));
    const stay = element('td');
    stay.append(element('span', 'admin-table__name', booking.stay.name),
      element('span', 'admin-table__sub', day(booking.startDate) + ' to ' + day(booking.endDate) + ' · ' + booking.nights + (booking.nights === 1 ? ' night' : ' nights')),
      element('span', 'admin-table__sub', 'Ref. ' + booking.reference));
    if (booking.specialRequests) stay.append(element('span', 'admin-table__sub', 'Requests: ' + booking.specialRequests));
    const total = element('td', 'credit-amount');
    total.append(element('span', 'admin-table__name', money(booking.total)), element('span', 'admin-table__sub', booking.paymentLabel || ''));
    const statusCell = element('td');
    statusCell.append(badge(booking.status, STATUS_LABELS[booking.status] || booking.status));
    if (booking.status === 'pending' && booking.expiresAt) statusCell.append(element('span', 'admin-table__sub', 'Decide by ' + dateTime(booking.expiresAt)));
    const actions = element('td', 'admin-table__actions');
    if (booking.status === 'pending') {
      const ok = element('button', 'et-btn et-btn--primary admin-btn', 'Confirm');
      ok.type = 'button';
      ok.addEventListener('click', function () { decide(booking, 'confirmed'); });
      const no = element('button', 'et-btn et-btn--outline admin-btn admin-btn--danger', 'Reject');
      no.type = 'button';
      no.addEventListener('click', function () { decide(booking, 'rejected'); });
      actions.append(ok, no);
    }
    if (booking.invoice) {
      const link = element('a', 'et-btn et-btn--outline admin-btn', 'Invoice');
      link.href = '/api/invoices/' + booking.invoice.id + '/pdf';
      link.target = '_blank';
      link.rel = 'noopener';
      actions.append(link);
    }
    tr.append(element('td', '', dateTime(booking.createdAt)), guest, stay, total, statusCell, actions);
    return tr;
  }

  async function decide(booking, status) {
    let note = '';
    if (status === 'rejected') {
      note = window.prompt('Why can\'t you accept this request? (The customer receives this reason.)', 'Not available on these dates');
      if (note === null) return;
      if (!note.trim()) return show(bookingStatus, 'A reason is needed to reject a request.', 'error');
    } else if (!window.confirm('Confirm booking ' + booking.reference + ' for ' + booking.user.name + '? The customer is emailed the confirmation and the invoice.')) {
      return;
    }
    const answer = await call('/api/provider/bookings/' + booking.id, json('PATCH', { status: status, note: note }));
    show(bookingStatus, answer && answer.response.ok ? answer.result.message : problem(answer, 'The booking could not be changed.'),
      answer && answer.response.ok ? 'success' : 'error');
    bookingStatus.focus();
    loadBookings();
    loadWallet();
  }
  bookingFilter.addEventListener('change', loadBookings);

  const listingRows = q('[data-pv-listing-rows]');
  const listingStatus = q('[data-pv-listings-status]');
  const dialog = q('[data-pv-listing-dialog]') || document.querySelector('[data-pv-listing-dialog]');
  const listingForm = dialog.querySelector('[data-pv-listing-form]');
  const listingError = dialog.querySelector('[data-pv-listing-error]');

  async function loadListings() {
    const answer = await call('/api/provider/listings');
    if (!answer || !answer.response.ok) {
      show(listingStatus, problem(answer, 'Your listings could not be loaded.'), 'error');
      return;
    }
    listings = answer.result.listings;
    const select = dialog.querySelector('[data-pv-destinations]');
    if (select.options.length === 0) {
      select.append(...answer.result.destinations.map(function (d) {
        const option = document.createElement('option');
        option.value = d.id;
        option.textContent = (d.name === d.country ? d.country : d.name + ', ' + d.country) + ' (' + d.season + ')';
        return option;
      }));
    }
    listingRows.replaceChildren(...listings.map(listingRow));
    q('[data-pv-listings-empty]').hidden = listings.length > 0;
  }

  function listingRow(listing) {
    const tr = document.createElement('tr');
    const name = element('td');
    name.append(element('span', 'admin-table__name', listing.name), element('span', 'admin-table__sub', listing.type === 'chalet' ? 'Chalet' + (listing.category ? ' · ' + listing.category : '') : 'Hotel'));
    const place = element('td', '', listing.destination.name === listing.destination.country ? listing.destination.country : listing.destination.name + ', ' + listing.destination.country);
    const status = element('td');
    status.append(badge(listing.status, listing.status === 'published' ? 'Published' : 'Hidden'));
    const bookings = element('td', '', listing.bookings + (listing.pendingRequests ? ' (' + listing.pendingRequests + ' waiting)' : ''));
    const actions = element('td', 'admin-table__actions');
    const edit = element('button', 'et-btn et-btn--outline admin-btn', 'Edit');
    edit.type = 'button';
    edit.addEventListener('click', function () { openListing(listing); });
    const remove = element('button', 'et-btn et-btn--outline admin-btn admin-btn--danger', 'Delete');
    remove.type = 'button';
    remove.addEventListener('click', async function () {
      if (!window.confirm('Delete "' + listing.name + '"? A listing with bookings is hidden instead.')) return;
      const answer = await call('/api/provider/listings/' + listing.id, { method: 'DELETE' });
      show(listingStatus, answer && answer.response.ok ? answer.result.message : problem(answer, 'It could not be deleted.'), answer && answer.response.ok ? 'success' : 'error');
      loadListings();
    });
    actions.append(edit, remove);
    tr.append(name, place, element('td', 'credit-amount', money(listing.price)), status, bookings, actions);
    return tr;
  }

  function syncChaletFields() {
    dialog.querySelector('[data-pv-chalet-fields]').hidden = listingForm.elements.type.value !== 'chalet';
  }
  listingForm.elements.type.addEventListener('change', syncChaletFields);

  function openListing(listing) {
    editing = listing || null;
    listingForm.reset();
    setErrors(listingForm, {});
    listingError.hidden = true;
    dialog.querySelector('[data-pv-listing-title]').textContent = listing ? 'Edit "' + listing.name + '"' : 'Add a listing';
    dialog.querySelector('[data-pv-image-hint]').textContent = listing
      ? 'Choose a new photo only to replace the current one (JPG, PNG or WebP, 2 MB or smaller).'
      : 'JPG, PNG or WebP, 2 MB or smaller.';
    if (listing) {
      const f = listingForm.elements;
      f.name.value = listing.name;
      f.type.value = listing.type;
      f.destId.value = listing.destination.id;
      f.category.value = listing.category || '';
      if (listing.setting) f.setting.value = listing.setting;
      f.price.value = listing.price;
      f.maxGuests.value = listing.maxGuests;
      f.checkInTime.value = listing.checkInTime || '';
      f.checkOutTime.value = listing.checkOutTime || '';
      f.description.value = listing.description;
      f.cancellationPolicy.value = listing.cancellationPolicy || '';
      f.imageAlt.value = listing.imageAlt;
      f.publish.checked = listing.status === 'published';
    }
    syncChaletFields();
    dialog.showModal();
  }
  q('[data-pv-add-listing]').addEventListener('click', function () { openListing(null); });
  dialog.querySelector('[data-pv-listing-cancel]').addEventListener('click', function () { dialog.close(); });

  listingForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    const data = new FormData(listingForm);
    data.delete('publish');
    data.set('status', listingForm.elements.publish.checked ? 'published' : 'hidden');
    if (listingForm.elements.type.value !== 'chalet') { data.delete('category'); data.delete('setting'); }
    if (!listingForm.elements.image.files[0]) data.delete('image');
    const save = dialog.querySelector('[data-pv-listing-save]');
    save.disabled = true;
    const answer = await call(editing ? '/api/provider/listings/' + editing.id : '/api/provider/listings', { method: editing ? 'PUT' : 'POST', body: data });
    save.disabled = false;
    if (answer && answer.response.ok) {
      dialog.close();
      show(listingStatus, answer.result.message, 'success');
      loadListings();
      return;
    }
    if (answer && answer.result.fields) setErrors(listingForm, answer.result.fields);
    show(listingError, problem(answer, 'The listing could not be saved.'), 'error');
  });

  const withdrawForm = q('[data-pv-withdraw-form]');
  const withdrawStatus = q('[data-pv-withdraw-status]');

  async function loadWallet() {
    const answer = await call('/api/provider/wallet');
    if (!answer || !answer.response.ok) {
      show(withdrawStatus, problem(answer, 'Your earnings could not be loaded.'), 'error');
      return;
    }
    const result = answer.result;
    Object.keys(result.wallet).forEach(function (key) {
      const box = q('[data-pv-money="' + key + '"]');
      if (box) box.textContent = money(result.wallet[key]);
    });
    q('[data-pv-commission]').textContent = result.summary.completed + ' completed, ' + result.summary.upcoming + ' upcoming stays';
    q('[data-pv-withdrawal-rows]').replaceChildren(...result.withdrawals.map(function (w) {
      const tr = document.createElement('tr');
      const ref = element('td');
      ref.append(element('span', 'admin-table__name', w.reference), element('span', 'admin-table__sub', w.payoutDetails));
      if (w.externalReference) ref.append(element('span', 'admin-table__sub', 'Payment ref. ' + w.externalReference));
      if (w.adminNote) ref.append(element('span', 'admin-table__sub', 'Note: ' + w.adminNote));
      const status = element('td');
      status.append(badge(w.status, WITHDRAWAL_LABELS[w.status]));
      const actions = element('td', 'admin-table__actions');
      if (w.status === 'pending' || w.status === 'under_review') {
        const cancel = element('button', 'et-btn et-btn--outline admin-btn', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', async function () {
          if (!window.confirm('Cancel withdrawal ' + w.reference + '? The amount becomes available again.')) return;
          const r = await call('/api/provider/withdrawals/' + w.id + '/cancel', json('POST'));
          show(withdrawStatus, r && r.response.ok ? r.result.message : problem(r, 'It could not be cancelled.'), r && r.response.ok ? 'success' : 'error');
          loadWallet();
        });
        actions.append(cancel);
      }
      tr.append(element('td', '', dateTime(w.createdAt)), ref, element('td', 'credit-amount', money(w.amount)), status, actions);
      return tr;
    }));
    q('[data-pv-withdrawals-empty]').hidden = result.withdrawals.length > 0;
    q('[data-pv-withdrawal-rows]').closest('.admin-table-wrap').hidden = result.withdrawals.length === 0;
    q('[data-pv-transaction-rows]').replaceChildren(...result.transactions.map(function (t) {
      const tr = document.createElement('tr');
      const what = element('td');
      what.append(element('span', 'admin-table__name', TRANSACTION_LABELS[t.type] || t.type),
        element('span', 'admin-table__sub', [t.reference, t.bookingReference, t.withdrawalReference].filter(Boolean).join(' · ')));
      const change = function (value) {
        return element('td', 'credit-amount' + (value > 0 ? ' credit-amount--in' : value < 0 ? ' credit-amount--out' : ''),
          value === 0 ? '—' : (value > 0 ? '+' : '−') + money(Math.abs(value)));
      };
      tr.append(element('td', '', dateTime(t.createdAt)), what, change(t.availableChange), change(t.pendingChange), change(t.reservedChange));
      return tr;
    }));
    q('[data-pv-transactions-empty]').hidden = result.transactions.length > 0;
    q('[data-pv-transaction-rows]').closest('.admin-table-wrap').hidden = result.transactions.length === 0;
  }

  withdrawForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    const body = {};
    ['amount', 'payoutMethod', 'payoutDetails', 'note'].forEach(function (name) { body[name] = withdrawForm.elements[name].value; });
    const button = withdrawForm.querySelector('[type="submit"]');
    button.disabled = true;
    const answer = await call('/api/provider/withdrawals', json('POST', body));
    button.disabled = false;
    if (answer && answer.response.ok) {
      withdrawForm.reset();
      setErrors(withdrawForm, {});
      show(withdrawStatus, answer.result.message, 'success');
      loadWallet();
      return;
    }
    if (answer && answer.result.fields) setErrors(withdrawForm, answer.result.fields);
    show(withdrawStatus, problem(answer, 'The withdrawal could not be requested.'), 'error');
  });

  document.addEventListener('easytrip:provider-ready', loadMe);
})();
