import { simpleParser, type AddressObject } from "mailparser";

export interface ParsedAddress { address: string; name: string }
export interface ParsedAttachment { filename: string; size: number; contentType: string; content: Uint8Array; cid?: string; inline: boolean }

export interface ParsedMail {
  from: ParsedAddress | null;
  /** The Reply-To address, when the sender asked for replies to go somewhere else. */
  replyTo: ParsedAddress | null;
  to: ParsedAddress[];
  cc: ParsedAddress[];
  subject: string;
  text: string;
  html: string | null;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  date: Date;
  attachments: ParsedAttachment[];
}

function addresses(value: AddressObject | AddressObject[] | undefined): ParsedAddress[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.flatMap((a) => a.value).filter((v) => v.address).map((v) => ({ address: v.address!.toLowerCase(), name: v.name ?? "" }));
}

/** Parses a raw RFC 5322 message as SES stored it. */
export async function parseInboundMessage(raw: Uint8Array): Promise<ParsedMail> {
  // Inline images stay `cid:` references: the parser would otherwise paste each one into the HTML as a
  // `data:` URI, which is too large to store, and the image is already kept as an attachment.
  const mail = await simpleParser(Buffer.from(raw), { skipImageLinks: true });
  const refs = Array.isArray(mail.references) ? mail.references : mail.references ? [mail.references] : [];
  return {
    from: addresses(mail.from)[0] ?? null,
    replyTo: addresses(mail.replyTo)[0] ?? null,
    to: addresses(mail.to),
    cc: addresses(mail.cc),
    subject: mail.subject ?? "",
    text: mail.text ?? "",
    html: typeof mail.html === "string" ? mail.html : null,
    messageId: mail.messageId ?? null,
    inReplyTo: mail.inReplyTo ?? null,
    references: refs,
    date: mail.date ?? new Date(),
    attachments: mail.attachments.map((a) => ({ filename: a.filename ?? "attachment", size: a.size, contentType: a.contentType, content: a.content, cid: a.cid, inline: a.contentDisposition === "inline" || (!!a.cid && !!a.related) })),
  };
}

/** What SES publishes to the topic when a receipt rule's S3 action stores a message. */
export interface ReceivedNotification {
  notificationType: "Received";
  mail: { messageId: string; source: string; destination: string[]; timestamp: string; commonHeaders?: { subject?: string } };
  receipt: { recipients: string[]; action: { type: string; bucketName?: string; objectKey?: string; topicArn?: string }; spamVerdict?: { status: string }; virusVerdict?: { status: string } };
}

export function isReceivedNotification(value: unknown): value is ReceivedNotification {
  return typeof value === "object" && value !== null && (value as { notificationType?: string }).notificationType === "Received";
}
