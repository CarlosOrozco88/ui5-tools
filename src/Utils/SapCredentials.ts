import { createHash } from 'crypto';

/**
 * SAP system credentials used in this session (deployer, importer, OData metadata downloads...).
 *
 * Every request with a wrong password counts as a failed logon in SAP, and a few of them lock the user. Credentials
 * rejected with 401 are remembered (system + client + user + password hash, never the password) and never sent again
 * to that system in the session, whatever feature sends them.
 */
export interface SapSystemCredentials {
  /** system URL (protocol, host and port; a path is ignored for the key) */
  server: string;
  client?: string;
  auth?: { user?: string; pwd?: string };
}

const acceptedCredentials: Set<string> = new Set();
const rejectedCredentials: Set<string> = new Set();

/** System URL without trailing slashes */
export function getSystemUrl(oSystem: SapSystemCredentials) {
  return String(oSystem.server ?? '').replace(/\/*$/, '');
}

function getCredentialsKey(oSystem: SapSystemCredentials) {
  const sPasswordHash = createHash('sha256')
    .update(oSystem.auth?.pwd ?? '')
    .digest('hex');
  let sOrigin = getSystemUrl(oSystem);
  try {
    sOrigin = new URL(sOrigin).origin;
  } catch (oError) {
    // not a URL: use it as is
  }
  return [sOrigin, oSystem.client ?? '', oSystem.auth?.user ?? '', sPasswordHash].join('|');
}

export function isAccepted(oSystem: SapSystemCredentials) {
  return acceptedCredentials.has(getCredentialsKey(oSystem));
}

export function markAccepted(oSystem: SapSystemCredentials) {
  acceptedCredentials.add(getCredentialsKey(oSystem));
}

/** Throws if these credentials were rejected (401) by this system in this session, without sending anything */
export function assertNotRejected(oSystem: SapSystemCredentials) {
  if (rejectedCredentials.has(getCredentialsKey(oSystem))) {
    throw new Error(
      `User ${oSystem.auth?.user} was rejected (401) by ${getSystemUrl(oSystem)} in this session. ` +
        'Not trying again with the same password, to avoid locking the user: fix the user/password and try again'
    );
  }
}

/** Remembers credentials rejected with 401 and returns the error to throw */
export function markRejected(oSystem: SapSystemCredentials) {
  rejectedCredentials.add(getCredentialsKey(oSystem));
  return new Error(
    `Unauthorized (401) in ${getSystemUrl(oSystem)} for user ${oSystem.auth?.user}: check user and password. ` +
      'They will not be sent again in this session to avoid locking the user'
  );
}
