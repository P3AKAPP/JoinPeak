const form = document.querySelector('form');
const button = form.querySelector('button');
const turnstileSlot = document.getElementById('turnstile');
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

function showInfo(message) {
  status.className = '';
  status.textContent = message;
}

// --- A böngésző beépített űrlap-hibaüzenetei angolul (különben a böngésző nyelvén jelennek meg) ---
const validationMessages = {
  email: input => input.validity.valueMissing
    ? 'Please enter your email address.'
    : 'Please enter a valid email address, like you@example.com.',
  consent: () => 'Please tick this box to join the waitlist.'
};

for (const input of form.querySelectorAll('input[required]')) {
  const message = validationMessages[input.name];
  if (!message) continue;
  input.addEventListener('invalid', () => input.setCustomValidity(message(input)));
  // Javítás után töröljük az egyéni üzenetet, hogy a böngésző újra ellenőrizhesse a mezőt.
  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('change', () => input.setCustomValidity(''));
}

// --- Cloudflare Turnstile: csak a gombnyomás után fut, angol nyelven ---
// Láthatatlan marad, és csak akkor jelenik meg a gomb alatt, ha kattintás kell hozzá.
let widgetId = null;
let pendingCheck = null;

function finishCheck(error, token) {
  if (!pendingCheck) return;
  const { resolve, reject } = pendingCheck;
  pendingCheck = null;
  if (error) reject(new Error(error));
  else resolve(token);
}

window.onTurnstileLoad = () => {
  widgetId = window.turnstile.render(turnstileSlot, {
    sitekey: turnstileSlot.dataset.sitekey,
    language: 'en',
    theme: 'light',
    execution: 'execute',
    appearance: 'interaction-only',
    callback: token => finishCheck(null, token),
    'error-callback': () => finishCheck('The security check failed. Please refresh the page and try again.'),
    'timeout-callback': () => finishCheck('The security check timed out. Please try again.'),
    'unsupported-callback': () => finishCheck('Your browser does not support the security check. Please try another browser.')
  });
};

const turnstileScript = document.createElement('script');
turnstileScript.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad';
turnstileScript.async = true;
document.head.append(turnstileScript);

function runSecurityCheck() {
  if (!window.turnstile || widgetId === null) {
    return Promise.reject(new Error('The security check is still loading. Please try again in a moment.'));
  }
  return new Promise((resolve, reject) => {
    pendingCheck = { resolve, reject };
    window.turnstile.execute(widgetId);
  });
}

// Űrlap beküldése -> robotszűrés -> megerősítő e-mail kiküldése
// (A megerősítő linkre kattintás után a worker a success.html oldalra irányít.)
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (location.protocol === 'file:') {
    showError('Offline preview. Open the hosted page to join the waitlist.');
    return;
  }
  button.disabled = true;
  const fields = new FormData(form);
  try {
    showInfo('Running a quick security check…');
    const turnstileToken = await runSecurityCheck();
    showInfo('');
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
    // A Turnstile token csak egyszer használható, ezért minden próbálkozás után alaphelyzetbe állítjuk.
    if (window.turnstile && widgetId !== null) window.turnstile.reset(widgetId);
  }
});
