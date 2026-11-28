/** What every seed step needs: the database, the admin acting for it, the people and the dates. */
import type { Sql } from "../../src/db/postgres.js";
import type { UserRow } from "../../src/services/authService.js";
import type { PersonKey } from "./data/people.js";

export interface SeedUser {
  id: number;
  row: UserRow;
}

export interface SeedContext {
  sql: Sql;
  /** Ada, the global admin, who writes most of the sample data. */
  admin: UserRow;
  person: (key: PersonKey) => SeedUser;
  /** The working day `n` days from today (negative: in the past). */
  day: (n: number) => string;
  defaultWorkspace: number;
  marketing: number;
}
