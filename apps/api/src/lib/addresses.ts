/** Splits "a@x.com, B <b@x.com>" into trimmed entries; undefined and empty strings give []. */
export function splitAddresses(value: string | string[] | undefined): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((v) => v.trim()).filter(Boolean);
  return value.split(/[,;]+/).map((v) => v.trim()).filter(Boolean);
}

/** The host that receives mail for a domain: the domain itself, or its receiving subdomain. */
export function receivingHost(domain: { name: string; inboundSubdomain: string | null }): string {
  return domain.inboundSubdomain ? `${domain.inboundSubdomain}.${domain.name}` : domain.name;
}
