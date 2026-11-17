export declare const DEFAULT_BASE_URL: string;
export declare const VERSION: string;

/** An error returned by Technas, or caught before any call (`status` is then 0). Test `code`. */
export declare class TechnasError extends Error {
  readonly code: string;
  readonly status: number;
  readonly errors: Array<{ field: string; message: string }>;
  /** Does sending THE SAME call again make sense? */
  readonly retryable: boolean;
  constructor(code: string, message: string, status?: number, errors?: Array<{ field: string; message: string }>);
}

export type SignInMethod = "email" | "whatsapp" | "google" | "apple" | "facebook" | (string & {});

export interface User {
  id: string;
  name: string | null;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  phoneVerified: boolean;
  enabled: boolean;
  createdAt: string | null;
  methods: SignInMethod[];
  /** Only on `users.get`. */
  roles?: string[];
  openSessions?: number;
  lastActivityAt?: string | null;
  lastSignInAt?: string | null;
}

export interface ResolvedUser {
  id: string;
  created: boolean;
  phone: string | null;
  phoneVerified: boolean;
  email: string | null;
  emailVerified: boolean;
}

export interface UserPage {
  total: number;
  page: number;
  pageSize: number;
  users: User[];
}

export type TokenCheck =
  | { valid: false; reason: "expired" | "malformed" | "rejected" | "accounts_not_enabled" | (string & {}) }
  | { valid: true; userId: string; clientId: string | null; email: string | null; emailVerified: boolean;
      phone: string | null; phoneVerified: boolean; roles: string[]; expiresAt: number | null };

export interface SignInConfig {
  issuer: string;
  clientId: string;
  discoveryUrl: string;
  authorizationEndpoint: string | null;
  tokenEndpoint: string | null;
  jwksUri: string | null;
  endSessionEndpoint: string | null;
  pkce: string | null;
  methods: SignInMethod[];
  redirectUris: string[];
}

export interface TechnasAccountsOptions {
  /** Defaults to the TECHNAS_SECRET (then TECHNAS_PAY_SECRET) environment variable. */
  secret?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

export interface TechnasAccounts {
  readonly testMode: boolean;
  config(): Promise<SignInConfig>;
  users: {
    resolve(input: { phone: string; proof: "verified" } | { email: string; proof?: "verified" | "none" }): Promise<ResolvedUser>;
    get(userId: string): Promise<User>;
    list(input?: { search?: string; page?: number; pageSize?: number }): Promise<UserPage>;
    setRoles(userId: string, roles: string[]): Promise<string[]>;
    disable(userId: string): Promise<void>;
    enable(userId: string): Promise<void>;
    revokeSessions(userId: string): Promise<number>;
  };
  roles: {
    list(): Promise<string[]>;
    declare(roles: string[]): Promise<string[]>;
  };
  tokens: {
    verify(token: string): Promise<TokenCheck>;
  };
}

export declare function createTechnasAccounts(options?: TechnasAccountsOptions): TechnasAccounts;
