const MAX_LENGTH = 300;
const GENERIC_NETWORK_MESSAGES = ["fetch failed", "Connection error."];

// The platform ended a sign-in: only a person can start it again. backup: it was Claude's backup token
export class SignInEnded extends Error {
  constructor(message: string, public backup = false) { super(message); }
}

type ErrorLike = { message?: unknown; errorMessage?: unknown; code?: unknown; errorCode?: unknown; cause?: unknown; hostname?: unknown; address?: unknown };

// What the network said, in words. The code stays out: it means nothing to who reads it
const NETWORK: [codes: RegExp, says: (at: string) => string][] = [
  [/^(ENOTFOUND|EAI_AGAIN|EAI_NODATA)$/, at => `${at || "Its address"} couldn't be found. Is there a connection to the internet or that network?`],
  [/^ECONNREFUSED$/, at => `${at || "It"} refuses the connection. It may be starting, or its address or port is another`],
  [/^(EHOSTUNREACH|ENETUNREACH|EHOSTDOWN)$/, at => `${at || "It"} can't be reached on the network. It may be off, or have another address`],
  [/^(ETIMEDOUT|ESOCKETTIMEDOUT|UND_ERR_(CONNECT|HEADERS|BODY)_TIMEOUT)$/, at => `${at || "It"} didn't answer in time`],
  [/^(ECONNRESET|EPIPE|UND_ERR_SOCKET)$/, at => `${at || "It"} closed the connection`],
];
// Its own words, not those of one of our integrations
const RAW = /^(connect |getaddrinfo |read E|write E|fetch failed|Connection error|Connect Timeout|Headers Timeout|Body Timeout|socket hang up|other side closed|Client network socket)/i;

function truncate(message: string) {
  return message.length > MAX_LENGTH ? `${message.slice(0, MAX_LENGTH)}…` : message;
}

export function describeError(err: unknown): string {
  if (!err || typeof err !== "object") return String(err ?? "Unknown error");

  // JSON.parse's own words ("Unexpected token…") say nothing to a person
  if (err instanceof SyntaxError && /JSON/.test(err.message)) return "The answer couldn't be read";

  const chain: ErrorLike[] = [];
  for (let e: unknown = err; e && typeof e === "object" && chain.length < 5; e = (e as ErrorLike).cause) chain.push(e as ErrorLike);

  const text = (e: ErrorLike) => [e.errorMessage, e.message].find(v => typeof v === "string" && v.trim()) as string | undefined;
  let message = (text(chain[0]) ?? "Unknown error").split("\n")[0].trim();

  const wire = chain.find(e => typeof e.code === "string" && NETWORK.some(([codes]) => codes.test(e.code as string))), says = wire && NETWORK.find(([codes]) => codes.test(wire.code as string))?.[1];
  if (says && RAW.test(message)) {
    const at = wire.hostname ?? wire.address ?? /(?:getaddrinfo \w+|connect \w+) ([^\s:]+)/.exec(text(wire) ?? "")?.[1];
    return says(typeof at === "string" && at !== "undefined" ? at : "");
  }

  if (GENERIC_NETWORK_MESSAGES.includes(message)) {
    const root = [...chain].reverse().map(text).find(Boolean);
    if (root && !GENERIC_NETWORK_MESSAGES.includes(root)) message = `Network error: ${root.split("\n")[0].trim()}`;
  }

  const code = chain.flatMap(e => [e.code, e.errorCode]).find(v => typeof v === "string" && v) as string | undefined;
  if (code && !message.includes(code)) message += ` (${code})`;

  return truncate(message);
}

export async function describeHttpFailure(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  let detail = "";
  try {
    const json = JSON.parse(body) as { error_description?: string; error?: string | { message?: string }; message?: string };
    detail = json.error_description ?? (typeof json.error === "string" ? json.error : json.error?.message) ?? json.message ?? "";
  } catch {
    detail = body.slice(0, 120);
  }
  return truncate(`HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
}
