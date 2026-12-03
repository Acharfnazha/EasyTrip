(function () {
  'use strict';

  const panel = document.querySelector('[data-id-doc]');
  if (!panel) return;

  const q = function (sel) { return panel.querySelector(sel); };

  // The website host accepts at most 4.5 MB per upload. When the photos together are bigger,
  // they are made smaller (as JPEG) before they are sent. Smaller photos are sent unchanged.
  const UPLOAD_LIMIT = 4 * 1000 * 1000;

  async function shrinkPhoto(photo, maxSide) {
    try {
      const bitmap = await createImageBitmap(photo);
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      if (bitmap.close) bitmap.close();
      const smaller = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', 0.9); });
      return smaller && smaller.size < photo.size ? smaller : photo;
    } catch (err) {
      return photo;
    }
  }

  async function fitUpload(data) {
    const entries = Array.from(data.entries());
    const size = function () {
      return entries.reduce(function (sum, entry) { return sum + (entry[1] instanceof Blob ? entry[1].size : 0); }, 0);
    };
    if (size() <= UPLOAD_LIMIT) return data;
    const sides = [2800, 2200, 1700];
    for (let i = 0; i < sides.length && size() > UPLOAD_LIMIT; i++) {
      for (const entry of entries) {
        if (entry[1] instanceof Blob && entry[1].size > 300 * 1000) {
          const smaller = await shrinkPhoto(entry[1], sides[i]);
          if (smaller !== entry[1]) entry[1] = new File([smaller], entry[0] + '.jpg', { type: 'image/jpeg' });
        }
      }
    }
    const fitted = new FormData();
    entries.forEach(function (entry) { fitted.append(entry[0], entry[1]); });
    return fitted;
  }
  const message = q('[data-id-doc-message]');
  const saved = q('[data-id-doc-saved]');
  const savedNotice = q('[data-id-doc-notice]');
  const upload = q('[data-id-doc-upload]');
  const typeSelect = upload.elements.documentType;
  const typeError = q('[data-id-doc-type-error]');
  const photo = upload.elements.document;
  const photoHint = q('[data-id-doc-photo-hint]');
  const photoError = q('[data-id-doc-photo-error]');
  const readButton = q('[data-id-doc-read]');
  const uploadCancel = q('[data-id-doc-upload-cancel]');
  const review = q('[data-id-doc-review]');
  const reviewTitle = q('[data-id-doc-review-title]');
  const reviewNotice = q('[data-id-doc-review-notice]');
  const numberLabel = q('[data-id-doc-number-label]');
  const nationalityField = q('[data-id-doc-nationality]');
  const noExpiryField = q('[data-id-doc-no-expiry-field]');
  const noExpiry = q('[data-id-doc-no-expiry]');
  const checksList = q('[data-id-doc-checks]');
  const warningsList = q('[data-id-doc-warnings]');
  const reviewError = q('[data-id-doc-review-error]');
  const saveButton = q('[data-id-doc-save]');

  const FIELDS = ['surname', 'givenNames', 'documentNumber', 'issuingCountry', 'nationality', 'dateOfBirth', 'expiryDate', 'issueDate'];
  const REQUIRED = ['surname', 'givenNames', 'documentNumber', 'issuingCountry', 'nationality', 'dateOfBirth', 'expiryDate'];
  const SOURCE_NAMES = { mrz: 'machine-readable zone', printed: 'printed text', 'printed-tesseract': 'printed text', digits: 'printed digits', region: 'printed digits', inferred: 'guessed from the document' };
  const percent = function (confidence) { return typeof confidence === 'number' ? ' · confidence ' + Math.round(confidence * 100) + '%' : ''; };
  const STATUS_NOTES = {
    extracted: function (state, confidence) {
      const low = typeof confidence === 'number' && confidence < 0.85;
      return { kind: low ? 'low' : '', text: 'Read from the ' + (SOURCE_NAMES[state.source] || 'photo') + percent(confidence) + (low ? ' · please check it carefully' : '') };
    },
    needs_confirmation: function (state, confidence) {
      return { kind: 'low', text: 'Read from the photo' + percent(confidence) + ', but please check it: ' + state.reason + '.' };
    },
    derived: function () {
      return { kind: 'low', text: 'Not printed on the card: worked out from the country that issued it. Please confirm it.' };
    },
    unreadable: function () {
      return { kind: 'missing', text: 'Printed on the document, but not readable on this photo: type it exactly as printed, or retake the photo closer and in focus.' };
    },
    not_found: function (state, confidence, name) {
      if (REQUIRED.indexOf(name) === -1) return null;
      return { kind: 'missing', text: state.reason.charAt(0).toUpperCase() + state.reason.slice(1) + '.' };
    },
    on_other_side: function () {
      return { kind: '', text: 'Usually printed on the back of the card: type it if your card shows it.' };
    },
    not_applicable: function () { return null; },
  };
  const PHOTO_HINTS = {
    passport: 'Show the whole photo page, flat and in good light, with the two code lines at the bottom ' +
      '(letters, numbers and < signs) in focus and without glare.',
    id_card: 'Show the side with the code lines (letters, numbers and < signs), usually the back. ' +
      'If your card has no code, show the side with your name and dates.',
    driving_licence: 'Show the side with your name, dates and licence number, flat, in good light and in focus.',
  };
  const NUMBER_LABELS = { passport: 'Passport number', id_card: 'Card number', driving_licence: 'Licence number' };
  const DETAIL_NAMES = {
    surname: 'surname', given_names: 'given names', document_number: 'number',
    date_of_birth: 'date of birth', expiry_date: 'expiry date',
  };
  let current = null;
  let reviewType = '';

  function showMessage(text, kind) {
    message.textContent = text;
    message.className = 'auth-status auth-status--' + kind;
    message.hidden = false;
  }

  function hideMessage() {
    message.hidden = true;
  }

  function connectionProblem() {
    return "We can't reach the server right now. Please try again.";
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch (err) {
      return {};
    }
  }

  function formatDate(iso) {
    if (!iso) return '';
    const [year, month, day] = iso.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
    });
  }

  function country(code, name) {
    return code + (name ? ' (' + name + ')' : '');
  }

  function listItem(text, kind) {
    const li = document.createElement('li');
    li.className = 'id-doc-checks__item id-doc-checks__item--' + kind;
    li.textContent = text;
    return li;
  }

  const REVIEW = {
    unverified: 'not verified yet', processing: 'being checked', pending: 'waiting for a review by our team',
    info_required: 'more information needed (see below)', verified: 'verified by EasyTrip', rejected: 'not verified (see below)'
  };

  function statusText(doc) {
    const review = (doc.stageLabel ? doc.stageLabel.toLowerCase() : '') || REVIEW[doc.status] || 'not verified';
    if (doc.readMethod === 'machine_code') {
      return 'Read from the code, ' + review +
        (doc.sameAsRead ? '' : ' (you corrected what was read)') +
        (doc.checkDigitsValid ? '' : '. Some check digits did not match.');
    }
    const missing = doc.checkedOnPhoto.filter(function (detail) { return doc.foundOnPhoto.indexOf(detail) === -1; });
    return 'Typed by you, ' + review + '. Found on the photo: ' + doc.foundOnPhoto.length + ' of ' +
      doc.checkedOnPhoto.length + ' details' +
      (missing.length ? ' (not found: ' + missing.map(function (d) { return DETAIL_NAMES[d]; }).join(', ') + ')' : '') + '.';
  }

  function showSaved(doc, notice) {
    current = doc;
    const fill = function (name, value) { q('[data-saved="' + name + '"]').textContent = value; };
    fill('type', doc.documentTypeName.charAt(0).toUpperCase() + doc.documentTypeName.slice(1));
    fill('name', (doc.givenNames ? doc.givenNames + ' ' : '') + doc.surname);
    fill('number', 'Ending in ' + doc.documentNumberEnd);
    fill('issuingCountry', country(doc.issuingCountry, doc.issuingCountryName));
    q('[data-saved-nationality]').hidden = !doc.nationality;
    fill('nationality', doc.nationality ? country(doc.nationality, doc.nationalityName) : '');
    fill('dateOfBirth', formatDate(doc.dateOfBirth));
    fill('expiryDate', doc.expiryDate ? formatDate(doc.expiryDate) + (doc.expired ? ' (expired)' : '') : 'No expiry date');
    fill('status', statusText(doc));
    savedNotice.textContent = doc.status === 'verified'
      ? 'Our team checked these details with your selfie: your identity is verified. Scanning another document starts the check again.'
      : (notice || '');
    saved.hidden = false;
    upload.hidden = true;
    review.hidden = true;
    document.dispatchEvent(new CustomEvent('easytrip:id-doc-changed', { detail: doc }));
  }

  function showHint() {
    photoHint.textContent = 'A JPG, PNG or WebP photo, 5 MB or smaller. ' + PHOTO_HINTS[typeSelect.value];
  }

  function showUpload(canCancel) {
    upload.reset();
    showHint();
    [typeError, photoError].forEach(function (p) { p.hidden = true; });
    [typeSelect, photo].forEach(function (field) { field.removeAttribute('aria-invalid'); });
    uploadCancel.hidden = !canCancel;
    saved.hidden = true;
    review.hidden = true;
    upload.hidden = false;
  }

  function backToStart() {
    if (current) showSaved(current, savedNotice.textContent);
    else showUpload(false);
  }

  function showFieldError(field, errorText, text) {
    errorText.textContent = text;
    errorText.hidden = false;
    field.setAttribute('aria-invalid', 'true');
    field.focus();
  }

  typeSelect.addEventListener('change', function () {
    showHint();
    typeError.hidden = true;
    typeSelect.removeAttribute('aria-invalid');
  });

  upload.addEventListener('submit', async function (event) {
    event.preventDefault();
    hideMessage();
    [typeError, photoError].forEach(function (p) { p.hidden = true; });
    [typeSelect, photo].forEach(function (field) { field.removeAttribute('aria-invalid'); });

    const file = photo.files[0] || upload.cameraPhoto;
    if (!file) {
      showFieldError(photo, photoError, 'Choose a photo of your document.');
      return;
    }

    const consent = upload.elements.consent;
    if (consent && !consent.checked) {
      showFieldError(consent, q('[data-id-doc-consent-error]'), 'Please confirm that you agree, so we can read your document.');
      return;
    }
    const data = new FormData();
    data.append('documentType', typeSelect.value);
    data.append('consent', 'true');
    data.append('document', file);
    const back = upload.elements.back && upload.elements.back.files[0];
    if (back) data.append('back', back);
    readButton.disabled = true;
    readButton.textContent = 'Reading the document...';

    let response;
    let result;
    try {
      response = await fetch('/api/id-document/scan', { method: 'POST', body: await fitUpload(data) });
      result = await readJson(response);
    } catch (err) {
      showFieldError(photo, photoError, connectionProblem());
      return;
    } finally {
      readButton.disabled = false;
      readButton.textContent = 'Read the document';
    }

    if (response.status === 401) {
      showFieldError(photo, photoError, 'Your session has ended. Please log in again.');
      return;
    }
    if (!response.ok) {
      if (result.fields && result.fields.documentType) {
        showFieldError(typeSelect, typeError, result.fields.documentType);
        return;
      }
      if (result.reason === 'wrong-type' && result.detectedType && PHOTO_HINTS[result.detectedType]) {
        typeSelect.value = result.detectedType;
        showHint();
      }
      showFieldError(photo, photoError, result.error || "The photo couldn't be read. Please try another photo.");
      return;
    }

    upload.reset();
    showReview(result);
  });

  uploadCancel.addEventListener('click', backToStart);

  function clearReviewErrors() {
    reviewError.hidden = true;
    review.querySelectorAll('[data-error-for]').forEach(function (p) {
      p.hidden = true;
      p.textContent = '';
    });
    review.querySelectorAll('[aria-invalid]').forEach(function (field) {
      field.removeAttribute('aria-invalid');
    });
  }

  function codeChecks(result) {
    const checks = result.checks;
    return [
      listItem('Code found: ' + (result.documentType === 'passport' ? 'a passport' : 'an ID card'), 'ok'),
      checks.checkDigitsValid
        ? listItem('Check digits: they all match', 'ok')
        : listItem("Check digits: they don't match for the " + checks.failedCheckDigits.join(', '), 'problem'),
      checks.namesMatchPrintedText
        ? listItem('Names: the same as the names printed on the document', 'ok')
        : listItem('Names: not found in the printed text, so check them', 'problem'),
      checks.countryCodesRecognised
        ? listItem('Country codes: recognised', 'ok')
        : listItem('Country codes: not recognised', 'problem'),
      checks.expired ? listItem('Expiry: this document has expired', 'problem') : listItem('Expiry: not expired', 'ok'),
    ];
  }

  function typedChecks(result) {
    const shown = FIELDS.filter(function (name) {
      return !(name === 'nationality' && result.documentType === 'driving_licence');
    });
    const filled = shown.filter(function (name) { return result.details[name]; }).length;
    if (filled === 0) {
      return [listItem('No machine-readable code, and no details could be read: type them exactly as they ' +
        'are printed on your ' + result.documentTypeName + '.', 'warning')];
    }
    const items = [listItem(filled + ' of ' + shown.length + ' details were read from the text printed on your ' +
      result.documentTypeName + '. Check each one against the ' + result.documentTypeName + '.', 'ok')];
    if (filled < shown.length) {
      items.push(listItem('Type the empty fields exactly as they are printed.', 'warning'));
    }
    return items;
  }

  function yearsFromToday(years) {
    const date = new Date();
    date.setFullYear(date.getFullYear() + years);
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function setDateLimits() {
    review.elements.dateOfBirth.min = yearsFromToday(-120);
    review.elements.dateOfBirth.max = yearsFromToday(-18);
    review.elements.expiryDate.min = yearsFromToday(0);
    review.elements.expiryDate.max = yearsFromToday(30);
  }

  function markField(name, result) {
    const input = review.elements[name];
    if (!input) return;
    let note = input.parentElement.querySelector('.id-doc-conf');
    if (!note) {
      note = document.createElement('p');
      note.className = 'id-doc-conf';
      input.insertAdjacentElement('afterend', note);
    }
    const value = result.details[name];
    const confidence = result.confidence ? result.confidence[name] : undefined;
    input.classList.remove('is-low-confidence', 'is-missing');
    note.hidden = false;
    const state = result.fieldStatus ? result.fieldStatus[name] : null;
    if (state && STATUS_NOTES[state.status]) {
      const shown = STATUS_NOTES[state.status](state, confidence, name);
      if (!shown) {
        note.hidden = true;
        return;
      }
      if (shown.kind === 'low') input.classList.add('is-low-confidence');
      if (shown.kind === 'missing') input.classList.add('is-missing');
      note.className = 'id-doc-conf' + (shown.kind ? ' id-doc-conf--' + shown.kind : '');
      note.textContent = shown.text;
      return;
    }
    if (!value) {
      if (REQUIRED.indexOf(name) === -1 || (name === 'nationality' && result.documentType === 'driving_licence')) {
        note.hidden = true;
        return;
      }
      input.classList.add('is-missing');
      note.className = 'id-doc-conf id-doc-conf--missing';
      note.textContent = 'Not readable on the photo: type it exactly as printed, or retake the photo.';
      return;
    }
    const sure = confidence === undefined ? null : Math.round(confidence * 100);
    const low = sure !== null && sure < 85;
    if (low) input.classList.add('is-low-confidence');
    note.className = 'id-doc-conf' + (low ? ' id-doc-conf--low' : '');
    note.textContent = 'Read from the ' + (SOURCE_NAMES[result.sources && result.sources[name]] || 'photo') +
      (sure === null ? '' : ' · confidence ' + sure + '%') + (low ? ' · please check it carefully' : '');
  }

  function showReview(result) {
    if (result.diagnostics && window.console) console.info('[ID reader diagnostics]', result.diagnostics);
    clearReviewErrors();
    reviewType = result.documentType;
    const typed = result.readMethod === 'typed';
    FIELDS.forEach(function (name) {
      review.elements[name].value = result.details[name] || '';
    });

    reviewTitle.textContent = typed ? 'Type the details' : 'Check the details';
    numberLabel.textContent = NUMBER_LABELS[reviewType];
    review.elements.documentNumber.maxLength = reviewType === 'passport' ? 9 : 20;
    nationalityField.hidden = reviewType === 'driving_licence';
    noExpiryField.hidden = reviewType === 'passport';
    setNoExpiry(false);
    setDateLimits();

    FIELDS.forEach(function (name) { markField(name, result); });
    const summary = typeof result.filled === 'number'
      ? [listItem(result.filled + ' of ' + result.expectedFields.length + ' required details were read automatically.', result.filled === result.expectedFields.length ? 'ok' : 'warning')]
      : [];
    checksList.replaceChildren(...summary, ...(typed ? typedChecks(result) : codeChecks(result)));
    warningsList.replaceChildren(...result.warnings.map(function (text) { return listItem(text, 'warning'); }));
    warningsList.hidden = result.warnings.length === 0;
    reviewNotice.textContent = result.notice;

    saved.hidden = true;
    upload.hidden = true;
    review.hidden = false;
    reviewTitle.focus();
  }

  review.addEventListener('submit', async function (event) {
    event.preventDefault();
    clearReviewErrors();

    const details = {};
    FIELDS.forEach(function (name) { details[name] = review.elements[name].value; });
    if (reviewType === 'driving_licence') delete details.nationality;
    if (!details.issueDate) delete details.issueDate;
    details.noExpiry = reviewType !== 'passport' && noExpiry.checked;

    saveButton.disabled = true;
    saveButton.textContent = 'Saving...';
    let response;
    let result;
    try {
      response = await fetch('/api/id-document', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details),
      });
      result = await readJson(response);
    } catch (err) {
      reviewError.textContent = connectionProblem();
      reviewError.hidden = false;
      reviewError.focus();
      return;
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = 'Save these details';
    }

    if (response.ok) {
      showSaved(result.document, result.notice);
      showMessage(result.message, 'success');
      message.focus();
      return;
    }

    reviewError.textContent = response.status === 401
      ? 'Your session has ended. Please log in again.'
      : result.error || "The details couldn't be saved.";
    reviewError.hidden = false;
    let first = null;
    Object.keys(result.fields || {}).forEach(function (name) {
      const field = review.elements[name];
      const errorText = review.querySelector('[data-error-for="' + name + '"]');
      if (errorText) {
        errorText.textContent = result.fields[name];
        errorText.hidden = false;
      }
      if (field) {
        field.setAttribute('aria-invalid', 'true');
        if (!first) first = field;
      }
    });
    (first || reviewError).focus();
  });

  review.addEventListener('input', function (event) {
    const field = event.target;
    if (!field.name || field.getAttribute('aria-invalid') !== 'true') return;
    field.removeAttribute('aria-invalid');
    const errorText = review.querySelector('[data-error-for="' + field.name + '"]');
    if (errorText) errorText.hidden = true;
  });

  function setNoExpiry(on) {
    noExpiry.checked = on;
    review.elements.expiryDate.disabled = on;
    if (on) review.elements.expiryDate.value = '';
  }

  noExpiry.addEventListener('change', function () {
    setNoExpiry(noExpiry.checked);
    review.elements.expiryDate.removeAttribute('aria-invalid');
    review.querySelector('[data-error-for="expiryDate"]').hidden = true;
  });

  q('[data-id-doc-review-cancel]').addEventListener('click', function () {
    hideMessage();
    backToStart();
  });

  q('[data-id-doc-rescan]').addEventListener('click', function () {
    hideMessage();
    showUpload(true);
    typeSelect.focus();
  });

  q('[data-id-doc-delete]').addEventListener('click', async function () {
    if (!window.confirm('Delete your saved document details? This can\'t be undone.')) return;
    let response;
    let result;
    try {
      response = await fetch('/api/id-document', { method: 'DELETE' });
      result = await readJson(response);
    } catch (err) {
      showMessage(connectionProblem(), 'error');
      message.focus();
      return;
    }
    if (response.ok) {
      current = null;
      showUpload(false);
      document.dispatchEvent(new CustomEvent('easytrip:id-doc-changed', { detail: null }));
      showMessage(result.message, 'success');
    } else {
      showMessage(result.error || "The details couldn't be deleted.", 'error');
    }
    message.focus();
  });

  async function start() {
    let response;
    let result;
    try {
      response = await fetch('/api/id-document');
      result = await readJson(response);
    } catch (err) {
      showMessage(connectionProblem(), 'error');
      return;
    }
    if (!response.ok) {
      showMessage(result.error || "Your document details couldn't be loaded.", 'error');
      return;
    }
    if (result.document) showSaved(result.document, result.notice);
    else {
      showUpload(false);
      document.dispatchEvent(new CustomEvent('easytrip:id-doc-changed', { detail: null }));
    }
  }

  document.addEventListener('easytrip:id-doc-reviewed', function (event) {
    if (current) {
      current = event.detail;
      q('[data-saved="status"]').textContent = statusText(current);
    }
  });

  document.addEventListener('easytrip:account-ready', start);
})();
