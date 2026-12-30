# Public API

Bearer API keys (`os_test_` in development, `os_live_` in production), hashed in the database, with
`full`, `send` or `read` access. Served under `/api/v1` and, as a shorter alias,
under `/v1`.

- `POST /v1/emails` (alias `/v1/emails/send`) takes `from`, `to`, `cc`, `bcc`,
  `reply_to`, `subject`, `html`, `text`, `headers`, `attachments[{filename, content, content_type}]`,
  `tags`, `tag`, `scheduled_at`, plus `template` (id or name) with `variables` (string values), and an
  optional `Idempotency-Key` header. Send JSON with `Content-Type: application/json`.
  `GET /v1/emails`, `GET /v1/emails/:id`, `POST /v1/emails/:id/cancel`.
- `GET /v1/templates?domain=`, `GET /v1/templates/:id`, `PUT /v1/templates` (upsert by name).
- `POST /v1/contacts` upserts a contact on a domain (`domain`, `email`, `name`, `properties`, `topics`);
  `GET /v1/contacts?domain=`, `GET /v1/contacts/:id`, `POST /v1/contacts/:id/unsubscribe`, `DELETE`.
- `GET /v1/automations`, `PUT /v1/automations` (upsert with steps), `POST /v1/automations/:id/enroll`
  with `contact_id` or `email` (the contact is created when needed), `POST /v1/automations/:id/stop`.
- An automation can be for a segment: `GET /v1/automations/:id/audience` shows who it would email,
  `POST /v1/automations/:id/enroll-audience` enrolls them all at the automation's speed, and with
  `exit_on_leave` a contact who stops matching the segment is taken out. `/v1/sequences/*` still
  works as an alias.
- `GET /v1/domains`, `GET /v1/topics`, `GET /v1/inboxes`, `GET /v1/threads`, `GET /v1/threads/:id`,
  `POST /v1/threads/:id/reply`, `PUT`/`DELETE /v1/threads/:id/draft` (a reply kept for a person to
  review and send), `PATCH /v1/threads/:id`.
- `GET`/`POST /v1/suppressions`, `DELETE /v1/suppressions/:email`; `GET`/`POST /v1/webhooks`,
  `DELETE /v1/webhooks/:id` (these need a `full` key that covers every domain).

The full reference, with examples, is at https://openses.email/docs.

The SDK (`openses-sdk`), the CLI (`openses-cli`) and the MCP server all use these endpoints.
