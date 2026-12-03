(function () {
  'use strict';

  const card = document.querySelector('[data-provider-cta]');
  if (!card) return;
  const button = card.querySelector('[data-provider-apply]');
  const status = card.querySelector('[data-provider-apply-status]');

  document.addEventListener('easytrip:account-ready', function (event) {
    const user = event.detail || window.easytripUser;
    if (user && user.role === 'provider') {
      card.querySelector('#provider-cta-title').textContent = 'Your business on EasyTrip';
      card.querySelector('.account-card__text').textContent =
        'Manage your application, listings, booking requests, earnings and withdrawals on your business dashboard.';
      const link = document.createElement('a');
      link.className = 'et-btn et-btn--primary';
      link.href = 'provider.html';
      link.textContent = 'Open my business dashboard';
      button.replaceWith(link);
    }
    if (new URLSearchParams(window.location.search).get('review')) {
      const bookings = document.querySelector('[data-my-bookings]');
      if (bookings) bookings.scrollIntoView({ behavior: 'smooth' });
    }
  });

  button.addEventListener('click', async function () {
    if (!window.confirm('Apply as a service provider? Your account will become a business account. You can still book as a traveler.')) return;
    button.disabled = true;
    try {
      const response = await fetch('/api/provider/apply', { method: 'POST' });
      const result = await response.json();
      if (response.ok) {
        window.location.href = 'provider.html';
        return;
      }
      status.textContent = result.error || 'This could not be done.';
      status.className = 'auth-status auth-status--error';
    } catch (err) {
      status.textContent = "We can't reach the server right now. Please try again.";
      status.className = 'auth-status auth-status--error';
    }
    status.hidden = false;
    button.disabled = false;
  });
})();
