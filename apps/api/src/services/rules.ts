import { contacts, enrollments, sql } from "@openses/db";
import type { SQL } from "drizzle-orm";
import type { SegmentRule } from "@openses/db";
import { ApiError } from "@/lib/errors";

/**
 * Turns segment rules into one SQL predicate over `contacts`. Every rule must match. The same
 * fields and operators exist in the dashboard's rule builder.
 */
export function rulesToSql(rules: SegmentRule[]): SQL {
  const parts = rules.map(ruleToSql);
  return parts.length ? sql.join(parts, sql` and `) : sql`true`;
}

const COLUMNS: Record<string, SQL> = {
  email: sql`lower(${contacts.email})`,
  name: sql`lower(${contacts.name})`,
  company: sql`lower(${contacts.company})`,
  source: sql`${contacts.source}::text`,
  created_at: sql`to_char(${contacts.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`,
};

function fieldSql(rule: SegmentRule): SQL {
  const column = COLUMNS[rule.field];
  if (column) return column;
  // plan, country and any custom property live in the properties object.
  const key = rule.field === "property" ? rule.property ?? "" : rule.field;
  return sql`lower(${contacts.properties}->>${key})`;
}

function ruleToSql(rule: SegmentRule): SQL {
  const value = (rule.value ?? "").toLowerCase();
  const list = value.split(",").map((x) => x.trim()).filter(Boolean);

  if (rule.field === "topic") {
    const has = sql`${contacts.topics} ? ${rule.value ?? ""}`;
    return rule.op === "subscribed" ? has : sql`not (${has})`;
  }
  if (rule.field === "sequence") {
    const enrolled = sql`exists (select 1 from ${enrollments} where ${enrollments.contactId} = ${contacts.id} and ${enrollments.sequenceId} = ${rule.value ?? ""})`;
    return rule.op === "subscribed" ? enrolled : sql`not (${enrolled})`;
  }

  const f = fieldSql(rule);
  switch (rule.op) {
    case "is": return sql`${f} = ${value}`;
    case "is_not": return sql`coalesce(${f}, '') <> ${value}`;
    case "contains": return sql`${f} like ${`%${value}%`}`;
    case "starts_with": return sql`${f} like ${`${value}%`}`;
    case "exists": return sql`coalesce(${f}, '') <> ''`;
    case "not_exists": return sql`coalesce(${f}, '') = ''`;
    case "in": return list.length ? sql`${f} in ${list}` : sql`false`;
    case "not_in": return list.length ? sql`coalesce(${f}, '') not in ${list}` : sql`true`;
    case "before": return sql`${f} < ${value}`;
    case "after": return sql`${f} > ${value}`;
    default: throw ApiError.badRequest("invalid_rule", `operator ${rule.op} does not apply to ${rule.field}`);
  }
}
