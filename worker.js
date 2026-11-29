const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "temp-mail.org", "10minutemail.com",
  "throwawaymail.com", "yopmail.com", "trashmail.com", "getnada.com"
]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://www.joinpeak.app",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const LIST_ID = 2;
const DOI_TEMPLATE_ID = 5; // Írd át, ha az új HTML sablonod más ID-t kapott!

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // 1. MEGERŐSÍTŐ LINKRE KATTINTÁS KEZELÉSE (GET ?confirm=...)
    if (request.method === "GET" && url.searchParams.has("confirm")) {
      const token = url.searchParams.get("confirm");
      const email = await verifyToken(token, env.BREVO_API_KEY);

      if (!email) {
        return new Response("Érvénytelen vagy lejárt megerősítő link.", { status: 400 });
      }

      // Valódi felvétel a 2-es listába -> ez indítja a Brevo Automation üdvözlő levelet
      const contactRes = await fetch("https://api.brevo.com/v3/contacts", {
        method: "POST",
        headers: {
          "accept": "application/json",
          "content-type": "application/json",
          "api-key": env.BREVO_API_KEY,
        },
        body: JSON.stringify({
          email,
          listIds: [LIST_ID],
          updateEnabled: true,
        }),
      });

      if (!contactRes.ok) {
        const err = await contactRes.text();
        return new Response("Hiba a feliratkozás véglegesítésekor: " + err, { status: 502 });
      }

      return Response.redirect("https://www.joinpeak.app/?confirmed=1", 302);
    }

    // 2. ŰRLAP BEKÜLDÉSE -> MEGERŐSÍTŐ E-MAIL KÜLDÉSE (POST)
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    try {
      const body = await request.json();
      const email = (body.email || "").trim().toLowerCase();

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return jsonResponse({ error: "Érvénytelen e-mail cím formátum." }, 400);
      }

      const domain = email.split("@")[1];
      if (DISPOSABLE_DOMAINS.has(domain)) {
        return jsonResponse({ error: "Kérlek, használj valós, állandó e-mail címet." }, 400);
      }

      // Aláírt megerősítő link generálása
      const token = await createToken(email, env.BREVO_API_KEY);
      const confirmUrl = `${url.origin}${url.pathname}?confirm=${encodeURIComponent(token)}`;

      // Sima tranzakciós e-mail küldése (nem használja a hibás DOI végpontot!)
      const mailRes = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "accept": "application/json",
          "content-type": "application/json",
          "api-key": env.BREVO_API_KEY,
        },
        body: JSON.stringify({
          to: [{ email }],
          templateId: DOI_TEMPLATE_ID,
          params: {
            CONFIRM_URL: confirmUrl,
          },
        }),
      });

      if (!mailRes.ok) {
        const errText = await mailRes.text();
        return jsonResponse({ error: "Nem sikerült elküldeni a megerősítő levelet.", details: errText }, 502);
      }

      return jsonResponse({ success: true }, 200);
    } catch (err) {
      return jsonResponse({ error: "Szerverhiba történt." }, 500);
    }
  },
};

function jsonResponse(data, status) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

async function createToken(email, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(email));
  const hex = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
  return btoa(JSON.stringify({ e: email, s: hex }));
}

async function verifyToken(token, secret) {
  try {
    const { e, s } = JSON.parse(atob(token));
    const expected = await createToken(e, secret);
    const { s: expectedSig } = JSON.parse(atob(expected));
    return s === expectedSig ? e : null;
  } catch {
    return null;
  }
}
