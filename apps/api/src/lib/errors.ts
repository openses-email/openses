import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";

/** An error with a stable machine-readable code, returned as `{ error: { code, message } }`. */
export class ApiError extends Error {
  constructor(
    public status: ContentfulStatusCode,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
  static notFound(what = "resource") {
    return new ApiError(404, "not_found", `${what} not found`);
  }
  static unauthorized(message = "authentication required") {
    return new ApiError(401, "unauthorized", message);
  }
  static forbidden(message = "not allowed") {
    return new ApiError(403, "forbidden", message);
  }
  static badRequest(code: string, message: string, details?: unknown) {
    return new ApiError(400, code, message, details);
  }
}

export function errorHandler(err: Error, c: Context) {
  if (err instanceof ApiError) return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
  if (err instanceof HTTPException) return c.json({ error: { code: "http_error", message: err.message } }, err.status);
  if (err instanceof ZodError) return c.json({ error: { code: "validation_error", message: "invalid request", details: err.issues } }, 400);
  const aws = err as Error & { $metadata?: { httpStatusCode?: number }; name?: string };
  if (aws.$metadata) {
    console.error("aws error", aws.name, aws.message);
    return c.json({ error: { code: "aws_error", message: `${aws.name}: ${aws.message}` } }, 502);
  }
  console.error(err);
  return c.json({ error: { code: "internal_error", message: "something went wrong" } }, 500);
}
