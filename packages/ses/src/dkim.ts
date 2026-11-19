import { generateKeyPairSync } from "node:crypto";

/** The DKIM selector OpenSES publishes. One record per domain, reused in every region. */
export const DKIM_SELECTOR = "openses";

export interface DkimKeyPair {
  selector: string;
  /** PKCS#8 PEM. Store sealed, never return it. */
  privateKeyPem: string;
  /** SPKI PEM. */
  publicKeyPem: string;
}

/**
 * Generates a 2048-bit RSA key pair for BYODKIM.
 *
 * We bring our own key instead of Easy DKIM so a domain needs one TXT record that stays
 * the same when the domain is added to a second region, and so the record can be created
 * on the customer's behalf (Cloudflare one-click) with a value we already know.
 */
export function generateDkimKeyPair(selector = DKIM_SELECTOR): DkimKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { selector, privateKeyPem: privateKey, publicKeyPem: publicKey };
}

/** Strips the PEM armour: what SES wants for the private key and what DNS wants for the public key. */
export function pemToBase64(pem: string): string {
  return pem.replace(/-----(BEGIN|END)[^-]+-----/g, "").replace(/\s+/g, "");
}

/** The TXT record a domain owner publishes. Name is relative to the domain. */
export function dkimTxtRecord(selector: string, publicKeyPem: string): { name: string; value: string } {
  return { name: `${selector}._domainkey`, value: `v=DKIM1; k=rsa; p=${pemToBase64(publicKeyPem)}` };
}
