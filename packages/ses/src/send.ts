import { SendEmailCommand, type SESv2Client, type MessageTag } from "@aws-sdk/client-sesv2";
import MailComposer from "nodemailer/lib/mail-composer";

export interface SendAttachment { filename: string; content: Buffer; contentType?: string }

export interface SendInput {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string[];
  subject: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  attachments?: SendAttachment[];
  tags?: Record<string, string>;
  configurationSet: string;
}

/** SES tag names and values allow letters, digits, underscore and dash, up to 256 chars. */
function sesTags(tags: Record<string, string> | undefined): MessageTag[] | undefined {
  if (!tags) return undefined;
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 256);
  const list = Object.entries(tags).map(([k, v]) => ({ Name: clean(k), Value: clean(v) }));
  return list.length ? list : undefined;
}

/**
 * Sends one email through SES v2 and returns the SES message id. Plain emails use the
 * structured `Simple` content; anything with attachments is built as raw MIME.
 */
export async function sendEmail(ses: SESv2Client, input: SendInput): Promise<string> {
  const base = {
    ConfigurationSetName: input.configurationSet,
    EmailTags: sesTags(input.tags),
  };
  const command = input.attachments?.length
    ? new SendEmailCommand({ ...base, Content: { Raw: { Data: await buildRawMessage(input) } } })
    : new SendEmailCommand({
        ...base,
        FromEmailAddress: input.from,
        Destination: { ToAddresses: input.to, CcAddresses: input.cc, BccAddresses: input.bcc },
        ReplyToAddresses: input.replyTo,
        Content: {
          Simple: {
            Subject: { Data: input.subject, Charset: "UTF-8" },
            Body: {
              Html: input.html ? { Data: input.html, Charset: "UTF-8" } : undefined,
              Text: input.text ? { Data: input.text, Charset: "UTF-8" } : undefined,
            },
            Headers: input.headers ? Object.entries(input.headers).map(([Name, Value]) => ({ Name, Value })) : undefined,
          },
        },
      });
  const out = await ses.send(command);
  if (!out.MessageId) throw new Error("SES did not return a message id");
  return out.MessageId;
}

async function buildRawMessage(input: SendInput): Promise<Uint8Array> {
  const mail = new MailComposer({
    from: input.from,
    to: input.to,
    cc: input.cc,
    bcc: input.bcc,
    replyTo: input.replyTo,
    subject: input.subject,
    html: input.html,
    text: input.text,
    headers: input.headers,
    attachments: input.attachments?.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
  });
  return new Uint8Array(await mail.compile().build());
}
