/** What the OAuth server needs from storage, and how a deployment configures it. */
import type { Context } from 'hono';

/** The one scope there is. What a connection may touch is chosen by the person on the consent page. */
export const SCOPE = 'memory';

/** An application that registered itself. Metadata-document clients are fetched, never stored. */
export interface OAuthApp {
  clientId: string;
  /** Chosen by the app itself, so never proof of who it is. */
  name: string;
  redirectUris: string[];
  /** SHA-256 of the client secret. Absent for a public client, which is nearly every one. */
  secretHash?: string;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

export interface OAuthStore {
  /** Verify an owner key; constant time inside. */
  userByOwnerKey(key: string): Promise<{ userId: string; name: string } | null>;
  /** Find or (if the deployment allows) create the user for an OIDC identity. */
  userByIdentity(id: { issuer: string; subject: string; email?: string; name?: string }): Promise<{ userId: string; name: string } | null>;
  /** Applications from dynamic client registration. */
  saveApp(app: OAuthApp): Promise<void>;
  getApp(clientId: string): Promise<OAuthApp | null>;
  /** Short-lived single-use records. `data` is plain JSON. `take` deletes and returns atomically, and returns null once expired. */
  putGrant(hash: string, data: unknown, expiresAt: Date): Promise<void>;
  takeGrant(hash: string): Promise<unknown | null>;
  /** Create the memory connection the user approved. Called when its code is exchanged, so an abandoned sign-in leaves nothing behind. */
  createConnection(c: { userId: string; name: string; platform: string; writeSpace: string; readSpaces: string[] }): Promise<{ clientId: string }>;
  /** End every token of a connection. Called when an authorization code is used twice, which means it leaked. */
  revokeConnection(connectionId: string): Promise<void>;
  /** Issue tokens for a connection. Only hashes are stored. `appId` may be a metadata document URL that `saveApp` never saw. */
  issueTokens(c: { connectionId: string; userId: string; appId: string; resource: string }): Promise<OAuthTokens>;
  /** Rotate: the old refresh token stops working; reuse of a rotated token revokes the whole connection's tokens. */
  rotate(refreshToken: string, appId: string): Promise<OAuthTokens | null>;
  revoke(token: string, appId: string): Promise<void>;
  /** Spaces this user already has, to offer on the consent page. */
  spaces(userId: string): Promise<string[]>;
}

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Only people whose email is in one of these domains may sign in. */
  allowedDomains?: string[];
  /** Accept addresses the provider does not mark as verified. Only for a provider whose administrators assign them. */
  trustEmail?: boolean;
  /** What the sign-in button calls the provider. */
  label?: string;
}

export interface OAuthOptions {
  /** Public origin, e.g. https://memory.example.com. Issuer; the MCP resource is `${origin}/mcp`. */
  origin: string;
  store: OAuthStore;
  /** Optional enterprise sign-in. When absent the user signs in with their owner key. */
  oidc?: OidcConfig;
  /**
   * The caller's address, for rate limits. Defaults to the socket's address. Behind a reverse proxy
   * that is the proxy for everyone, so read the header your proxy sets instead.
   */
  clientAddress?: (c: Context) => string;
}
