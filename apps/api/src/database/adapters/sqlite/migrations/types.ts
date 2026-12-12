import type { DatabaseSync } from 'node:sqlite';

export interface SqliteMigration {
  readonly version: number;
  readonly name: string;
  up(db: DatabaseSync): void;
}
