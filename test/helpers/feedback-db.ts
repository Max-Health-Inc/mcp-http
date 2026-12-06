import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import type { FeedbackDb } from "../../feedback/index.js";

/** An in-memory SQLite database with the shipped feedback table, behind the D1 subset the store uses. */
export function sqliteDb(): { db: FeedbackDb; sqlite: Database } {
  const sqlite = new Database(":memory:");
  sqlite.run(readFileSync(new URL("../../db/feedback.sql", import.meta.url), "utf8"));
  const db: FeedbackDb = {
    prepare(sql) {
      const statement = (values: unknown[]) => ({
        bind: (...next: unknown[]) => statement(next),
        first: () =>
          Promise.resolve(sqlite.query(sql).get(...(values as never[])) ?? null),
        run: () =>
          Promise.resolve({
            meta: { changes: sqlite.query(sql).run(...(values as never[])).changes },
          }),
        all: () =>
          Promise.resolve({ results: sqlite.query(sql).all(...(values as never[])) }),
      });
      return statement([]);
    },
  };
  return { db, sqlite };
}
