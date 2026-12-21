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
  status.className = 'form-error';
  status.textContent = message;
}

// Űrlap beküldése -> megerősítő e-mail kiküldése
// (A megerősítő linkre kattintás után a worker a success.html oldalra irányít.)
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (location.protocol === 'file:') {
    showError('Offline preview. Open the hosted page to join the waitlist.');
    return;
  }
  const fields = new FormData(form);
  const turnstileToken = fields.get('cf-turnstile-response') || '';
  if (!turnstileToken) {
    showError('Please wait for the security check to finish, then try again.');
    return;
  }
  button.disabled = true;
  status.className = '';
  status.textContent = '';
  try {
    const response = await fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: fields.get('email'),
        consent: fields.has('consent'),
        company: fields.get('company') || '',
        turnstileToken
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) {
      throw new Error(data.error || 'Request failed');
    }
    showSuccess('Check your inbox and click the confirmation link to finish joining the PEAK waitlist.');
  } catch (err) {
    showError(
      err.message && err.message !== 'Request failed' && !(err instanceof TypeError)
        ? err.message
        : 'We couldn’t save your email. Please try again.'
    );
  } finally {
    button.disabled = false;
    // A Turnstile token csak egyszer használható, ezért minden próbálkozás után újat kérünk.
    if (window.turnstile) window.turnstile.reset();
  }
});
