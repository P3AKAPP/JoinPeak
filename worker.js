export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Csak a /api/waitlist végpontot kezeljük itt
    if (url.pathname === "/api/waitlist") {
      if (request.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405 });
      }

      try {
        const body = await request.json();
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

        // 1. Szigorúbb e-mail formátum ellenőrzés
        const emailRegex = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
        if (!email || email.length > 254 || !emailRegex.test(email)) {
          return Response.json(
            { error: "Kérlek, adj meg egy érvényes e-mail címet." },
            { status: 400 }
          );
        }

        // 2. Eldobható (temp mail) domainek tiltása
        const domain = email.split("@")[1];
        const blockedDomains = [
          "mailinator.com",
          "tempmail.com",
          "10minutemail.com",
          "guerrillamail.com",
          "yopmail.com",
          "throwawaymail.com"
        ];
        if (blockedDomains.includes(domain)) {
          return Response.json(
            { error: "Kérlek, használj valós, állandó e-mail címet." },
            { status: 400 }
          );
        }

        // 3. Brevo Double Opt-in kérés küldése (a 2-es listára!)
        const brevoResponse = await fetch("https://api.brevo.com/v3/contacts/doubleOptinConfirmation", {
          method: "POST",
          headers: {
            "accept": "application/json",
            "content-type": "application/json",
            "api-key": env.BREVO_API_KEY,
          },
          body: JSON.stringify({
            email: email,
            includeListIds: [2],
            templateId: 5, // <-- ELLENŐRIZD: ide a megerősítő sablonod ID száma kell!
            redirectionUrl: "https://www.joinpeak.app/?confirmed=1"
          }),
        });

        if (!brevoResponse.ok) {
          const errorText = await brevoResponse.text();
          return Response.json(
            { error: "A Brevo elutasította a kérést.", details: errorText },
            { status: 502 }
          );
        }

        return Response.json({ ok: true }, { status: 200 });
      } catch (err) {
        return Response.json({ error: "Váratlan hiba történt." }, { status: 500 });
      }
    }

    // Minden más kérésnél (HTML, CSS, JS, képek) a statikus fájlokat szolgáljuk ki
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  },
};
