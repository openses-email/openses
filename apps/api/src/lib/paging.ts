import { z } from "zod";

/** Every dashboard list returns at most this many rows per request. */
export const PAGE_SIZE = 100;

/** The `page` query parameter: 1-based, defaults to the first page. */
export const pageParam = z.coerce.number().int().positive().default(1);
