(function () {
  'use strict';

  const panel = document.querySelector('[data-admin-verifications]');
  const dialog = document.querySelector('[data-verify-dialog]');
  if (!panel || !dialog) return;

  const PAGE_SIZE = 10;
  const TYPING_DELAY = 300;
  const STATUSES = {
    unverified: 'In progress (no selfie yet)', processing: 'Processing', pending: 'Manual review required',
    info_required: 'Information requested', verified: 'Verified', rejected: 'Rejected'
  };
  const FIELD_NAMES = {
    surname: 'Surname', givenNames: 'Given names', documentNumber: 'Number', issuingCountry: 'Issuing country',
    nationality: 'Nationality', dateOfBirth: 'Date of birth', expiryDate: 'Expiry date', issueDate: 'Issue date'
  };
  const RESULT_LABELS = { pass: 'Pass', fail: 'Fail', warn: 'Check', not_evaluated: 'Not evaluated', info: 'Info' };
  const DETAILS = { surname: 'surname', given_names: 'given names', document_number: 'number', date_of_birth: 'date of birth', expiry_date: 'expiry date' };

  const q = function (sel, root) { return (root || panel).querySelector(sel); };
  const rows = q('[data-verify-rows]');
  const tableWrap = q('.admin-table-wrap');
  const empty = q('[data-verify-empty]');
  const status = q('[data-verify-status]');
  const pageText = q('[data-verify-page]');
  const prevButton = q('[data-verify-prev]');
  const nextButton = q('[data-verify-next]');
  const filters = q('[data-verify-filters]');

  const form = q('[data-verify-form]', dialog);
  const title = q('[data-verify-title]', dialog);
  const email = q('[data-verify-email]', dialog);
  const dialogStatus = q('[data-verify-dialog-status]', dialog);
  const selfie = q('[data-verify-selfie]', dialog);
  const frames = q('[data-verify-frames]', dialog);
  const FRAMES = { straight: 'Looking straight', left: 'Turned left', right: 'Turned right', closer: 'Closer' };
  const noSelfie = q('[data-verify-no-selfie]', dialog);
  const documentPhoto = q('[data-verify-document]', dialog);
  const documentLink = q('[data-verify-document-link]', dialog);
  const documentCaption = q('[data-verify-document-caption]', dialog);
  const details = q('[data-verify-details]', dialog);
  const decide = q('[data-verify-decide]', dialog);
  const noteError = form.querySelector('[data-error-for="note"]');
  const approveButton = q('[data-verify-approve]', dialog);
  const rejectButton = q('[data-verify-reject]', dialog);
  const backLink = q('[data-verify-back-link]', dialog);
  const backPhoto = q('[data-verify-back]', dialog);
  const checksBox = q('[data-verify-checks]', dialog);
  const infoButton = q('[data-verify-info]', dialog);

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
  function cellWith(child) {
    const cell = document.createElement('td');
    cell.append(child);
    return cell;
  }

  function showDay(iso) {
    return new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function showDateTime(iso) {
    return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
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
    if (answer.response.status === 403) return 'Only admins can review identities.';
    return answer.result.error || fallback;
  }

  function badge(value) {
    return element('span', 'messages-badge messages-badge--' + value, STATUSES[value]);
  }

  function buildRow(item) {
    const tr = document.createElement('tr');
    const who = document.createElement('td');
    who.append(element('span', 'admin-table__name', item.user.name), element('span', 'admin-table__sub', item.user.email));

    const doc = document.createElement('td');
    doc.append(
      element('span', 'admin-table__name', item.documentTypeName.charAt(0).toUpperCase() + item.documentTypeName.slice(1)),
      element('span', 'admin-table__sub', (item.givenNames ? item.givenNames + ' ' : '') + item.surname + ' · ' + item.issuingCountry)
    );

    const statusCell = document.createElement('td');
    statusCell.append(badge(item.status));
    if (item.expired) statusCell.append(element('span', 'admin-table__sub', 'Document expired'));

    const actions = element('td', 'admin-table__actions');
    const open = element('button', 'et-btn et-btn--outline admin-btn');
    open.type = 'button';
    open.dataset.userId = item.userId;
    open.append(item.status === 'pending' ? 'Review' : 'Open', element('span', 'et-visually-hidden', ': ' + item.user.name));
    open.addEventListener('click', function () { openOne(item.userId, open); });
    actions.append(open);

    tr.append(who, doc, element('td', '', item.submittedAt ? showDateTime(item.submittedAt) : '—'), statusCell, actions);
    return tr;
  }

  async function load() {
    const thisRequest = ++requestNumber;
    const params = new URLSearchParams({ page: page, limit: PAGE_SIZE });
    if (filters.elements.q.value.trim()) params.set('q', filters.elements.q.value.trim());
    if (filters.elements.status.value) params.set('status', filters.elements.status.value);

    const answer = await call('/api/admin/verifications?' + params.toString());
    if (thisRequest !== requestNumber) return;
    if (!answer || !answer.response.ok) {
      show(status, problem(answer, 'The verifications could not be loaded.'), 'error');
      return;
    }
    const result = answer.result;
    const total = result.pagination.total;
    if (result.verifications.length === 0 && total > 0) {
      page = result.pagination.totalPages;
      return load();
    }
    const totalPages = Math.max(result.pagination.totalPages, 1);
    rows.replaceChildren(...result.verifications.map(buildRow));
    tableWrap.hidden = total === 0;
    empty.hidden = total !== 0;
    pageText.textContent = total === 0 ? '' : 'Page ' + page + ' of ' + totalPages + ' · ' + total + (total === 1 ? ' document' : ' documents');
    prevButton.disabled = page <= 1;
    nextButton.disabled = page >= totalPages;
  }

  filters.addEventListener('submit', function (event) { event.preventDefault(); });
  filters.elements.q.addEventListener('input', function () {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(function () { page = 1; load(); }, TYPING_DELAY);
  });
  filters.elements.status.addEventListener('change', function () { page = 1; load(); });
  prevButton.addEventListener('click', function () { page -= 1; load(); });
  nextButton.addEventListener('click', function () { page += 1; load(); });

  function detail(label, value, warning) {
    const box = document.createElement('div');
    const dd = element('dd', '', value);
    if (warning) dd.append(element('span', 'verify-review__warn', warning));
    box.append(element('dt', '', label), dd);
    return box;
  }

  function fill(item) {
    current = item;
    title.textContent = 'Identity of ' + item.user.name;
    email.textContent = item.user.email;

    const readNote = item.readMethod === 'machine_code'
      ? 'Read from the machine code' + (item.checkDigitsValid ? '' : ', check digits did not match') +
        (item.sameAsRead ? '' : ', corrected by the customer')
      : 'Typed by the customer';
    const missing = item.foundOnPhoto
      ? Object.keys(DETAILS).filter(function (key) { return item.foundOnPhoto.indexOf(key) === -1; }).map(function (key) { return DETAILS[key]; })
      : [];

    details.replaceChildren(
      detail('Document', item.documentTypeName.charAt(0).toUpperCase() + item.documentTypeName.slice(1)),
      detail('Name on the document', (item.givenNames ? item.givenNames + ' ' : '') + item.surname),
      detail('Account name', item.user.name),
      detail('Number', item.documentNumber),
      detail('Issued by', item.issuingCountry + (item.nationality ? ' · nationality ' + item.nationality : '')),
      detail('Date of birth', showDay(item.dateOfBirth)),
      detail('Expiry date', item.expiryDate ? showDay(item.expiryDate) : 'No expiry date', item.expired ? 'Expired' : ''),
      detail('Camera check', item.hasSelfie
        ? (item.livenessSteps.length === 4 ? 'Done: looked straight, turned left and right, came closer' : 'Not done: the photo was uploaded')
        : '—',
        item.hasSelfie && item.livenessSteps.length !== 4 ? 'Without the camera check, the photo could be of another photo.' : ''),
      detail('How the details were saved', readNote,
        item.readMethod === 'typed' && missing.length ? 'Not found on the document photo: ' + missing.join(', ') : ''),
      detail('Status', STATUSES[item.status] +
        (item.reviewedAt ? ' · ' + showDateTime(item.reviewedAt) + (item.reviewedBy ? ' by ' + item.reviewedBy : '') : ''),
        item.reviewNote ? 'Note: ' + item.reviewNote : '')
    );

    checksBox.replaceChildren();
    if (item.reviewReasons && item.reviewReasons.length) {
      checksBox.append(element('h3', 'admin-card__title', item.status === 'pending' || item.status === 'processing' ? 'Why a manual review is needed' : 'Automated findings when it was submitted'));
      const reasons = element('ul', 'verify-checks');
      item.reviewReasons.forEach(function (reason) {
        const li = element('li', 'verify-checks__item verify-checks__item--' + reason.result);
        li.append(element('strong', '', reason.label + ': '), reason.detail || '');
        reasons.append(li);
      });
      checksBox.append(reasons);
    }
    const auto = item.automatedChecks && item.automatedChecks.checks;
    if (auto && auto.length) {
      checksBox.append(element('h3', 'admin-card__title', 'Automated checks (' + item.automatedChecks.summary.passed + ' of ' + item.automatedChecks.summary.total + ' passed)'));
      const table = element('table', 'admin-table verify-checks__table');
      const body = element('tbody');
      auto.forEach(function (check) {
        const tr = element('tr');
        const result = element('td');
        result.append(element('span', 'verify-result verify-result--' + check.result, RESULT_LABELS[check.result] || check.result));
        tr.append(element('td', '', check.label), result, cellWith(element('span', 'admin-table__sub', check.detail || '')));
        body.append(tr);
      });
      table.append(body);
      checksBox.append(table);
    }
    const ocr = item.ocr;
    if (ocr && ocr.extracted) {
      checksBox.append(element('h3', 'admin-card__title', 'Original reading of the photo (' + (ocr.readMethod === 'machine_code' ? 'MRZ' : 'printed text') +
        (ocr.photos === 2 ? ', front and back' : '') + ')'));
      const table = element('table', 'admin-table verify-checks__table');
      const head = element('thead');
      const headRow = element('tr');
      ['Detail', 'Read', 'Confidence', 'Saved'].forEach(function (label) { headRow.append(element('th', '', label)); });
      head.append(headRow);
      const body = element('tbody');
      const saved = { surname: item.surname, givenNames: item.givenNames, documentNumber: item.documentNumber, issuingCountry: item.issuingCountry,
        nationality: item.nationality, dateOfBirth: item.dateOfBirth, expiryDate: item.expiryDate, issueDate: item.issueDate };
      Object.keys(FIELD_NAMES).forEach(function (field) {
        const read = ocr.extracted[field] || '';
        if (!read && !saved[field]) return;
        const tr = element('tr');
        const confidence = ocr.confidence && ocr.confidence[field] !== undefined ? Math.round(ocr.confidence[field] * 100) + '% (' + (ocr.sources[field] || '') + ')' : '—';
        const edited = (read || '') !== (saved[field] || '');
        tr.append(element('td', '', FIELD_NAMES[field]), element('td', '', read || 'not readable'), element('td', '', confidence),
          element('td', edited ? 'verify-review__warn' : '', (saved[field] || '—') + (edited ? ' (changed by the customer)' : '')));
        body.append(tr);
      });
      table.append(head, body);
      checksBox.append(table);
    }
    if (ocr) {
      const facts = [];
      if (ocr.engine) facts.push('Read with: ' + (ocr.engine === 'paddle' ? 'PaddleOCR (local), Tesseract.js fallback' : 'Tesseract.js (local)'));
      if (ocr.sides && ocr.sides.length > 1) facts.push('Sides detected: ' + ocr.sides.join(' / ') + (ocr.swapped ? ' (sent the other way round, swapped automatically)' : ''));
      const face = item.automatedChecks && item.automatedChecks.face;
      if (face && face.score !== null && face.score !== undefined) {
        facts.push('Face similarity (selfie vs document portrait): ' + face.score + ' (' + face.result + '; levels not calibrated on real documents)');
      }
      if (face && face.liveness) facts.push('Movement measures: ' + JSON.stringify(face.liveness));
      const STATUS_NAMES = { extracted: 'read', needs_confirmation: 'read, to check', derived: 'worked out, not printed', unreadable: 'printed but unreadable',
        not_found: 'not found', on_other_side: 'on the other side', not_applicable: 'not applicable' };
      Object.keys(ocr.fieldStatus || {}).forEach(function (field) {
        const state = ocr.fieldStatus[field];
        if (state.status === 'extracted' || state.status === 'not_applicable') return;
        facts.push((FIELD_NAMES[field] || field) + ': ' + (STATUS_NAMES[state.status] || state.status) + ' (' + state.reason + ')');
      });
      if (facts.length) {
        const list = element('ul', 'verify-checks');
        facts.forEach(function (fact) { list.append(element('li', 'verify-checks__item verify-checks__item--info', fact)); });
        checksBox.append(element('h3', 'admin-card__title', 'How it was read'), list);
      }
      const extra = ocr.extra || {};
      const EXTRA = { fatherName: "Father's name", motherName: "Mother's name", placeOfBirth: 'Place of birth', sex: 'Sex', maritalStatus: 'Marital status', registryNumber: 'Registry number' };
      const keys = Object.keys(EXTRA).filter(function (key) { return extra[key]; });
      if (keys.length) {
        const dl = element('dl', 'account-details');
        keys.forEach(function (key) {
          const box = element('div');
          const dd = element('dd', '', extra[key]);
          dd.dir = 'auto';
          box.append(element('dt', '', EXTRA[key]), dd);
          dl.append(box);
        });
        checksBox.append(element('h3', 'admin-card__title', 'Other details printed on the card (to compare with the photo)'), dl);
      }
    }
    checksBox.hidden = checksBox.children.length === 0;

    if (item.hasBackPhoto) {
      const backUrl = '/api/admin/verifications/' + item.userId + '/document?side=back&t=' + Date.now();
      backPhoto.src = backUrl;
      backPhoto.alt = 'The back of the ' + item.documentTypeName;
      backLink.href = backUrl;
      backLink.hidden = false;
    } else {
      backPhoto.removeAttribute('src');
      backLink.hidden = true;
    }

    if (item.hasDocumentPhoto) {
      const url = '/api/admin/verifications/' + item.userId + '/document?t=' + Date.now();
      documentPhoto.src = url;
      documentPhoto.alt = 'The ' + item.documentTypeName + ' scanned by ' + item.user.name;
      documentLink.href = url;
      documentLink.hidden = false;
      documentCaption.textContent = 'The scanned ' + item.documentTypeName + ' (click to see it full size)';
    } else {
      documentPhoto.removeAttribute('src');
      documentLink.removeAttribute('href');
      documentLink.hidden = true;
      documentCaption.textContent = item.status === 'verified'
        ? 'No photo of the ' + item.documentTypeName + ': it is deleted once the identity is verified.'
        : 'No photo of the ' + item.documentTypeName + ': it was saved before photos were kept. Ask the customer to scan it again if needed.';
    }

    if (item.hasSelfie) {
      selfie.src = '/api/admin/verifications/' + item.userId + '/selfie?t=' + Date.now();
      selfie.alt = 'Selfie sent by ' + item.user.name + ', holding the document';
      selfie.hidden = false;
      noSelfie.hidden = true;
    } else {
      selfie.removeAttribute('src');
      selfie.hidden = true;
      noSelfie.hidden = false;
    }
    frames.replaceChildren(...(item.hasSelfie ? item.livenessSteps : []).map(function (frame) {
      const figure = element('figure', 'verify-review__frame');
      const img = document.createElement('img');
      img.src = '/api/admin/verifications/' + item.userId + '/selfie?frame=' + frame + '&t=' + Date.now();
      img.alt = FRAMES[frame] + ', from the camera check';
      figure.append(img, element('figcaption', '', FRAMES[frame]));
      return figure;
    }));
    frames.hidden = frames.children.length === 0;
    decide.hidden = item.status !== 'pending' && item.status !== 'processing';
    approveButton.disabled = item.expired;
    form.reset();
    noteError.hidden = true;
    form.elements.note.removeAttribute('aria-invalid');
  }

  let opener = null;
  async function openOne(userId, button) {
    const answer = await call('/api/admin/verifications/' + userId);
    if (!answer || !answer.response.ok) {
      show(status, problem(answer, 'This document could not be opened.'), 'error');
      status.focus();
      load();
      return;
    }
    opener = button;
    dialogStatus.hidden = true;
    fill(answer.result.verification);
    dialog.showModal();
    title.focus();
  }

  async function sendDecision(decision) {
    noteError.hidden = true;
    form.elements.note.removeAttribute('aria-invalid');
    const note = form.elements.note.value.trim();
    if ((decision === 'reject' || decision === 'request_info') && !note) {
      noteError.textContent = decision === 'reject' ? 'Say why, so the customer knows what to fix.' : 'Say what information you need.';
      noteError.hidden = false;
      form.elements.note.setAttribute('aria-invalid', 'true');
      form.elements.note.focus();
      return;
    }
    approveButton.disabled = true;
    rejectButton.disabled = true;
    const answer = await call('/api/admin/verifications/' + current.userId, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: decision, note: note })
    });
    approveButton.disabled = false;
    rejectButton.disabled = false;

    if (answer && answer.response.ok) {
      fill(answer.result.verification);
      show(dialogStatus, answer.result.message, 'success');
      dialogStatus.focus();
      load();
      document.dispatchEvent(new CustomEvent('easytrip:verifications-changed'));
      return;
    }
    if (answer && answer.result.fields && answer.result.fields.note) {
      noteError.textContent = answer.result.fields.note;
      noteError.hidden = false;
      form.elements.note.setAttribute('aria-invalid', 'true');
      form.elements.note.focus();
      return;
    }
    show(dialogStatus, problem(answer, 'The decision could not be saved.'), 'error');
    dialogStatus.focus();
  }

  form.addEventListener('submit', function (event) { event.preventDefault(); });
  approveButton.addEventListener('click', function () { sendDecision('approve'); });
  rejectButton.addEventListener('click', function () { sendDecision('reject'); });
  infoButton.addEventListener('click', function () { sendDecision('request_info'); });
  q('[data-verify-close]', dialog).addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('close', function () {
    selfie.removeAttribute('src');
    documentPhoto.removeAttribute('src');
    documentLink.removeAttribute('href');
    frames.replaceChildren();
    const button = opener && (document.body.contains(opener) ? opener : panel.querySelector('[data-user-id="' + current.userId + '"]'));
    if (button) button.focus();
    opener = null;
  });

  document.addEventListener('easytrip:admin-ready', load);
})();
