const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "temp-mail.org", "10minutemail.com",
  "throwawaymail.com", "yopmail.com", "trashmail.com", "getnada.com"
]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://www.joinpeak.app",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const API_PATH = "/api/waitlist";
const SITE_URL = "https://www.joinpeak.app";
const LIST_ID = 2;
const DOI_TEMPLATE_ID = 5; // Írd át, ha az új HTML sablonod más ID-t kapott!
const TOKEN_TTL_MS = 48 * 60 * 60 * 1000; // A megerősítő link 48 óráig érvényes.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname !== API_PATH) {
      return new Response("Not found", { status: 404 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // 1. MEGERŐSÍTŐ LINKRE KATTINTÁS KEZELÉSE (GET ?confirm=...)
    if (request.method === "GET" && url.searchParams.has("confirm")) {
      return handleConfirm(url.searchParams.get("confirm"), env);
    }

    // 2. ŰRLAP BEKÜLDÉSE -> MEGERŐSÍTŐ E-MAIL KÜLDÉSE (POST)
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    return handleSignup(request, url, env);
  },
};

async function handleConfirm(token, env) {
  const email = await verifyToken(token, getTokenSecret(env));

  if (!email) {
    return textResponse(
      `This confirmation link is invalid or has expired. Please sign up again at ${SITE_URL}`,
      400
    );
  }

  // Valódi felvétel a 2-es listába -> ez indítja a Brevo Automation üdvözlő levelet
  const contactRes = await fetch("https://api.brevo.com/v3/contacts", {
    method: "POST",
    headers: brevoHeaders(env),
    body: JSON.stringify({
      email,
      listIds: [LIST_ID],
      updateEnabled: true,
    }),
  });

  if (!contactRes.ok) {
    console.error("Brevo contact error:", contactRes.status, await contactRes.text());
    return textResponse("We couldn't finish your subscription. Please try the link again in a few minutes.", 502);
  }

  return Response.redirect(`${SITE_URL}/success.html`, 302);
}

async function handleSignup(request, url, env) {
  // JavaScript nélküli (sima HTML űrlap) beküldésre szöveges választ adunk.
  const isFormPost = !(request.headers.get("content-type") || "").includes("application/json");
  const reply = (message, status) =>
    isFormPost ? textResponse(message, status) : jsonResponse(status < 400 ? { success: true } : { error: message }, status);

  try {
    if (env.WAITLIST_LIMITER) {
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const { success } = await env.WAITLIST_LIMITER.limit({ key: ip });
      if (!success) {
        return reply("Too many attempts. Please wait a minute and try again.", 429);
      }
    }

    const body = isFormPost ? Object.fromEntries(await request.formData()) : await request.json();
    if (!body || typeof body !== "object") {
      return reply("Invalid request.", 400);
    }

    // Rejtett "csapda" mező: ember nem tölti ki, a botok igen. Úgy teszünk, mintha sikerült volna.
    if (typeof body.company === "string" && body.company.trim() !== "") {
      return reply("Check your inbox and click the confirmation link to finish joining the PEAK waitlist.", 200);
    }

    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
      return reply("Invalid email address format.", 400);
    }

    const consent = body.consent === true || body.consent === "on";
    if (!consent) {
      return reply("Please tick the consent box to join the waitlist.", 400);
    }

    const domain = email.split("@")[1];
    if (DISPOSABLE_DOMAINS.has(domain)) {
      return reply("Please use a real, permanent email address.", 400);
    }

    // Cloudflare Turnstile robotszűrés ellenőrzése a szerveren
    const turnstileToken = body.turnstileToken ?? body["cf-turnstile-response"];
    const human = await verifyTurnstile(turnstileToken, request.headers.get("cf-connecting-ip"), env);
    if (!human) {
      return reply("The security check failed. Please refresh the page and try again.", 403);
    }

    // Aláírt, lejárati idővel ellátott megerősítő link generálása
    const token = await createToken(email, getTokenSecret(env));
    const confirmUrl = `${url.origin}${API_PATH}?confirm=${encodeURIComponent(token)}`;

    // Sima tranzakciós e-mail küldése (nem használja a hibás DOI végpontot!)
    const mailRes = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: brevoHeaders(env),
      body: JSON.stringify({
        to: [{ email }],
        templateId: DOI_TEMPLATE_ID,
        params: {
          CONFIRM_URL: confirmUrl,
        },
      }),
    });

    if (!mailRes.ok) {
      console.error("Brevo email error:", mailRes.status, await mailRes.text());
      return reply("Failed to send the confirmation email. Please try again.", 502);
    }

    return reply("Check your inbox and click the confirmation link to finish joining the PEAK waitlist.", 200);
  } catch (err) {
    console.error("Signup error:", err);
    return reply("A server error occurred. Please try again.", 500);
  }
}

// Turnstile titkos kulcs beállítása: npx wrangler secret put TURNSTILE_SECRET
async function verifyTurnstile(token, ip, env) {
  if (!env.TURNSTILE_SECRET) {
    console.error("TURNSTILE_SECRET is not set; rejecting signup.");
    return false;
  }
  if (typeof token !== "string" || token === "" || token.length > 2048) return false;

  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token, ...(ip ? { remoteip: ip } : {}) }),
  });
  if (!res.ok) {
    console.error("Turnstile siteverify error:", res.status);
    return false;
  }
  const outcome = await res.json();
  if (!outcome.success) console.warn("Turnstile rejected:", outcome["error-codes"]);
  return outcome.success === true;
}

function brevoHeaders(env) {
  return {
    "accept": "application/json",
    "content-type": "application/json",
    "api-key": env.BREVO_API_KEY,
  };
}

// Külön titok a linkek aláírásához. Állítsd be: npx wrangler secret put TOKEN_SECRET
function getTokenSecret(env) {
  if (env.TOKEN_SECRET) return env.TOKEN_SECRET;
  console.warn("TOKEN_SECRET is not set; falling back to BREVO_API_KEY.");
  return env.BREVO_API_KEY;
}

function jsonResponse(data, status) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function textResponse(message, status) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

// --- Aláírt token: base64url(JSON {e, x}) + "." + base64url(HMAC-SHA256) ---

const encoder = new TextEncoder();

function toBase64Url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text) {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function hmacKey(secret, usage) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

async function createToken(email, secret) {
  const payload = toBase64Url(encoder.encode(JSON.stringify({ e: email, x: Date.now() + TOKEN_TTL_MS })));
  const key = await hmacKey(secret, "sign");
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifyToken(token, secret) {
  try {
    const [payload, sig, extra] = (token || "").split(".");
    if (!payload || !sig || extra !== undefined) return null;

    const sigBytes = fromBase64Url(sig);
    if (toBase64Url(sigBytes) !== sig) return null; // csak a pontos (kanonikus) kódolást fogadjuk el

    const key = await hmacKey(secret, "verify");
    // A crypto.subtle.verify konstans idejű összehasonlítást végez.
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payload));
    if (!valid) return null;

    const { e, x } = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    if (typeof e !== "string" || typeof x !== "number" || Date.now() > x) return null;
    return e;
  } catch {
    return null;
  }
}
