// The small service between everyone's own Tiberius and their iPhones, on Cloudflare Workers. Apple takes notifications
// for an app only from its publisher, so the publisher's key is here and nowhere else. It can't read a message: Tiberius
// seals it for one iPhone (src/lib/notifications/iphone.ts), which opens it (ios/Notifications). Nothing is logged; the
// only thing kept is how many a phone got today, under a hash of its token. How to put it online: relay/README.md

const DAY = 24 * 60 * 60_000;
const MOST = 200;                      // for one phone in a day
const LARGEST = 3400;                  // Apple takes 4096 bytes with everything around it
const answer = (status, error) => Response.json(error ? { error } : { ok: true }, { status });
const base64url = data => btoa(typeof data === "string" ? data : String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const relay = {
  async fetch(request, env) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/send") return answer(404, "Not found");
    const from = request.headers.get("cf-connecting-ip") ?? "";
    if (!(await env.PACE.limit({ key: from })).success) return answer(429, "Too many at once");
    const text = await request.text();
    if (text.length > LARGEST + 500) return answer(413, "Too large");
    let asked;
    try { asked = JSON.parse(text); } catch { return answer(400, "Not JSON"); }
    const { token, sealed, sandbox } = asked ?? {};
    if (typeof token !== "string" || !/^[0-9a-f]{64,200}$/.test(token) || typeof sealed !== "string" || sealed.length > LARGEST || !/^[A-Za-z0-9+/]+=*$/.test(sealed)) return answer(400, "Invalid input");
    // The same object for a phone each time, so that its count is exact
    return env.PHONES.get(env.PHONES.idFromName(token)).fetch("https://phone/", { method: "POST", body: JSON.stringify({ token, sealed, sandbox: sandbox === true }) });
  },
};
export default relay;

// One iPhone: sends to it, and counts
export class Phone {
  constructor(state, env) { this.state = state; this.env = env; }

  async fetch(request) {
    const { token, sealed, sandbox } = await request.json(), { storage } = this.state;
    const today = Math.floor(Date.now() / DAY), kept = await storage.get("count"), count = kept?.day === today ? kept.count : 0;
    if (count >= MOST) return answer(429, "This iPhone got its most for today");
    const signed = await (await this.env.SIGNER.get(this.env.SIGNER.idFromName("signer")).fetch("https://signer/")).text();
    let reply;
    try {
      reply = await fetch(`https://${sandbox ? "api.sandbox.push.apple.com" : "api.push.apple.com"}/3/device/${token}`, {
        method: "POST",
        headers: {
          authorization: `bearer ${signed}`,
          "apns-topic": this.env.TOPIC,
          "apns-push-type": "alert",
          "apns-priority": "10",
          "apns-expiration": String(Math.floor((Date.now() + DAY) / 1000)),
        },
        // What shows when the iPhone can't open the message
        body: JSON.stringify({ aps: { alert: { title: "Tiberius", body: "Something happened at home" }, sound: "default", "mutable-content": 1 }, sealed }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch { return answer(502, "Apple didn't answer"); }
    if (reply.ok) {
      await reply.body?.cancel();
      // Read again: another one may have been sent meanwhile
      const now = await storage.get("count"), sent = now?.day === today ? now.count : 0;
      if (!sent) await storage.setAlarm((today + 1) * DAY);
      await storage.put("count", { day: today, count: sent + 1 });
      return answer(200);
    }
    const { reason } = await reply.json().catch(() => ({}));
    // The app was removed, or this isn't a phone that has it
    if (reply.status === 410 || ["BadDeviceToken", "DeviceTokenNotForTopic", "Unregistered"].includes(reason)) return answer(410, "This iPhone no longer takes notifications");
    if (reply.status === 429) return answer(429, "Too many at once");
    return answer(502, `Apple refused it (${reason ?? reply.status})`);
  }

  alarm() { return this.state.storage.deleteAll(); }
}

// Signs for Apple. One for everybody: Apple refuses a key that signs again within 20 minutes, and what was signed more
// than an hour ago
export class Signer {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  fetch() {
    return this.state.blockConcurrencyWhile(async () => {
      const kept = await this.state.storage.get("signed"), now = Math.floor(Date.now() / 1000);
      if (kept && kept.keyId === this.env.KEY_ID && now - kept.at < 45 * 60) return new Response(kept.text);
      const pem = this.env.KEY.replace(/-----[^-]+-----|\s/g, "");
      const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem), c => c.charCodeAt(0)), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
      const body = `${base64url(JSON.stringify({ alg: "ES256", kid: this.env.KEY_ID }))}.${base64url(JSON.stringify({ iss: this.env.TEAM_ID, iat: now }))}`;
      const text = `${body}.${base64url(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(body)))}`;
      await this.state.storage.put("signed", { text, at: now, keyId: this.env.KEY_ID });
      return new Response(text);
    });
  }
}
