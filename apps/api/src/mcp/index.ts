import { accountTools } from "./account";
import { contactTools } from "./contacts";
import { emailTools } from "./emails";
import { inboxTools } from "./inbox";
import { marketingTools } from "./marketing";
import type { Tool } from "./tool";

export { annotationsOf } from "./tool";
export type { Ctx, Tool } from "./tool";

/** Every MCP tool, in the order clients list them. */
export const TOOLS: Tool[] = [...emailTools, ...inboxTools, ...contactTools, ...marketingTools, ...accountTools];
