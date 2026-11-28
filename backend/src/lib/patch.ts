import { AppError } from "./errors";

/**
 * Builds the SET clause for a PATCH so that only fields the client actually sent are changed.
 * Sending null (or an empty string that the schema turned into null) clears an optional field;
 * leaving a field out leaves it alone. `coalesce` can't tell those two apart.
 * Column names come from the caller's fixed list, never from the request.
 */
export function buildPatch(values: Record<string, unknown>, columns: readonly string[], firstParam = 2) {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const col of columns) {
    if (values[col] === undefined) continue;
    params.push(values[col]);
    sets.push(`${col} = $${firstParam + params.length - 1}`);
  }
  if (!sets.length) throw new AppError(400, "Nothing to change");
  return { sets: sets.join(", "), params };
}
