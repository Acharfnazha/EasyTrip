(function () {
  'use strict';

  const page = document.querySelector('[data-account-page]');
  if (!page) return;

  const pageRole = page.dataset.accountPage;
  const loading = document.querySelector('[data-account-loading]');
  const problem = document.querySelector('[data-account-problem]');

  function showProblem(message) {
    loading.hidden = true;
    problem.textContent = message;
    problem.hidden = false;
  }

  function connectionProblem() {
    if (window.location.protocol === 'file:') {
      return 'This page needs the server. Run npm start, then open http://localhost:3000.';
    }
    return "We can't reach the server right now. Please try again.";
  }

  function fill(name, value) {
    document.querySelectorAll('[data-user="' + name + '"]').forEach(function (el) {
      el.textContent = value;
    });
  }

  function formatDate(value) {
    return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  async function loadStats() {
    const response = await fetch('/api/admin/stats');
    if (!response.ok) throw new Error('Could not load the statistics');
    const stats = await response.json();
    Object.keys(stats).forEach(function (name) {
      document.querySelectorAll('[data-stat="' + name + '"]').forEach(function (el) {
        el.textContent = stats[name];
        el.dataset.value = stats[name];
      });
      document.querySelectorAll('[data-stat-money="' + name + '"]').forEach(function (el) {
        const value = Number(stats[name]);
        const digits = Number.isInteger(value) ? 0 : 2;
        el.textContent = '$' + value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
      });
    });
  }

  async function init() {
    let user;
    try {
      const response = await fetch('/api/auth/me');
      user = (await response.json()).user;
    } catch (err) {
      showProblem(connectionProblem());
      return;
    }

    if (!user) {
      window.location.replace('/login');
      return;
    }
    const allowed = pageRole === 'customer' ? ['customer', 'provider'] : [pageRole];
    if (allowed.indexOf(user.role) === -1) {
      window.location.replace(user.role === 'admin' ? '/admin' : user.role === 'provider' ? '/provider' : '/account');
      return;
    }
    window.easytripUser = user;

    fill('firstName', user.firstName);
    fill('fullName', user.firstName + ' ' + user.lastName);
    fill('email', user.email);
    fill('memberSince', formatDate(user.createdAt));

    if (pageRole === 'admin') {
      try {
        await loadStats();
      } catch (err) {
        showProblem("We couldn't load the statistics. Please try again.");
        return;
      }
    }

    loading.hidden = true;
    page.hidden = false;
    if (pageRole !== 'admin' && window.location.hash.length > 1) {
      var target = document.getElementById(window.location.hash.slice(1));
      if (target) target.scrollIntoView();
    }

    if (pageRole === 'admin') {
      document.dispatchEvent(new CustomEvent('easytrip:admin-ready'));
    } else if (pageRole === 'provider') {
      document.dispatchEvent(new CustomEvent('easytrip:provider-ready', { detail: user }));
    } else {
      document.dispatchEvent(new CustomEvent('easytrip:account-ready', { detail: user }));
    }
  }

  ['easytrip:stays-changed', 'easytrip:inquiries-changed', 'easytrip:bookings-changed', 'easytrip:verifications-changed', 'easytrip:finance-changed', 'easytrip:providers-changed'].forEach(function (name) {
    document.addEventListener(name, function () {
      loadStats().catch(function () {
      });
    });
  });

  document.querySelectorAll('[data-logout]').forEach(function (button) { button.addEventListener('click', async function () {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.href = '/';
    } catch (err) {
      showProblem(connectionProblem());
    }
  }); });

  window.addEventListener('pageshow', function (event) {
    if (event.persisted) window.location.reload();
  });

  init();
})();
