/**
 * Public invite / deep-link domain constants (Phase 3).
 * Replace with the production host when DNS is ready — no telecom.
 */
export const APP_INVITE_HOST = 'app.medusaox.com';

/** HTTPS invite base — token always appended as ?token=<64 hex>. */
export const INVITE_HTTPS_BASE = `https://${APP_INVITE_HOST}/invite`;

/** Identity share base (public keys only). */
export const IDENTITY_HTTPS_BASE = `https://${APP_INVITE_HOST}/id`;

/** App scheme from app.json — used for local deep links. */
export const APP_SCHEME = 'medusa-ox';
