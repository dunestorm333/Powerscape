import { VIEW_FILTER_KEY, viewFiltersSchema, type ViewFiltersDTO } from "@powerscape/shared";
import { json, type DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import type { UserRow } from "./authService.js";

/** Every view's saved filters for `user`. */
export async function listViewFilters(db: DB, user: UserRow): Promise<ViewFiltersDTO> {
  const rows = await db<{ view_key: string; filters: unknown }[]>`
    SELECT view_key, filters FROM user_view_filters WHERE user_id = ${user.id}`;
  return Object.fromEntries(rows.map((r) => [r.view_key, r.filters]));
}

/** Saves `user`'s filters for one view, replacing what was there. */
export async function saveViewFilters(db: DB, user: UserRow, key: string, input: unknown): Promise<unknown> {
  if (!VIEW_FILTER_KEY.test(key)) throw badRequest("Unknown view");
  const filters = viewFiltersSchema(key).parse(input);
  await db`
    INSERT INTO user_view_filters (user_id, view_key, filters, updated_at)
    VALUES (${user.id}, ${key}, ${json(db, filters)}, now())
    ON CONFLICT (user_id, view_key) DO UPDATE SET filters = EXCLUDED.filters, updated_at = EXCLUDED.updated_at`;
  return filters;
}
