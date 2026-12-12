import type { IRepositories } from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { SqliteActivityRepository } from './activity.repository.js';
import { SqliteExpenseRevisionRepository } from './expense-revision.repository.js';
import { SqliteExpenseRepository } from './expense.repository.js';
import { SqliteGroupRepository } from './group.repository.js';
import { SqliteMagicLinkRepository } from './magic-link.repository.js';
import { SqlitePayoutMethodRepository } from './payout-method.repository.js';
import { SqliteSessionRepository } from './session.repository.js';
import { SqliteSettlementRepository } from './settlement.repository.js';
import { SqliteUserRepository } from './user.repository.js';

export function createSqliteRepositories(conn: SqliteConnectionManager): IRepositories {
  return {
    users: new SqliteUserRepository(conn),
    magicLinks: new SqliteMagicLinkRepository(conn),
    sessions: new SqliteSessionRepository(conn),
    groups: new SqliteGroupRepository(conn),
    expenses: new SqliteExpenseRepository(conn),
    expenseRevisions: new SqliteExpenseRevisionRepository(conn),
    settlements: new SqliteSettlementRepository(conn),
    payoutMethods: new SqlitePayoutMethodRepository(conn),
    activities: new SqliteActivityRepository(conn),
  };
}
