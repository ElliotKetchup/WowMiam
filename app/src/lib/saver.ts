/**
 * The link with Saver: its webhooks call the `saver` Cloud Function (cloud/functions), which adds each
 * recipe saved there to the personal book, in the folder "Vu en ligne".
 */
const SAVER_FUNCTION_URL = 'https://us-central1-wowmiam-2fa59.cloudfunctions.net/saver';

export interface SaverLink {
  /** When Saver last reached us (its test message counts); absent until it does. */
  lastMessageAt?: number;
}

/** The address to give to Saver: it says whose book to fill, the secret says it's really Saver. */
export const saverAddress = (uid: string): string => `${SAVER_FUNCTION_URL}/${uid}`;

/** The secret as Saver shows it, pasted with stray spaces or not; null when it isn't one. */
export function readSecret(pasted: string): string | null {
  const secret = pasted.trim();
  return /^whsec_[A-Za-z0-9+/]{16,}={0,2}$/.test(secret) ? secret : null;
}
