// Technas Accounts: your app's users, from any JavaScript server (Node 18+, Bun, Deno, edge).
// Same secret as Technas Pay. Zero dependency: it uses the platform's fetch.
//
//   import { createTechnasAccounts } from "@technas/accounts";
//   const accounts = createTechnasAccounts();              // reads TECHNAS_SECRET
//   const user = await accounts.users.resolve({ phone: "+22890123456", proof: "verified" });
//
// A tps_test_ secret reads the sandbox users, a tps_live_ secret the production ones.

export const DEFAULT_BASE_URL = "https://pay-api.technas.fr";
export const VERSION = "0.1.0";
const SECRET_ENVS = ["TECHNAS_SECRET", "TECHNAS_PAY_SECRET"];
const SECRET_RE = /^tps_(live|test)_([^.\s]+)\.([^.\s]+)$/;
const SEGMENT_RE = /^[A-Za-z0-9_-]{1,128}$/;
const RETRYABLE = new Set(["rate_limited", "unavailable"]);

/** An error returned by Technas, or caught before any call (`status` is then 0). Test `code`, not the message. */
export class TechnasError extends Error {
  constructor(code, message, status = 0, errors = []) {
    super(message);
    this.name = "TechnasError";
    this.code = code;
    this.status = status;
    this.errors = errors;
  }

  /** Does sending THE SAME call again make sense? */
  get retryable() {
    return RETRYABLE.has(this.code) || this.status >= 500;
  }
}

function env(name) {
  return typeof process !== "undefined" && process.env ? process.env[name] : undefined;
}

function parseSecret(secret) {
  const raw = secret ?? SECRET_ENVS.map(env).find(Boolean);
  const match = SECRET_RE.exec(raw ?? "");
  // Never quote the value received: it would end up in logs.
  if (!match) throw new TechnasError("invalid_secret", `Technas secret missing or malformed. Check the ${SECRET_ENVS[0]} variable.`);
  return { mode: match[1], apiKey: match[2] };
}

function segment(id) {
  if (typeof id !== "string" || !SEGMENT_RE.test(id)) throw new TechnasError("invalid_request", "Invalid identifier");
  return id;
}

function roleList(roles) {
  if (!Array.isArray(roles) || !roles.every((r) => typeof r === "string")) throw new TechnasError("invalid_request", "roles is an array of names");
  return roles;
}

function user(raw) {
  const out = {
    id: raw.id, name: raw.name ?? null, email: raw.email ?? null, emailVerified: Boolean(raw.email_verified),
    phone: raw.phone ?? null, phoneVerified: Boolean(raw.phone_verified), enabled: raw.enabled !== false,
    createdAt: raw.created_at ?? null, methods: raw.methods ?? [],
  };
  if ("roles" in raw) {
    Object.assign(out, { roles: raw.roles ?? [], openSessions: raw.open_sessions ?? 0,
      lastActivityAt: raw.last_activity_at ?? null, lastSignInAt: raw.last_sign_in_at ?? null });
  }
  return out;
}

/**
 * @param {{ secret?: string, baseUrl?: string, fetch?: typeof fetch }} [options]
 */
export function createTechnasAccounts(options = {}) {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  let parsed;
  // The secret is read at the first call: importing without environment variables breaks nothing.
  const secret = () => (parsed ??= parseSecret(options.secret));

  async function call(method, path, { body, query } = {}) {
    const { apiKey } = secret();
    const doFetch = options.fetch ?? fetch;
    const url = new URL(baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    let response;
    try {
      response = await doFetch(url, {
        method,
        headers: { Authorization: `Bearer ${apiKey}`, "User-Agent": `technas-accounts-node/${VERSION}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new TechnasError("unavailable", "Technas could not be reached");
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new TechnasError(data?.code ?? (response.status >= 500 ? "unavailable" : "request_refused"),
        data?.message ?? `HTTP ${response.status}`, response.status, data?.errors ?? []);
    }
    return data;
  }

  return {
    /** True with a tps_test_ secret: sandbox users only. */
    get testMode() {
      return secret().mode === "test";
    },

    /** What your app plugs in to sign users in (OpenID Connect, PKCE). */
    async config() {
      const d = await call("GET", "/v1/accounts/config");
      return { issuer: d.issuer, clientId: d.client_id, discoveryUrl: d.discovery_url,
        authorizationEndpoint: d.authorization_endpoint ?? null, tokenEndpoint: d.token_endpoint ?? null,
        jwksUri: d.jwks_uri ?? null, endSessionEndpoint: d.end_session_endpoint ?? null, pkce: d.pkce ?? null,
        methods: d.methods ?? [], redirectUris: d.redirect_uris ?? [] };
    },

    users: {
      /**
       * The account for this phone number or e-mail in your app: found, or created.
       * A phone number is only stored once verified: pass proof "verified" when YOU verified it.
       */
      async resolve({ phone, email, proof = "none" } = {}) {
        if ((phone == null) === (email == null)) throw new TechnasError("invalid_request", "Give either phone or email, not both");
        if (proof !== "verified" && proof !== "none") throw new TechnasError("invalid_request", 'proof is "verified" or "none"');
        const d = await call("POST", "/v1/accounts/users/resolve", { body: phone != null ? { proof, phone } : { proof, email } });
        return { id: d.id, created: Boolean(d.created), phone: d.phone ?? null, phoneVerified: Boolean(d.phone_verified),
          email: d.email ?? null, emailVerified: Boolean(d.email_verified) };
      },
      async get(userId) {
        return user(await call("GET", `/v1/accounts/users/${segment(userId)}`));
      },
      async list({ search, page = 0, pageSize = 25 } = {}) {
        if (!Number.isInteger(page) || page < 0) throw new TechnasError("invalid_request", "page starts at 0");
        if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new TechnasError("invalid_request", "pageSize is between 1 and 50");
        const query = { page: String(page), page_size: String(pageSize) };
        if (search) query.search = search;
        const d = await call("GET", "/v1/accounts/users", { query });
        return { total: d.total ?? 0, page: d.page ?? 0, pageSize: d.page_size ?? pageSize, users: (d.users ?? []).map(user) };
      },
      /** This user's app roles, exactly: adds the missing ones, removes the others. Applies at the next token. */
      async setRoles(userId, roles) {
        return (await call("PUT", `/v1/accounts/users/${segment(userId)}/roles`, { body: { roles: roleList(roles) } })).roles ?? [];
      },
      /** The user can no longer sign in and is signed out everywhere. Nothing is deleted. */
      async disable(userId) {
        await call("PUT", `/v1/accounts/users/${segment(userId)}/status`, { body: { enabled: false } });
      },
      async enable(userId) {
        await call("PUT", `/v1/accounts/users/${segment(userId)}/status`, { body: { enabled: true } });
      },
      /** Signs the user out everywhere. Resolves to how many sessions were closed. */
      async revokeSessions(userId) {
        return (await call("POST", `/v1/accounts/users/${segment(userId)}/sessions/revoke`)).revoked ?? 0;
      },
    },

    roles: {
      async list() {
        return (await call("GET", "/v1/accounts/roles")).roles ?? [];
      },
      /** Adds roles. Never removes one: that would take it away from every user who carries it. */
      async declare(roles) {
        return (await call("PUT", "/v1/accounts/roles", { body: { roles: roleList(roles) } })).roles ?? [];
      },
    },

    tokens: {
      /** Is this access token one of YOUR users', and still valid? Never throws for a bad token. */
      async verify(token) {
        // A token that cannot be one never leaves your server.
        if (typeof token !== "string" || token.length < 20) return { valid: false, reason: "malformed" };
        const d = await call("POST", "/v1/accounts/tokens/verify", { body: { token } });
        if (!d.valid) return { valid: false, reason: d.reason ?? "rejected" };
        return { valid: true, userId: d.user_id, clientId: d.client_id ?? null, email: d.email ?? null,
          emailVerified: Boolean(d.email_verified), phone: d.phone ?? null, phoneVerified: Boolean(d.phone_verified),
          roles: d.roles ?? [], expiresAt: d.expires_at ?? null };
      },
    },
  };
}
