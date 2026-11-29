const form = document.querySelector('form');
const button = form.querySelector('button');
const status = document.createElement('p');
status.setAttribute('role', 'status');
form.after(status);

function showSuccess(message) {
  status.className = 'success';
  status.textContent = message;
  form.hidden = true;
}

function showError(message) {
  status.className = '';
  status.textContent = message;
}

// 1. Megerősítő linkről (?confirmed=1) visszatérő látogató kezelése
const params = new URLSearchParams(window.location.search);
if (params.get('confirmed') === '1') {
  showSuccess('Your email is confirmed. You’re on the PEAK waitlist — look out for launch news and beta invites.');
  window.history.replaceState({}, document.title, window.location.pathname);
}

// 2. Űrlap beküldése -> megerősítő e-mail kiküldése
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (location.protocol === 'file:') {
    showError('Offline preview. Open the hosted page to join the waitlist.');
    return;
  }
  button.disabled = true;
  const fields = new FormData(form);
  try {
    const response = await fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: fields.get('email'),
        consent: fields.has('consent')
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || (!data.ok && !data.success)) {
      throw new Error(data.error || 'Request failed');
    }
    showSuccess('Check your inbox and click the confirmation link to finish joining the PEAK waitlist.');
  } catch (err) {
    showError(
      err.message && err.message !== 'Request failed'
        ? err.message
        : 'We couldn’t save your email. Please try again.'
    );
  } finally {
    button.disabled = false;
  }
});
