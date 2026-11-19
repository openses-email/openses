import {
  DeleteSuppressedDestinationCommand, ListSuppressedDestinationsCommand, PutSuppressedDestinationCommand,
  type SESv2Client, type SuppressionListReason,
} from "@aws-sdk/client-sesv2";

export interface SuppressedAddress { email: string; reason: "bounce" | "complaint"; at: Date }

const TO_SES: Record<"bounce" | "complaint" | "manual", SuppressionListReason> = { bounce: "BOUNCE", complaint: "COMPLAINT", manual: "BOUNCE" };

/** Adds an address to the account-level suppression list of this region. Manual entries are stored as BOUNCE, the only reasons SES knows. */
export async function suppressAddress(ses: SESv2Client, email: string, reason: "bounce" | "complaint" | "manual"): Promise<void> {
  await ses.send(new PutSuppressedDestinationCommand({ EmailAddress: email, Reason: TO_SES[reason] }));
}

export async function unsuppressAddress(ses: SESv2Client, email: string): Promise<void> {
  try {
    await ses.send(new DeleteSuppressedDestinationCommand({ EmailAddress: email }));
  } catch (err) {
    if ((err as { name?: string }).name !== "NotFoundException") throw err;
  }
}

/** Every address on the region's account-level suppression list. */
export async function listSuppressed(ses: SESv2Client): Promise<SuppressedAddress[]> {
  const out: SuppressedAddress[] = [];
  let NextToken: string | undefined;
  do {
    const page = await ses.send(new ListSuppressedDestinationsCommand({ NextToken, PageSize: 1000 }));
    for (const d of page.SuppressedDestinationSummaries ?? []) {
      if (d.EmailAddress) out.push({ email: d.EmailAddress, reason: d.Reason === "COMPLAINT" ? "complaint" : "bounce", at: d.LastUpdateTime ?? new Date() });
    }
    NextToken = page.NextToken;
  } while (NextToken);
  return out;
}
