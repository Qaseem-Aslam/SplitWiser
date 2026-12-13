import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, describe, it } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import { computeGroupBalances } from '@splitwiser/shared';
import {
  createDatabaseProvider,
  DATABASE_PROVIDER,
  DatabaseModule,
  DEMO_USER_PASSWORD,
  SEED_IDS,
  seedDemoData,
  UniqueConstraintError,
  type IDatabaseProvider,
} from '../src/database/index.js';
import { migration001InitialSchema } from '../src/database/adapters/sqlite/migrations/001_initial_schema.js';
import { runSqliteMigrations } from '../src/database/adapters/sqlite/migrations/index.js';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('SplitWiser Persistence Layer Contract Tests', () => {
  const openProviders: IDatabaseProvider[] = [];

  async function createTestDb(): Promise<IDatabaseProvider> {
    const db = createDatabaseProvider({
      driver: 'sqlite',
      sqlitePath: ':memory:',
    });
    openProviders.push(db);
    await db.migrate();
    return db;
  }

  afterEach(async () => {
    while (openProviders.length > 0) {
      const db = openProviders.pop()!;
      await db.close();
    }
  });

  it('applies migrations idempotently and passes healthCheck', async () => {
    const db = await createTestDb();
    assert.equal(db.driver, 'sqlite');
    assert.equal(await db.healthCheck(), true);

    // Running migrate() repeatedly must be a clean no-op
    await db.migrate();
    await db.migrate();
    assert.equal(await db.healthCheck(), true);

    await db.close();
    assert.equal(await db.healthCheck(), false);
  });

  it('throws an actionable error for postgres driver stub', () => {
    assert.throws(
      () =>
        createDatabaseProvider({
          driver: 'postgres',
          postgresUrl: 'postgres://localhost:5432/splitwiser',
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /IDatabaseProvider/);
        assert.match(err.message, /docs\/DATABASE_ARCHITECTURE\.md/);
        return true;
      },
    );
  });

  it('integrates seamlessly with NestJS DI via DatabaseModule.forRoot()', async () => {
    @Module({
      imports: [
        DatabaseModule.forRoot({
          driver: 'sqlite',
          sqlitePath: ':memory:',
        }),
      ],
    })
    class TestAppModule {}

    const app = await NestFactory.createApplicationContext(TestAppModule, {
      logger: false,
    });
    try {
      const db = app.get<IDatabaseProvider>(DATABASE_PROVIDER);
      assert.equal(db.driver, 'sqlite');
      assert.equal(await db.healthCheck(), true);

      const created = await db.repos.users.createActive({
        email: 'di.test@splitwiser.app',
        displayName: 'DI User',
      });
      assert.equal(created.email, 'di.test@splitwiser.app');
    } finally {
      await app.close();
    }
  });

  it('rolls back ACID transactions on thrown error and supports nested savepoints', async () => {
    const db = await createTestDb();

    // 1. Top-level rollback
    await assert.rejects(
      () =>
        db.transaction(async (repos) => {
          await repos.users.createActive({
            email: 'rollback@example.com',
            displayName: 'Should Rollback',
          });
          throw new Error('boom');
        }),
      /boom/,
    );

    assert.equal(await db.repos.users.findByEmail('rollback@example.com'), null);

    // 2. Nested savepoint rollback inside committing outer transaction
    await db.transaction(async (repos) => {
      await repos.users.createActive({
        email: 'outer@example.com',
        displayName: 'Outer User',
      });

      await assert.rejects(
        () =>
          db.transaction(async (innerRepos) => {
            await innerRepos.users.createActive({
              email: 'inner@example.com',
              displayName: 'Inner Rollback',
            });
            throw new Error('inner fail');
          }),
        /inner fail/,
      );
    });

    assert.notEqual(await db.repos.users.findByEmail('outer@example.com'), null);
    assert.equal(await db.repos.users.findByEmail('inner@example.com'), null);
  });

  it('serializes concurrent async transactions without nested-BEGIN collisions', async () => {
    const db = await createTestDb();

    const tasks = Array.from({ length: 12 }, (_, idx) =>
      db.transaction(async (repos) => {
        await delay((idx % 3) * 5);
        return repos.users.createActive({
          email: `concurrent.${idx}@example.com`,
          displayName: `Concurrent User ${idx}`,
        });
      }),
    );

    const createdUsers = await Promise.all(tasks);
    assert.equal(createdUsers.length, 12);

    const found = await db.repos.users.findByIds(createdUsers.map((u) => u.id));
    assert.equal(found.length, 12);
  });

  it('enforces canonical email uniqueness and INVITED -> ACTIVE user activation', async () => {
    const db = await createTestDb();

    const invited = await db.repos.users.createInvited({
      email: '  Sara.K@Gmail.COM  ',
      displayName: 'Sara',
    });
    assert.equal(invited.email, 'sara.k@gmail.com');
    assert.equal(invited.status, 'INVITED');

    const byUpper = await db.repos.users.findByEmail('SARA.K@GMAIL.COM');
    assert.equal(byUpper?.id, invited.id);

    // Duplicate email regardless of casing/whitespace must fail with UniqueConstraintError
    await assert.rejects(
      () =>
        db.repos.users.createActive({
          email: 'sara.k@gmail.com',
          displayName: 'Duplicate Sara',
        }),
      (err: unknown) => err instanceof UniqueConstraintError,
    );

    // Activate INVITED -> ACTIVE
    const activated = await db.repos.users.activateUser(invited.id, 'Sara Costa');
    assert.equal(activated?.status, 'ACTIVE');
    assert.equal(activated?.displayName, 'Sara Costa');

    // Second activation attempt returns null (already ACTIVE)
    const secondActivation = await db.repos.users.activateUser(invited.id, 'Other Name');
    assert.equal(secondActivation, null);

    const renamed = await db.repos.users.updateDisplayName(invited.id, 'Sara C.');
    assert.equal(renamed?.displayName, 'Sara C.');
  });

  it('enforces single-use Magic Link consumption, expiry, rate limiting, and session lifecycle', async () => {
    const db = await createTestDb();
    const user = await db.repos.users.createActive({
      email: 'auth@example.com',
      displayName: 'Auth User',
    });

    const tokenHash = sha256('raw-secret-magic-token-256-bits');
    const futureIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const pastIso = new Date(Date.now() - 60 * 1000).toISOString();

    await db.repos.magicLinks.create({
      tokenHash,
      email: '  AUTH@EXAMPLE.COM ',
      purpose: 'LOGIN',
      expiresAt: futureIso,
    });

    const valid = await db.repos.magicLinks.findValidByTokenHash(tokenHash);
    assert.equal(valid?.email, 'auth@example.com');
    assert.equal(valid?.usedAt, null);

    // Concurrent consume attempts: strictly ONE succeeds
    const results = await Promise.all([
      db.repos.magicLinks.consume(tokenHash),
      db.repos.magicLinks.consume(tokenHash),
      db.repos.magicLinks.consume(tokenHash),
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(await db.repos.magicLinks.findValidByTokenHash(tokenHash), null);

    // Expired link cannot be consumed, but findByTokenHash still locates it for FR-AUTH-06 UX
    const expiredHash = sha256('expired-invite-token');
    await db.repos.magicLinks.create({
      tokenHash: expiredHash,
      email: 'auth@example.com',
      purpose: 'INVITE',
      expiresAt: pastIso,
    });
    assert.equal(await db.repos.magicLinks.findValidByTokenHash(expiredHash), null);
    assert.equal(await db.repos.magicLinks.consume(expiredHash), false);
    assert.notEqual(await db.repos.magicLinks.findByTokenHash(expiredHash), null);

    const recentCount = await db.repos.magicLinks.countRecentByEmail(
      'AUTH@example.com',
      new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    );
    assert.equal(recentCount, 2);

    // Sessions
    const sessionHash1 = sha256('session-token-1');
    const sessionHash2 = sha256('session-token-2');
    await db.repos.sessions.create({
      tokenHash: sessionHash1,
      userId: user.id,
      expiresAt: futureIso,
    });
    await db.repos.sessions.create({
      tokenHash: sessionHash2,
      userId: user.id,
      expiresAt: futureIso,
    });

    assert.equal((await db.repos.sessions.findValidByTokenHash(sessionHash1))?.userId, user.id);
    assert.equal(await db.repos.sessions.deleteByTokenHash(sessionHash1), true);
    assert.equal(await db.repos.sessions.findValidByTokenHash(sessionHash1), null);
    assert.equal(await db.repos.sessions.deleteAllForUser(user.id), 1);
    assert.equal(await db.repos.sessions.findValidByTokenHash(sessionHash2), null);
  });

  it('enforces optimistic concurrency locks on expense updates, soft-delete, and append-only revisions', async () => {
    const db = await createTestDb();
    const maya = await db.repos.users.createActive({
      email: 'maya@test.app',
      displayName: 'Maya',
    });
    const bilal = await db.repos.users.createActive({
      email: 'bilal@test.app',
      displayName: 'Bilal',
    });
    const group = await db.repos.groups.create({
      name: 'Trip',
      defaultCurrency: 'EUR',
      createdBy: maya.id,
    });
    await db.repos.groups.addMember(group.id, maya.id);
    await db.repos.groups.addMember(group.id, bilal.id);

    const exp = await db.repos.expenses.create({
      groupId: group.id,
      title: 'Hotel',
      totalAmount: 10000,
      currencyCode: 'EUR',
      expenseDate: '2026-03-10',
      splitMode: 'EQUAL',
      createdBy: maya.id,
      payers: [{ userId: maya.id, amountPaid: 10000 }],
      splits: [
        { userId: maya.id, amountOwed: 5000, inputValue: null },
        { userId: bilal.id, amountOwed: 5000, inputValue: null },
      ],
    });
    assert.equal(exp.version, 1);

    await db.repos.expenseRevisions.append({
      expenseId: exp.id,
      revisionNumber: 1,
      eventType: 'CREATED',
      actorUserId: maya.id,
      snapshot: {
        title: exp.title,
        totalAmount: exp.totalAmount,
        currencyCode: exp.currencyCode,
        expenseDate: exp.expenseDate,
        notes: exp.notes,
        splitMode: exp.splitMode,
        isDeleted: false,
        payers: exp.payers,
        splits: exp.splits,
      },
      diffs: [],
    });

    // Matching expectedVersion = 1 succeeds -> version = 2
    const okUpdate = await db.repos.expenses.updateWithOptimisticLock({
      id: exp.id,
      expectedVersion: 1,
      title: 'Hotel + Breakfast',
      totalAmount: 12000,
      currencyCode: 'EUR',
      expenseDate: '2026-03-10',
      notes: 'Added breakfast',
      splitMode: 'EXACT',
      payers: [
        { userId: maya.id, amountPaid: 10000 },
        { userId: bilal.id, amountPaid: 2000 },
      ],
      splits: [
        { userId: maya.id, amountOwed: 6000, inputValue: 6000 },
        { userId: bilal.id, amountOwed: 6000, inputValue: 6000 },
      ],
    });
    assert.equal(okUpdate.updated, true);
    if (okUpdate.updated) {
      assert.equal(okUpdate.expense.version, 2);
      assert.equal(okUpdate.expense.totalAmount, 12000);
      assert.equal(okUpdate.expense.payers.length, 2);
    }

    // Stale expectedVersion = 1 fails cleanly with VERSION_CONFLICT & latest state
    const staleUpdate = await db.repos.expenses.updateWithOptimisticLock({
      id: exp.id,
      expectedVersion: 1,
      title: 'Stale Overwrite Attempt',
      totalAmount: 9000,
      currencyCode: 'EUR',
      expenseDate: '2026-03-10',
      notes: '',
      splitMode: 'EQUAL',
      payers: [{ userId: maya.id, amountPaid: 9000 }],
      splits: [
        { userId: maya.id, amountOwed: 4500, inputValue: null },
        { userId: bilal.id, amountOwed: 4500, inputValue: null },
      ],
    });
    assert.equal(staleUpdate.updated, false);
    if (!staleUpdate.updated) {
      assert.equal(staleUpdate.reason, 'VERSION_CONFLICT');
      assert.equal(staleUpdate.currentExpense?.version, 2);
      assert.equal(staleUpdate.currentExpense?.title, 'Hotel + Breakfast');
    }

    // Soft-delete with matching version = 2 -> version = 3
    const softDeleted = await db.repos.expenses.setDeletedWithOptimisticLock({
      id: exp.id,
      expectedVersion: 2,
      isDeleted: true,
    });
    assert.equal(softDeleted.updated, true);
    if (softDeleted.updated) {
      assert.equal(softDeleted.expense.isDeleted, true);
      assert.equal(softDeleted.expense.version, 3);
    }

    // Excluded from default listByGroup, included when includeDeleted: true
    assert.equal((await db.repos.expenses.listByGroup(group.id)).length, 0);
    assert.equal(
      (await db.repos.expenses.listByGroup(group.id, { includeDeleted: true })).length,
      1,
    );

    // Editing a deleted expense is blocked with reason: 'DELETED'
    const editDeleted = await db.repos.expenses.updateWithOptimisticLock({
      id: exp.id,
      expectedVersion: 3,
      title: 'Cannot edit deleted',
      totalAmount: 12000,
      currencyCode: 'EUR',
      expenseDate: '2026-03-10',
      notes: '',
      splitMode: 'EQUAL',
      payers: [{ userId: maya.id, amountPaid: 12000 }],
      splits: [
        { userId: maya.id, amountOwed: 6000, inputValue: null },
        { userId: bilal.id, amountOwed: 6000, inputValue: null },
      ],
    });
    assert.equal(editDeleted.updated, false);
    if (!editDeleted.updated) {
      assert.equal(editDeleted.reason, 'DELETED');
    }

    // Restore -> version = 4
    const restored = await db.repos.expenses.setDeletedWithOptimisticLock({
      id: exp.id,
      expectedVersion: 3,
      isDeleted: false,
    });
    assert.equal(restored.updated, true);
    if (restored.updated) {
      assert.equal(restored.expense.isDeleted, false);
      assert.equal(restored.expense.version, 4);
    }

    // Append-only revisions: duplicate revision number rejected, no update/delete methods exposed
    assert.equal('update' in db.repos.expenseRevisions, false);
    assert.equal('delete' in db.repos.expenseRevisions, false);

    await assert.rejects(
      () =>
        db.repos.expenseRevisions.append({
          expenseId: exp.id,
          revisionNumber: 1,
          eventType: 'CREATED',
          actorUserId: maya.id,
          snapshot: {
            title: exp.title,
            totalAmount: exp.totalAmount,
            currencyCode: exp.currencyCode,
            expenseDate: exp.expenseDate,
            notes: exp.notes,
            splitMode: exp.splitMode,
            isDeleted: false,
            payers: exp.payers,
            splits: exp.splits,
          },
          diffs: [],
        }),
      (err: unknown) => err instanceof UniqueConstraintError,
    );

    const revisions = await db.repos.expenseRevisions.listByExpenseId(exp.id);
    assert.equal(revisions.length, 1);
    assert.equal(revisions[0]?.actorName, 'Maya');
  });

  it('enforces settlement idempotency key uniqueness and terminal immutability', async () => {
    const db = await createTestDb();
    const maya = await db.repos.users.createActive({
      email: 'maya@settle.app',
      displayName: 'Maya',
    });
    const bilal = await db.repos.users.createActive({
      email: 'bilal@settle.app',
      displayName: 'Bilal',
    });
    const group = await db.repos.groups.create({
      name: 'Settle Group',
      defaultCurrency: 'EUR',
      createdBy: maya.id,
    });
    await db.repos.groups.addMember(group.id, maya.id);
    await db.repos.groups.addMember(group.id, bilal.id);

    const s1 = await db.repos.settlements.create({
      groupId: group.id,
      fromUserId: bilal.id,
      toUserId: maya.id,
      initiatedBy: bilal.id,
      amount: 2500,
      currencyCode: 'EUR',
      paymentMethod: 'BANK_TRANSFER',
      payoutMethodLabel: 'Wise IBAN',
      idempotencyKey: 'idem-001',
    });
    assert.equal(s1.status, 'PENDING_CONFIRMATION');

    // Duplicate (groupId, idempotencyKey) rejected
    await assert.rejects(
      () =>
        db.repos.settlements.create({
          groupId: group.id,
          fromUserId: bilal.id,
          toUserId: maya.id,
          initiatedBy: bilal.id,
          amount: 2500,
          currencyCode: 'EUR',
          paymentMethod: 'BANK_TRANSFER',
          idempotencyKey: 'idem-001',
        }),
      (err: unknown) => err instanceof UniqueConstraintError,
    );

    assert.equal(
      (await db.repos.settlements.findByIdempotencyKey(group.id, 'idem-001'))?.id,
      s1.id,
    );

    // listPendingForPair finds regardless of (A,B) vs (B,A) argument order
    const pendingAB = await db.repos.settlements.listPendingForPair(
      group.id,
      maya.id,
      bilal.id,
      'EUR',
    );
    assert.equal(pendingAB.length, 1);
    assert.equal(pendingAB[0]?.id, s1.id);

    // Transition PENDING_CONFIRMATION -> CONFIRMED
    const confirmed = await db.repos.settlements.transitionStatus({
      id: s1.id,
      nextStatus: 'CONFIRMED',
      resolvedBy: maya.id,
    });
    assert.equal(confirmed.transitioned, true);
    if (confirmed.transitioned) {
      assert.equal(confirmed.settlement.status, 'CONFIRMED');
      assert.equal(confirmed.settlement.resolvedBy, maya.id);
      assert.notEqual(confirmed.settlement.resolvedAt, null);
    }

    // Subsequent transition MUST fail (settlement is permanently immutable per FR-SET-06)
    const secondTransition = await db.repos.settlements.transitionStatus({
      id: s1.id,
      nextStatus: 'CANCELLED',
      resolvedBy: bilal.id,
    });
    assert.equal(secondTransition.transitioned, false);
    if (!secondTransition.transitioned) {
      assert.equal(secondTransition.currentSettlement?.status, 'CONFIRMED');
    }

    // Multiple NULL idempotency keys are allowed in the same group
    const s2 = await db.repos.settlements.create({
      groupId: group.id,
      fromUserId: bilal.id,
      toUserId: maya.id,
      initiatedBy: bilal.id,
      amount: 1000,
      currencyCode: 'EUR',
      paymentMethod: 'CASH',
      idempotencyKey: null,
    });
    const s3 = await db.repos.settlements.create({
      groupId: group.id,
      fromUserId: bilal.id,
      toUserId: maya.id,
      initiatedBy: bilal.id,
      amount: 1200,
      currencyCode: 'EUR',
      paymentMethod: 'CASH',
      idempotencyKey: null,
    });
    assert.notEqual(s2.id, s3.id);

    const rejected = await db.repos.settlements.transitionStatus({
      id: s2.id,
      nextStatus: 'REJECTED',
      resolvedBy: maya.id,
      rejectionNote: 'Wrong amount',
    });
    assert.equal(rejected.transitioned, true);
    if (rejected.transitioned) {
      assert.equal(rejected.settlement.rejectionNote, 'Wrong amount');
    }
  });

  it('enforces FR-PAY-04 usersShareActiveGroup privacy boundary and atomic preferred payout swap', async () => {
    const db = await createTestDb();
    const maya = await db.repos.users.createActive({
      email: 'maya@pay.app',
      displayName: 'Maya',
    });
    const bilal = await db.repos.users.createActive({
      email: 'bilal@pay.app',
      displayName: 'Bilal',
    });
    const stranger = await db.repos.users.createActive({
      email: 'stranger@pay.app',
      displayName: 'Stranger',
    });

    const group = await db.repos.groups.create({
      name: 'Shared Group',
      defaultCurrency: 'USD',
      createdBy: maya.id,
    });
    await db.repos.groups.addMember(group.id, maya.id);
    await db.repos.groups.addMember(group.id, bilal.id);

    // Active peers share a group; stranger does not
    assert.equal(await db.repos.groups.usersShareActiveGroup(bilal.id, maya.id), true);
    assert.equal(await db.repos.groups.usersShareActiveGroup(stranger.id, maya.id), false);

    // Once Bilal leaves the last shared group, payout visibility is immediately revoked
    assert.equal(await db.repos.groups.markMemberLeft(group.id, bilal.id), true);
    assert.equal(await db.repos.groups.usersShareActiveGroup(bilal.id, maya.id), false);

    // Departed member hidden by default, preserved with includeDeparted: true for audit integrity
    const activeMembers = await db.repos.groups.getMembers(group.id);
    assert.equal(activeMembers.length, 1);
    const allMembers = await db.repos.groups.getMembers(group.id, { includeDeparted: true });
    assert.equal(allMembers.length, 2);
    assert.notEqual(allMembers.find((m) => m.userId === bilal.id)?.leftAt, null);

    // Payout methods: atomic preferred switching and Preferred-first ordering
    const p1 = await db.repos.payoutMethods.create({
      userId: maya.id,
      methodType: 'WISE',
      accountHolderName: 'Maya Lin',
      accountIdentifier: 'BE68 1111 2222 3333',
      isPreferred: true,
    });
    const p2 = await db.repos.payoutMethods.create({
      userId: maya.id,
      methodType: 'VENMO',
      accountHolderName: 'Maya Lin',
      accountIdentifier: '@maya',
      isPreferred: false,
    });

    let methods = await db.repos.payoutMethods.listByUser(maya.id);
    assert.equal(methods[0]?.id, p1.id);
    assert.equal(methods[0]?.isPreferred, true);
    assert.equal(methods[1]?.isPreferred, false);

    await db.repos.payoutMethods.setPreferred(p2.id, maya.id);
    methods = await db.repos.payoutMethods.listByUser(maya.id);
    assert.equal(methods[0]?.id, p2.id);
    assert.equal(methods[0]?.isPreferred, true);
    assert.equal(methods[1]?.id, p1.id);
    assert.equal(methods[1]?.isPreferred, false);
  });

  it('seeds realistic demo data idempotently with valid multi-currency zero-sum balances', async () => {
    const db = await createTestDb();

    const first = await seedDemoData(db);
    assert.equal(first.alreadySeeded, false);
    assert.equal(first.usersCreated, 4);
    assert.equal(first.groupsCreated, 3);
    assert.equal(first.expensesCreated, 6);
    assert.equal(first.settlementsCreated, 1);
    assert.equal(first.payoutMethodsCreated, 5);
    assert.ok(first.activitiesCreated > 0);

    // Second run MUST be a clean idempotent no-op
    const second = await seedDemoData(db);
    assert.equal(second.alreadySeeded, true);
    assert.equal(second.usersCreated, 0);
    assert.equal(second.groupsCreated, 0);
    assert.equal(second.expensesCreated, 0);
    assert.equal(second.settlementsCreated, 0);
    assert.equal(second.payoutMethodsCreated, 0);
    assert.equal(second.activitiesCreated, 0);

    // Verify Omar is INVITED and Maya/Bilal/Sara are ACTIVE
    const omar = await db.repos.users.findByEmail('omar@splitwiser.app');
    assert.equal(omar?.status, 'INVITED');

    // Verify Dinner at Time Out is version 2 with 2 revisions and structured diffs
    const dinner = await db.repos.expenses.findById(SEED_IDS.expenses.timeOutDinner);
    assert.equal(dinner?.version, 2);
    assert.equal(dinner?.totalAmount, 10500);
    const dinnerRevs = await db.repos.expenseRevisions.listByExpenseId(
      SEED_IDS.expenses.timeOutDinner,
    );
    assert.equal(dinnerRevs.length, 2);
    assert.equal(dinnerRevs[0]?.eventType, 'CREATED');
    assert.equal(dinnerRevs[0]?.actorName, 'Sara Costa');
    assert.equal(dinnerRevs[1]?.eventType, 'UPDATED');
    assert.equal(dinnerRevs[1]?.actorName, 'Bilal Ahmad');
    assert.ok((dinnerRevs[1]?.diffs.length ?? 0) >= 3);

    // Verify multi-currency isolated zero-sum balances in Lisbon Trip
    const lisbonExpenses = await db.repos.expenses.listByGroup(SEED_IDS.groups.lisbon);
    const lisbonSettlements = await db.repos.settlements.listByGroup(SEED_IDS.groups.lisbon);
    assert.equal(lisbonExpenses.length, 4);
    assert.equal(lisbonSettlements.length, 1);
    assert.equal(lisbonSettlements[0]?.status, 'PENDING_CONFIRMATION');

    const balances = computeGroupBalances({
      expenses: lisbonExpenses,
      settlements: lisbonSettlements,
      simplifyDebts: true,
    });

    const eur = balances.find((b) => b.currencyCode === 'EUR');
    const usd = balances.find((b) => b.currencyCode === 'USD');
    assert.ok(eur, 'Expected EUR balance breakdown');
    assert.ok(usd, 'Expected USD balance breakdown');

    const eurSum = eur.memberBalances.reduce((acc, m) => acc + m.netMinor, 0);
    const usdSum = usd.memberBalances.reduce((acc, m) => acc + m.netMinor, 0);
    assert.equal(eurSum, 0);
    assert.equal(usdSum, 0);

    // Pending settlement does NOT alter confirmed EUR balance yet (Maya is still owed €25.00)
    const mayaEur = eur.memberBalances.find((m) => m.userId === SEED_IDS.users.maya);
    const mayaUsd = usd.memberBalances.find((m) => m.userId === SEED_IDS.users.maya);
    assert.equal(mayaEur?.netMinor, 2500);
    assert.equal(mayaUsd?.netMinor, -3000);

    // Activity feed returns reverse chronological entries with actorName
    const activities = await db.repos.activities.listByGroup(SEED_IDS.groups.lisbon, {
      limit: 3,
    });
    assert.equal(activities.length, 3);
    assert.equal(activities[0]?.eventType, 'SETTLEMENT_REQUESTED');
    assert.equal(activities[0]?.actorName, 'Bilal Ahmad');

    // Verify seeded ACTIVE demo users have valid bcrypt hashes matching DEMO_USER_PASSWORD
    for (const email of [
      'maya@splitwiser.app',
      'bilal@splitwiser.app',
      'sara@splitwiser.app',
    ]) {
      const auth = await db.repos.users.findAuthByEmail(email);
      assert.ok(auth, `Expected auth record for ${email}`);
      assert.equal(auth.user.status, 'ACTIVE');
      assert.ok(auth.passwordHash, `Expected passwordHash for ${email}`);
      assert.equal(bcrypt.compareSync(DEMO_USER_PASSWORD, auth.passwordHash), true);
      assert.notEqual(auth.emailVerifiedAt, null);
      assert.equal('passwordHash' in auth.user, false);
    }

    // Verify Omar (INVITED) has null passwordHash and null emailVerifiedAt
    const omarAuth = await db.repos.users.findAuthByEmail('omar@splitwiser.app');
    assert.ok(omarAuth);
    assert.equal(omarAuth.user.status, 'INVITED');
    assert.equal(omarAuth.passwordHash, null);
    assert.equal(omarAuth.emailVerifiedAt, null);
  });

  it('supports password auth credentials, DTO isolation, verification, reset, and purpose-filtered rate limits', async () => {
    const db = await createTestDb();

    // Create INVITED user without password (e.g. invited into a group)
    const invited = await db.repos.users.createInvited({
      email: '  Pending.User@Example.COM ',
      displayName: 'Pending',
    });
    assert.equal('passwordHash' in invited, false);
    assert.equal('emailVerifiedAt' in invited, false);

    const invitedAuth0 = await db.repos.users.findAuthByEmail('pending.user@example.com');
    assert.ok(invitedAuth0);
    assert.equal(invitedAuth0.passwordHash, null);
    assert.equal(invitedAuth0.emailVerifiedAt, null);

    // setInvitedCredentials stores passwordHash & updated displayName while keeping emailVerifiedAt = null
    const hash1 = bcrypt.hashSync('firstPass123', 4);
    const updatedInvited = await db.repos.users.setInvitedCredentials(invited.id, {
      passwordHash: hash1,
      displayName: 'Pending Renamed',
    });
    assert.ok(updatedInvited);
    assert.equal(updatedInvited.user.status, 'INVITED');
    assert.equal(updatedInvited.user.displayName, 'Pending Renamed');
    assert.equal(updatedInvited.passwordHash, hash1);
    assert.equal(updatedInvited.emailVerifiedAt, null);

    // activateUser transitions INVITED -> ACTIVE, sets emailVerifiedAt, preserves existing passwordHash when omitted
    const verifiedAt = '2026-04-01T10:00:00.000Z';
    const activated = await db.repos.users.activateUser(invited.id, 'Verified User', {
      verifiedAt,
    });
    assert.ok(activated);
    assert.equal(activated.status, 'ACTIVE');
    assert.equal(activated.displayName, 'Verified User');
    assert.equal('passwordHash' in activated, false);

    const activeAuth = await db.repos.users.findAuthById(invited.id);
    assert.ok(activeAuth);
    assert.equal(activeAuth.passwordHash, hash1);
    assert.equal(activeAuth.emailVerifiedAt, verifiedAt);

    // setInvitedCredentials must return null for already-ACTIVE users
    const rejectedCreds = await db.repos.users.setInvitedCredentials(invited.id, {
      passwordHash: bcrypt.hashSync('hijackAttempt', 4),
    });
    assert.equal(rejectedCreds, null);

    // activateUser with explicit passwordHash overrides password_hash on INVITED user
    const invited2 = await db.repos.users.createInvited({
      email: 'invited2@example.com',
      displayName: 'Invited Two',
    });
    const hash2 = bcrypt.hashSync('secondPass123', 4);
    const activated2 = await db.repos.users.activateUser(invited2.id, 'Active Two', {
      passwordHash: hash2,
      verifiedAt: '2026-04-02T12:00:00.000Z',
    });
    assert.ok(activated2);
    const activeAuth2 = await db.repos.users.findAuthById(invited2.id);
    assert.equal(activeAuth2?.passwordHash, hash2);
    assert.equal(activeAuth2?.emailVerifiedAt, '2026-04-02T12:00:00.000Z');

    // resetPasswordAndVerify preserves existing emailVerifiedAt on ACTIVE users
    const resetHash1 = bcrypt.hashSync('resetPass1', 4);
    const afterReset1 = await db.repos.users.resetPasswordAndVerify(
      invited.id,
      resetHash1,
      '2026-05-01T00:00:00.000Z',
    );
    assert.ok(afterReset1);
    assert.equal('passwordHash' in afterReset1, false);
    const authAfterReset1 = await db.repos.users.findAuthById(invited.id);
    assert.equal(authAfterReset1?.passwordHash, resetHash1);
    assert.equal(authAfterReset1?.emailVerifiedAt, verifiedAt); // original timestamp preserved via COALESCE

    // resetPasswordAndVerify promotes INVITED user to ACTIVE and populates emailVerifiedAt
    const invited3 = await db.repos.users.createInvited({
      email: 'invited3@example.com',
      displayName: 'Invited Three',
    });
    const resetHash3 = bcrypt.hashSync('resetPass3', 4);
    const resetAt3 = '2026-05-02T08:30:00.000Z';
    const afterReset3 = await db.repos.users.resetPasswordAndVerify(
      invited3.id,
      resetHash3,
      resetAt3,
    );
    assert.equal(afterReset3?.status, 'ACTIVE');
    const authAfterReset3 = await db.repos.users.findAuthById(invited3.id);
    assert.equal(authAfterReset3?.passwordHash, resetHash3);
    assert.equal(authAfterReset3?.emailVerifiedAt, resetAt3);

    // EMAIL_VERIFICATION and PASSWORD_RESET tokens + purpose filter in countRecentByEmail
    const futureIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const sinceIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const verifyHash = sha256('email-verify-token-1');
    const resetTokenHash = sha256('password-reset-token-1');
    const resetTokenHash2 = sha256('password-reset-token-2');

    const verifyRec = await db.repos.magicLinks.create({
      tokenHash: verifyHash,
      email: 'Pending.User@Example.COM',
      purpose: 'EMAIL_VERIFICATION',
      expiresAt: futureIso,
    });
    assert.equal(verifyRec.purpose, 'EMAIL_VERIFICATION');

    const resetRec = await db.repos.magicLinks.create({
      tokenHash: resetTokenHash,
      email: 'pending.user@example.com',
      purpose: 'PASSWORD_RESET',
      expiresAt: futureIso,
    });
    assert.equal(resetRec.purpose, 'PASSWORD_RESET');

    await db.repos.magicLinks.create({
      tokenHash: resetTokenHash2,
      email: 'pending.user@example.com',
      purpose: 'PASSWORD_RESET',
      expiresAt: futureIso,
    });

    assert.equal(
      await db.repos.magicLinks.countRecentByEmail('pending.user@example.com', sinceIso),
      3,
    );
    assert.equal(
      await db.repos.magicLinks.countRecentByEmail(
        'pending.user@example.com',
        sinceIso,
        'EMAIL_VERIFICATION',
      ),
      1,
    );
    assert.equal(
      await db.repos.magicLinks.countRecentByEmail(
        'pending.user@example.com',
        sinceIso,
        'PASSWORD_RESET',
      ),
      2,
    );
    assert.equal(
      await db.repos.magicLinks.countRecentByEmail(
        'pending.user@example.com',
        sinceIso,
        'LOGIN',
      ),
      0,
    );

    assert.equal(await db.repos.magicLinks.consume(verifyHash), true);
    assert.equal(await db.repos.magicLinks.consume(verifyHash), false);
  });

  it('upgrades a Migration 001 SQLite database cleanly through Migrations 002 and 003 preserving rows & backfilling defaults', async () => {
    const rawDb = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
    try {
      rawDb.exec('PRAGMA foreign_keys = ON;');
      rawDb.exec(`
        CREATE TABLE _schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      // Apply ONLY Migration 001
      migration001InitialSchema.up(rawDb);
      rawDb
        .prepare('INSERT INTO _schema_migrations (version, name, applied_at) VALUES (1, ?, ?)')
        .run(migration001InitialSchema.name, '2026-03-01T00:00:00.000Z');

      // Seed legacy Migration 001 rows: 1 ACTIVE user, 1 INVITED user, 1 group, 1 membership, 1 activity, 1 magic link
      rawDb
        .prepare(
          `INSERT INTO users (id, email, display_name, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'usr_legacy_active',
          'legacy.active@example.com',
          'Legacy Active',
          'ACTIVE',
          '2026-03-01T09:00:00.000Z',
          '2026-03-01T09:00:00.000Z',
        );
      rawDb
        .prepare(
          `INSERT INTO users (id, email, display_name, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'usr_legacy_invited',
          'legacy.invited@example.com',
          'Legacy Invited',
          'INVITED',
          '2026-03-01T09:05:00.000Z',
          '2026-03-01T09:05:00.000Z',
        );
      rawDb
        .prepare(
          `INSERT INTO groups (id, name, default_currency, simplify_debts, is_archived, created_by, created_at, updated_at)
           VALUES (?, ?, 'USD', 1, 0, ?, ?, ?)`,
        )
        .run(
          'grp_legacy_1',
          'Legacy Group',
          'usr_legacy_active',
          '2026-03-01T09:06:00.000Z',
          '2026-03-01T09:06:00.000Z',
        );
      rawDb
        .prepare(
          `INSERT INTO group_members (group_id, user_id, joined_at, left_at)
           VALUES (?, ?, ?, NULL)`,
        )
        .run('grp_legacy_1', 'usr_legacy_active', '2026-03-01T09:06:00.000Z');
      rawDb
        .prepare(
          `INSERT INTO group_activities (id, group_id, event_type, actor_user_id, subject_expense_id, subject_settlement_id, summary, metadata_json, created_at)
           VALUES (?, ?, 'GROUP_CREATED', ?, NULL, NULL, 'Created legacy group', '{}', ?)`,
        )
        .run('act_legacy_1', 'grp_legacy_1', 'usr_legacy_active', '2026-03-01T09:06:00.000Z');
      rawDb
        .prepare(
          `INSERT INTO magic_links (id, token_hash, email, purpose, group_id, expires_at, used_at, created_at)
           VALUES (?, ?, ?, 'LOGIN', NULL, ?, NULL, ?)`,
        )
        .run(
          'mlk_legacy_1',
          sha256('legacy-token'),
          'legacy.active@example.com',
          '2026-04-01T00:00:00.000Z',
          '2026-03-01T09:10:00.000Z',
        );

      // Run pending migrations (should apply Migrations 002 & 003)
      const applied = runSqliteMigrations(rawDb);
      assert.deepEqual(applied, [2, 3]);

      // Idempotent second run applies nothing
      assert.deepEqual(runSqliteMigrations(rawDb), []);

      const activeRow = rawDb
        .prepare('SELECT password_hash, email_verified_at, created_at FROM users WHERE id = ?')
        .get('usr_legacy_active') as {
        password_hash: string | null;
        email_verified_at: string | null;
        created_at: string;
      };
      assert.equal(activeRow.password_hash, null);
      assert.equal(activeRow.email_verified_at, activeRow.created_at);

      const invitedRow = rawDb
        .prepare('SELECT password_hash, email_verified_at FROM users WHERE id = ?')
        .get('usr_legacy_invited') as {
        password_hash: string | null;
        email_verified_at: string | null;
      };
      assert.equal(invitedRow.password_hash, null);
      assert.equal(invitedRow.email_verified_at, null);

      // Existing group_members row preserved with default invite_status = 'ACCEPTED'
      const memberRow = rawDb
        .prepare(
          'SELECT invite_status, invited_by FROM group_members WHERE group_id = ? AND user_id = ?',
        )
        .get('grp_legacy_1', 'usr_legacy_active') as {
        invite_status: string;
        invited_by: string | null;
      };
      assert.equal(memberRow.invite_status, 'ACCEPTED');
      assert.equal(memberRow.invited_by, null);

      // Existing group_activities row preserved & new invite event types accepted
      const preservedAct = rawDb
        .prepare('SELECT id, event_type FROM group_activities WHERE id = ?')
        .get('act_legacy_1') as { id: string; event_type: string } | undefined;
      assert.equal(preservedAct?.event_type, 'GROUP_CREATED');

      rawDb
        .prepare(
          `INSERT INTO group_activities (id, group_id, event_type, actor_user_id, subject_expense_id, subject_settlement_id, summary, metadata_json, created_at)
           VALUES (?, ?, 'MEMBER_INVITE_ACCEPTED', ?, NULL, NULL, 'Accepted invite', '{}', ?)`,
        )
        .run('act_invite_acc', 'grp_legacy_1', 'usr_legacy_active', '2026-03-02T00:00:00.000Z');
      rawDb
        .prepare(
          `INSERT INTO group_activities (id, group_id, event_type, actor_user_id, subject_expense_id, subject_settlement_id, summary, metadata_json, created_at)
           VALUES (?, ?, 'MEMBER_INVITE_DECLINED', ?, NULL, NULL, 'Declined invite', '{}', ?)`,
        )
        .run('act_invite_dec', 'grp_legacy_1', 'usr_legacy_active', '2026-03-02T00:01:00.000Z');

      // Existing magic link row preserved
      const preservedLink = rawDb
        .prepare('SELECT id, purpose FROM magic_links WHERE id = ?')
        .get('mlk_legacy_1') as { id: string; purpose: string } | undefined;
      assert.equal(preservedLink?.id, 'mlk_legacy_1');
      assert.equal(preservedLink?.purpose, 'LOGIN');

      // New EMAIL_VERIFICATION and PASSWORD_RESET purposes accepted
      rawDb
        .prepare(
          `INSERT INTO magic_links (id, token_hash, email, purpose, group_id, expires_at, used_at, created_at)
           VALUES (?, ?, ?, 'EMAIL_VERIFICATION', NULL, ?, NULL, ?)`,
        )
        .run(
          'mlk_new_verify',
          sha256('new-verify'),
          'legacy.invited@example.com',
          '2026-04-01T00:00:00.000Z',
          '2026-03-02T00:00:00.000Z',
        );
      rawDb
        .prepare(
          `INSERT INTO magic_links (id, token_hash, email, purpose, group_id, expires_at, used_at, created_at)
           VALUES (?, ?, ?, 'PASSWORD_RESET', NULL, ?, NULL, ?)`,
        )
        .run(
          'mlk_new_reset',
          sha256('new-reset'),
          'legacy.active@example.com',
          '2026-04-01T00:00:00.000Z',
          '2026-03-02T00:00:00.000Z',
        );
    } finally {
      rawDb.close();
    }

    // Verify seedDemoData idempotently backfills passwordHash for existing ACTIVE demo users
    const db = await createTestDb();
    await db.repos.users.createActive({
      id: SEED_IDS.users.maya,
      email: 'maya@splitwiser.app',
      displayName: 'Maya Lin',
      passwordHash: null,
      createdAt: '2026-03-01T09:00:00.000Z',
    });
    assert.equal((await db.repos.users.findAuthByEmail('maya@splitwiser.app'))?.passwordHash, null);

    await seedDemoData(db);
    const mayaAuthAfter = await db.repos.users.findAuthByEmail('maya@splitwiser.app');
    assert.ok(mayaAuthAfter?.passwordHash);
    assert.equal(bcrypt.compareSync(DEMO_USER_PASSWORD, mayaAuthAfter.passwordHash), true);
  });

  it('enforces consent-based group invitations and blocks payout sharing until accepted by active users', async () => {
    const db = await createTestDb();
    const alice = await db.repos.users.createActive({
      email: 'alice@consent.app',
      displayName: 'Alice',
    });
    const bob = await db.repos.users.createActive({
      email: 'bob@consent.app',
      displayName: 'Bob',
    });
    const carol = await db.repos.users.createActive({
      email: 'carol@consent.app',
      displayName: 'Carol',
    });
    const unverified = await db.repos.users.createInvited({
      email: 'unverified@consent.app',
      displayName: 'Unverified',
    });

    const group = await db.repos.groups.create({
      name: 'Consent Trip',
      defaultCurrency: 'EUR',
      createdBy: alice.id,
    });
    const aliceMember = await db.repos.groups.addMember(group.id, alice.id);
    assert.equal(aliceMember.inviteStatus, 'ACCEPTED');
    assert.equal(aliceMember.invitedBy, null);

    // Unverified INVITED user cannot satisfy usersShareActiveGroup even if membership is ACCEPTED
    await db.repos.groups.addMember(group.id, unverified.id, {
      inviteStatus: 'ACCEPTED',
      invitedBy: alice.id,
    });
    assert.equal(await db.repos.groups.usersShareActiveGroup(alice.id, unverified.id), false);

    // Invite existing ACTIVE user Bob with PENDING consent status
    const pendingBob = await db.repos.groups.addMember(group.id, bob.id, {
      inviteStatus: 'PENDING',
      invitedBy: alice.id,
      joinedAt: '2026-04-10T10:00:00.000Z',
    });
    assert.equal(pendingBob.inviteStatus, 'PENDING');
    assert.equal(pendingBob.invitedBy, alice.id);

    // While PENDING: Bob sees invitation, NOT in listForUser, NOT isActiveMember, NO payout visibility
    const pendingInvites = await db.repos.groups.listPendingInvitationsForUser(bob.id);
    assert.equal(pendingInvites.length, 1);
    assert.equal(pendingInvites[0]?.groupId, group.id);
    assert.equal(pendingInvites[0]?.groupName, 'Consent Trip');
    assert.equal(pendingInvites[0]?.defaultCurrency, 'EUR');
    assert.equal(pendingInvites[0]?.memberCount, 2); // alice + unverified ACCEPTED, excludes pending bob
    assert.equal(pendingInvites[0]?.invitedBy, alice.id);
    assert.equal(pendingInvites[0]?.invitedByName, 'Alice');
    assert.equal(pendingInvites[0]?.invitedAt, '2026-04-10T10:00:00.000Z');

    assert.equal((await db.repos.groups.listForUser(bob.id)).length, 0);
    assert.equal(await db.repos.groups.isActiveMember(group.id, bob.id), false);
    assert.equal(
      (await db.repos.groups.getActiveMembership(group.id, bob.id))?.inviteStatus,
      'PENDING',
    );
    assert.equal(await db.repos.groups.usersShareActiveGroup(alice.id, bob.id), false);
    assert.equal(await db.repos.groups.usersShareActiveGroup(bob.id, alice.id), false);

    // Bob accepts invitation -> becomes ACCEPTED active member & shares active group with Alice
    const acceptedBob = await db.repos.groups.acceptInvitation(
      group.id,
      bob.id,
      '2026-04-10T11:00:00.000Z',
    );
    assert.ok(acceptedBob);
    assert.equal(acceptedBob.inviteStatus, 'ACCEPTED');
    assert.equal(acceptedBob.joinedAt, '2026-04-10T11:00:00.000Z');

    // Second acceptInvitation returns null (no longer PENDING)
    assert.equal(await db.repos.groups.acceptInvitation(group.id, bob.id), null);

    assert.equal((await db.repos.groups.listPendingInvitationsForUser(bob.id)).length, 0);
    assert.equal((await db.repos.groups.listForUser(bob.id)).length, 1);
    assert.equal(await db.repos.groups.isActiveMember(group.id, bob.id), true);
    assert.equal(await db.repos.groups.usersShareActiveGroup(alice.id, bob.id), true);
    assert.equal(await db.repos.groups.usersShareActiveGroup(bob.id, alice.id), true);

    // Invite Carol -> Carol declines -> never shares active group; re-inviting resets to PENDING
    await db.repos.groups.addMember(group.id, carol.id, {
      inviteStatus: 'PENDING',
      invitedBy: alice.id,
    });
    assert.equal(await db.repos.groups.usersShareActiveGroup(alice.id, carol.id), false);

    assert.equal(await db.repos.groups.declineInvitation(group.id, carol.id), true);
    assert.equal(await db.repos.groups.declineInvitation(group.id, carol.id), false);
    assert.equal((await db.repos.groups.listPendingInvitationsForUser(carol.id)).length, 0);
    assert.equal(await db.repos.groups.isActiveMember(group.id, carol.id), false);
    assert.equal(await db.repos.groups.usersShareActiveGroup(alice.id, carol.id), false);

    // Re-inviting Carol after decline resets left_at = NULL, invite_status = 'PENDING', invited_by = bob
    const reInvitedCarol = await db.repos.groups.addMember(group.id, carol.id, {
      inviteStatus: 'PENDING',
      invitedBy: bob.id,
      joinedAt: '2026-04-11T09:00:00.000Z',
    });
    assert.equal(reInvitedCarol.inviteStatus, 'PENDING');
    assert.equal(reInvitedCarol.invitedBy, bob.id);
    assert.equal(reInvitedCarol.leftAt, null);
    assert.equal(await db.repos.groups.usersShareActiveGroup(bob.id, carol.id), false);
    const carolInvites = await db.repos.groups.listPendingInvitationsForUser(carol.id);
    assert.equal(carolInvites.length, 1);
    assert.equal(carolInvites[0]?.invitedByName, 'Bob');
  });
});
