import { isAppOwner } from './permissions';

/** What the `role` custom claim on a Firebase Auth token should be. */
export type RoleClaim = 'admin' | 'manager' | null;

/**
 * The live Board and meeting editors replicate over Realtime Database, whose
 * rules cannot read Firestore. The role that gates them therefore travels as a
 * `role` custom claim on the token. Kept here so the API route that mints the
 * claim on demand and the Firestore trigger that keeps it in step with the
 * user doc cannot drift (#2054).
 *
 * A verified owner address is a Full-timer even if the doc lags, mirroring
 * `firestore.rules`' `isSuperAdmin()`. A cut Student/Community role is no
 * role, which removes the claim.
 */
export function roleClaimFor(input: {
  role?: unknown;
  approved?: unknown;
  email?: string | null;
  emailVerified?: boolean;
}): RoleClaim {
  if (input.emailVerified === true && isAppOwner(input.email)) return 'admin';
  // An unapproved account — including a revoked Full-timer — holds no claim.
  if (input.approved !== true) return null;
  if (input.role === 'admin') return 'admin';
  if (input.role === 'manager') return 'manager';
  return null;
}

/**
 * The claim set to store, or `null` when it already carries that role. Merged
 * over the existing claims because `setCustomUserClaims` replaces the whole
 * object — the manually-set `admin` claim must survive (#2054).
 */
export function mergeRoleClaim(
  existing: Record<string, unknown> | undefined,
  role: RoleClaim,
): Record<string, unknown> | null {
  const claims: Record<string, unknown> = { ...(existing || {}) };
  const current = typeof claims.role === 'string' ? claims.role : null;
  if (current === role) return null;
  if (role) claims.role = role;
  else delete claims.role;
  return claims;
}
