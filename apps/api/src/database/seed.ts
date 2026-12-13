import {
  computeExpenseSplits,
  type ExpenseSnapshot,
  type FieldDiff,
} from '@splitwiser/shared';
import type { IDatabaseProvider } from './interfaces/repositories.js';

export const DEMO_USER_PASSWORD = 'demo1234';

/**
 * Deterministic precomputed bcrypt (cost 10) hash for DEMO_USER_PASSWORD ('demo1234').
 * Keeping this constant ensures seeded demo users have identical `passwordHash` across
 * serverless container cold starts (preserving signed session `pvh` parity) and removes
 * ~100ms cold-start bcrypt CPU latency.
 */
export const DEMO_USER_PASSWORD_HASH =
  '$2b$10$cyuD6E8wzm2lOhZfnYqubuSrCTqyjlW5AtTKT6kWZRwcR/tjk3CWy';

export const SEED_IDS = {
  users: {
    maya: 'usr_seed_maya',
    bilal: 'usr_seed_bilal',
    sara: 'usr_seed_sara',
    omar: 'usr_seed_omar',
  },
  groups: {
    lisbon: 'grp_seed_lisbon',
    flat4b: 'grp_seed_flat4b',
    friday: 'grp_seed_friday',
  },
  expenses: {
    airportTaxi: 'exp_seed_lisbon_taxi',
    timeOutDinner: 'exp_seed_lisbon_timeout',
    airportLounge: 'exp_seed_lisbon_lounge',
    tram28: 'exp_seed_lisbon_tram',
    fiberInternet: 'exp_seed_flat4b_fiber',
    bbqDinner: 'exp_seed_friday_bbq',
  },
  settlements: {
    lisbonPending: 'stl_seed_lisbon_pending',
  },
  payoutMethods: {
    mayaWise: 'pay_seed_maya_wise',
    mayaVenmo: 'pay_seed_maya_venmo',
    bilalEasypaisa: 'pay_seed_bilal_easypaisa',
    bilalBank: 'pay_seed_bilal_bank',
    saraRevolut: 'pay_seed_sara_revolut',
  },
} as const;

export interface SeedResult {
  alreadySeeded: boolean;
  usersCreated: number;
  groupsCreated: number;
  expensesCreated: number;
  settlementsCreated: number;
  payoutMethodsCreated: number;
  activitiesCreated: number;
}

/**
 * Idempotently seeds realistic SplitWiser demo data matching the PRD and Signal Rail UX:
 * - Users: Maya Lin (ACTIVE), Bilal Ahmad (ACTIVE), Sara Costa (ACTIVE), Omar Farooq (INVITED)
 * - Groups: Lisbon Trip (EUR), Flat 4B Utilities (USD), Friday Dinner Club (PKR)
 * - Multi-currency expenses in Lisbon Trip (EUR & USD), including a v2 edited multi-payer
 *   expense ("Dinner at Time Out") with full Revision #1 -> Revision #2 field diffs
 * - Pending €25.00 Bank Transfer settlement from Bilal to Maya
 * - Receive-only payout methods for Maya, Bilal, and Sara
 * - Chronological group activity logs
 */
export async function seedDemoData(db: IDatabaseProvider): Promise<SeedResult> {
  return db.transaction(async (repos) => {
    let usersCreated = 0;
    let groupsCreated = 0;
    let expensesCreated = 0;
    let settlementsCreated = 0;
    let payoutMethodsCreated = 0;
    let activitiesCreated = 0;

    // -------------------------------------------------------------------------
    // 1. Users
    // -------------------------------------------------------------------------
    const ensureUser = async (spec: {
      id: string;
      email: string;
      displayName: string;
      status: 'ACTIVE' | 'INVITED';
      createdAt: string;
    }) => {
      const existingAuth = await repos.users.findAuthByEmail(spec.email);
      if (existingAuth) {
        if (
          spec.status === 'ACTIVE' &&
          existingAuth.user.status === 'ACTIVE' &&
          existingAuth.passwordHash === null
        ) {
          await repos.users.setPasswordHash(existingAuth.user.id, DEMO_USER_PASSWORD_HASH);
        }
        return existingAuth.user;
      }
      usersCreated += 1;
      return spec.status === 'ACTIVE'
        ? repos.users.createActive({
            id: spec.id,
            email: spec.email,
            displayName: spec.displayName,
            passwordHash: DEMO_USER_PASSWORD_HASH,
            emailVerifiedAt: spec.createdAt,
            createdAt: spec.createdAt,
          })
        : repos.users.createInvited({
            id: spec.id,
            email: spec.email,
            displayName: spec.displayName,
            passwordHash: null,
            createdAt: spec.createdAt,
          });
    };

    const maya = await ensureUser({
      id: SEED_IDS.users.maya,
      email: 'maya@splitwiser.app',
      displayName: 'Maya Lin',
      status: 'ACTIVE',
      createdAt: '2026-03-01T09:00:00.000Z',
    });

    const bilal = await ensureUser({
      id: SEED_IDS.users.bilal,
      email: 'bilal@splitwiser.app',
      displayName: 'Bilal Ahmad',
      status: 'ACTIVE',
      createdAt: '2026-03-01T09:05:00.000Z',
    });

    const sara = await ensureUser({
      id: SEED_IDS.users.sara,
      email: 'sara@splitwiser.app',
      displayName: 'Sara Costa',
      status: 'ACTIVE',
      createdAt: '2026-03-01T09:10:00.000Z',
    });

    const omar = await ensureUser({
      id: SEED_IDS.users.omar,
      email: 'omar@splitwiser.app',
      displayName: 'Omar Farooq',
      status: 'INVITED',
      createdAt: '2026-03-01T09:15:00.000Z',
    });

    // -------------------------------------------------------------------------
    // 2. Payout Methods (Preferred first)
    // -------------------------------------------------------------------------
    const ensurePayout = async (spec: {
      id: string;
      userId: string;
      methodType: 'WISE' | 'VENMO' | 'EASYPAISA' | 'BANK_IBAN';
      accountHolderName: string;
      accountIdentifier: string;
      institutionName: string;
      label: string;
      notes: string | null;
      isPreferred: boolean;
      createdAt: string;
    }) => {
      const existing = await repos.payoutMethods.findById(spec.id);
      if (existing) {
        return existing;
      }
      payoutMethodsCreated += 1;
      return repos.payoutMethods.create(spec);
    };

    await ensurePayout({
      id: SEED_IDS.payoutMethods.mayaWise,
      userId: maya.id,
      methodType: 'WISE',
      accountHolderName: 'Maya Lin',
      accountIdentifier: 'BE68 9670 1234 5678',
      institutionName: 'Wise Europe',
      label: 'Wise EUR IBAN',
      notes: 'SEPA instant EUR transfer',
      isPreferred: true,
      createdAt: '2026-03-01T09:20:00.000Z',
    });

    await ensurePayout({
      id: SEED_IDS.payoutMethods.mayaVenmo,
      userId: maya.id,
      methodType: 'VENMO',
      accountHolderName: 'Maya Lin',
      accountIdentifier: '@maya-lin',
      institutionName: 'Venmo',
      label: 'Venmo USD',
      notes: 'Preferred for USD flat bills',
      isPreferred: false,
      createdAt: '2026-03-01T09:21:00.000Z',
    });

    await ensurePayout({
      id: SEED_IDS.payoutMethods.bilalEasypaisa,
      userId: bilal.id,
      methodType: 'EASYPAISA',
      accountHolderName: 'Bilal Ahmad',
      accountIdentifier: '+92 300 5550192',
      institutionName: 'Easypaisa',
      label: 'Easypaisa Mobile',
      notes: 'Instant PKR mobile wallet',
      isPreferred: true,
      createdAt: '2026-03-01T09:25:00.000Z',
    });

    await ensurePayout({
      id: SEED_IDS.payoutMethods.bilalBank,
      userId: bilal.id,
      methodType: 'BANK_IBAN',
      accountHolderName: 'Bilal Ahmad',
      accountIdentifier: 'PK36 SCBL 0000 0011 2345 6702',
      institutionName: 'Standard Chartered',
      label: 'Local Bank IBAN',
      notes: 'Raast / IBFT supported',
      isPreferred: false,
      createdAt: '2026-03-01T09:26:00.000Z',
    });

    await ensurePayout({
      id: SEED_IDS.payoutMethods.saraRevolut,
      userId: sara.id,
      methodType: 'BANK_IBAN',
      accountHolderName: 'Sara Costa',
      accountIdentifier: 'LT12 3250 0987 6543 2109',
      institutionName: 'Revolut',
      label: 'Revolut EUR IBAN',
      notes: 'SEPA EUR account',
      isPreferred: true,
      createdAt: '2026-03-01T09:30:00.000Z',
    });

    // -------------------------------------------------------------------------
    // 3. Groups & Memberships
    // -------------------------------------------------------------------------
    const ensureGroup = async (spec: {
      id: string;
      name: string;
      defaultCurrency: string;
      simplifyDebts: boolean;
      createdBy: string;
      createdAt: string;
      memberIds: string[];
    }) => {
      let group = await repos.groups.findById(spec.id);
      let created = false;
      if (!group) {
        group = await repos.groups.create({
          id: spec.id,
          name: spec.name,
          defaultCurrency: spec.defaultCurrency,
          simplifyDebts: spec.simplifyDebts,
          createdBy: spec.createdBy,
          createdAt: spec.createdAt,
        });
        groupsCreated += 1;
        created = true;
      }

      for (let i = 0; i < spec.memberIds.length; i++) {
        const memberId = spec.memberIds[i]!;
        const joinedAt = new Date(
          Date.parse(spec.createdAt) + i * 1000,
        ).toISOString();
        await repos.groups.addMember(group.id, memberId, joinedAt);
      }

      return { group, created };
    };

    const { group: lisbon, created: lisbonCreated } = await ensureGroup({
      id: SEED_IDS.groups.lisbon,
      name: 'Lisbon Trip',
      defaultCurrency: 'EUR',
      simplifyDebts: true,
      createdBy: maya.id,
      createdAt: '2026-03-10T10:00:00.000Z',
      memberIds: [maya.id, bilal.id, sara.id, omar.id],
    });

    const { group: flat4b, created: flat4bCreated } = await ensureGroup({
      id: SEED_IDS.groups.flat4b,
      name: 'Flat 4B Utilities',
      defaultCurrency: 'USD',
      simplifyDebts: true,
      createdBy: maya.id,
      createdAt: '2026-03-05T12:00:00.000Z',
      memberIds: [maya.id, bilal.id],
    });

    const { group: friday, created: fridayCreated } = await ensureGroup({
      id: SEED_IDS.groups.friday,
      name: 'Friday Dinner Club',
      defaultCurrency: 'PKR',
      simplifyDebts: true,
      createdBy: bilal.id,
      createdAt: '2026-03-08T17:00:00.000Z',
      memberIds: [bilal.id, sara.id],
    });

    if (lisbonCreated) {
      await repos.activities.append({
        id: 'act_seed_lisbon_created',
        groupId: lisbon.id,
        eventType: 'GROUP_CREATED',
        actorUserId: maya.id,
        summary: 'Maya Lin created group "Lisbon Trip" (EUR)',
        metadata: { defaultCurrency: 'EUR', simplifyDebts: true },
        createdAt: '2026-03-10T10:00:00.000Z',
      });
      await repos.activities.append({
        id: 'act_seed_lisbon_omar_invited',
        groupId: lisbon.id,
        eventType: 'MEMBER_ADDED',
        actorUserId: maya.id,
        summary: 'Maya Lin invited Omar Farooq (omar@splitwiser.app)',
        metadata: { invitedUserId: omar.id, status: 'INVITED' },
        createdAt: '2026-03-10T10:01:00.000Z',
      });
      activitiesCreated += 2;
    }

    if (flat4bCreated) {
      await repos.activities.append({
        id: 'act_seed_flat4b_created',
        groupId: flat4b.id,
        eventType: 'GROUP_CREATED',
        actorUserId: maya.id,
        summary: 'Maya Lin created group "Flat 4B Utilities" (USD)',
        metadata: { defaultCurrency: 'USD', simplifyDebts: true },
        createdAt: '2026-03-05T12:00:00.000Z',
      });
      activitiesCreated += 1;
    }

    if (fridayCreated) {
      await repos.activities.append({
        id: 'act_seed_friday_created',
        groupId: friday.id,
        eventType: 'GROUP_CREATED',
        actorUserId: bilal.id,
        summary: 'Bilal Ahmad created group "Friday Dinner Club" (PKR)',
        metadata: { defaultCurrency: 'PKR', simplifyDebts: true },
        createdAt: '2026-03-08T17:00:00.000Z',
      });
      activitiesCreated += 1;
    }

    // -------------------------------------------------------------------------
    // 4. Lisbon Trip Expenses (EUR + USD multi-currency isolation)
    // -------------------------------------------------------------------------

    // 4a. Airport Taxi (€45.00, Maya paid, EQUAL among Maya/Bilal/Sara)
    if (!(await repos.expenses.findById(SEED_IDS.expenses.airportTaxi))) {
      const taxiSplits = computeExpenseSplits({
        expenseId: SEED_IDS.expenses.airportTaxi,
        totalAmount: 4500,
        splitMode: 'EQUAL',
        participants: [
          { userId: maya.id },
          { userId: bilal.id },
          { userId: sara.id },
        ],
      });
      const taxiPayers = [{ userId: maya.id, amountPaid: 4500 }];

      const taxi = await repos.expenses.create({
        id: SEED_IDS.expenses.airportTaxi,
        groupId: lisbon.id,
        title: 'Airport Taxi',
        totalAmount: 4500,
        currencyCode: 'EUR',
        expenseDate: '2026-03-12',
        notes: 'Humberto Delgado Airport to Baixa',
        splitMode: 'EQUAL',
        createdBy: maya.id,
        payers: taxiPayers,
        splits: taxiSplits,
        createdAt: '2026-03-12T14:20:00.000Z',
      });
      expensesCreated += 1;

      await repos.expenseRevisions.append({
        id: 'rev_seed_taxi_1',
        expenseId: taxi.id,
        revisionNumber: 1,
        eventType: 'CREATED',
        actorUserId: maya.id,
        timestamp: '2026-03-12T14:20:00.000Z',
        snapshot: {
          title: taxi.title,
          totalAmount: taxi.totalAmount,
          currencyCode: taxi.currencyCode,
          expenseDate: taxi.expenseDate,
          notes: taxi.notes,
          splitMode: taxi.splitMode,
          isDeleted: false,
          payers: taxiPayers,
          splits: taxiSplits,
        },
        diffs: [],
      });

      await repos.activities.append({
        id: 'act_seed_taxi_created',
        groupId: lisbon.id,
        eventType: 'EXPENSE_CREATED',
        actorUserId: maya.id,
        subjectExpenseId: taxi.id,
        summary: 'Maya Lin added "Airport Taxi" (€45.00)',
        metadata: { amount: 4500, currencyCode: 'EUR' },
        createdAt: '2026-03-12T14:20:00.000Z',
      });
      activitiesCreated += 1;
    }

    // 4b. Dinner at Time Out (Multi-payer, EXACT split, Version 2 with Rev #1 -> Rev #2 diffs)
    if (!(await repos.expenses.findById(SEED_IDS.expenses.timeOutDinner))) {
      const v1Payers = [
        { userId: sara.id, amountPaid: 6000 },
        { userId: bilal.id, amountPaid: 4000 },
      ];
      const v1Splits = computeExpenseSplits({
        expenseId: SEED_IDS.expenses.timeOutDinner,
        totalAmount: 10000,
        splitMode: 'EXACT',
        participants: [
          { userId: maya.id, inputValue: 2000 },
          { userId: bilal.id, inputValue: 4500 },
          { userId: sara.id, inputValue: 3500 },
        ],
      });

      const dinnerV1 = await repos.expenses.create({
        id: SEED_IDS.expenses.timeOutDinner,
        groupId: lisbon.id,
        title: 'Dinner at Time Out',
        totalAmount: 10000,
        currencyCode: 'EUR',
        expenseDate: '2026-03-12',
        notes: 'Time Out Market food hall',
        splitMode: 'EXACT',
        createdBy: sara.id,
        payers: v1Payers,
        splits: v1Splits,
        createdAt: '2026-03-12T20:15:00.000Z',
      });
      expensesCreated += 1;

      const v1Snapshot: ExpenseSnapshot = {
        title: dinnerV1.title,
        totalAmount: dinnerV1.totalAmount,
        currencyCode: dinnerV1.currencyCode,
        expenseDate: dinnerV1.expenseDate,
        notes: dinnerV1.notes,
        splitMode: dinnerV1.splitMode,
        isDeleted: false,
        payers: v1Payers,
        splits: v1Splits,
      };

      await repos.expenseRevisions.append({
        id: 'rev_seed_timeout_1',
        expenseId: dinnerV1.id,
        revisionNumber: 1,
        eventType: 'CREATED',
        actorUserId: sara.id,
        timestamp: '2026-03-12T20:15:00.000Z',
        snapshot: v1Snapshot,
        diffs: [],
      });

      await repos.activities.append({
        id: 'act_seed_timeout_created',
        groupId: lisbon.id,
        eventType: 'EXPENSE_CREATED',
        actorUserId: sara.id,
        subjectExpenseId: dinnerV1.id,
        summary: 'Sara Costa added "Dinner at Time Out" (€100.00)',
        metadata: { amount: 10000, currencyCode: 'EUR' },
        createdAt: '2026-03-12T20:15:00.000Z',
      });
      activitiesCreated += 1;

      // Revision #2: Bilal updates his contribution €40 -> €45 (Total €100 -> €105)
      const v2Payers = [
        { userId: sara.id, amountPaid: 6000 },
        { userId: bilal.id, amountPaid: 4500 },
      ];
      const v2Splits = computeExpenseSplits({
        expenseId: SEED_IDS.expenses.timeOutDinner,
        totalAmount: 10500,
        splitMode: 'EXACT',
        participants: [
          { userId: maya.id, inputValue: 2000 },
          { userId: bilal.id, inputValue: 5000 },
          { userId: sara.id, inputValue: 3500 },
        ],
      });

      const updateRes = await repos.expenses.updateWithOptimisticLock({
        id: dinnerV1.id,
        expectedVersion: 1,
        title: 'Dinner at Time Out',
        totalAmount: 10500,
        currencyCode: 'EUR',
        expenseDate: '2026-03-12',
        notes: 'Time Out Market food hall (added dessert)',
        splitMode: 'EXACT',
        payers: v2Payers,
        splits: v2Splits,
        updatedAt: '2026-03-12T21:42:00.000Z',
      });

      if (!updateRes.updated) {
        throw new Error('Failed to apply seeded Revision #2 to Dinner at Time Out');
      }

      const v2Diffs: FieldDiff[] = [
        {
          field: 'totalAmount',
          label: 'Total Amount',
          before: '€100.00',
          after: '€105.00',
        },
        {
          field: 'payers',
          label: 'Payers',
          before: 'Sara Costa €60.00, Bilal Ahmad €40.00',
          after: 'Sara Costa €60.00, Bilal Ahmad €45.00',
        },
        {
          field: 'splits',
          label: 'Member Shares',
          before: 'Maya Lin €20.00, Bilal Ahmad €45.00, Sara Costa €35.00',
          after: 'Maya Lin €20.00, Bilal Ahmad €50.00, Sara Costa €35.00',
        },
        {
          field: 'notes',
          label: 'Notes',
          before: 'Time Out Market food hall',
          after: 'Time Out Market food hall (added dessert)',
        },
      ];

      await repos.expenseRevisions.append({
        id: 'rev_seed_timeout_2',
        expenseId: dinnerV1.id,
        revisionNumber: 2,
        eventType: 'UPDATED',
        actorUserId: bilal.id,
        timestamp: '2026-03-12T21:42:00.000Z',
        snapshot: {
          title: updateRes.expense.title,
          totalAmount: updateRes.expense.totalAmount,
          currencyCode: updateRes.expense.currencyCode,
          expenseDate: updateRes.expense.expenseDate,
          notes: updateRes.expense.notes,
          splitMode: updateRes.expense.splitMode,
          isDeleted: false,
          payers: v2Payers,
          splits: v2Splits,
        },
        diffs: v2Diffs,
      });

      await repos.activities.append({
        id: 'act_seed_timeout_updated',
        groupId: lisbon.id,
        eventType: 'EXPENSE_UPDATED',
        actorUserId: bilal.id,
        subjectExpenseId: dinnerV1.id,
        summary: 'Bilal Ahmad edited "Dinner at Time Out" (€100.00 → €105.00)',
        metadata: { version: 2, previousAmount: 10000, newAmount: 10500, currencyCode: 'EUR' },
        createdAt: '2026-03-12T21:42:00.000Z',
      });
      activitiesCreated += 1;
    }

    // 4c. Airport Lounge ($60.00 USD, Bilal paid, EQUAL between Maya & Bilal — multi-currency isolation)
    if (!(await repos.expenses.findById(SEED_IDS.expenses.airportLounge))) {
      const loungePayers = [{ userId: bilal.id, amountPaid: 6000 }];
      const loungeSplits = computeExpenseSplits({
        expenseId: SEED_IDS.expenses.airportLounge,
        totalAmount: 6000,
        splitMode: 'EQUAL',
        participants: [{ userId: maya.id }, { userId: bilal.id }],
      });

      const lounge = await repos.expenses.create({
        id: SEED_IDS.expenses.airportLounge,
        groupId: lisbon.id,
        title: 'Airport Lounge',
        totalAmount: 6000,
        currencyCode: 'USD',
        expenseDate: '2026-03-13',
        notes: 'Departure lounge guest passes',
        splitMode: 'EQUAL',
        createdBy: bilal.id,
        payers: loungePayers,
        splits: loungeSplits,
        createdAt: '2026-03-13T08:10:00.000Z',
      });
      expensesCreated += 1;

      await repos.expenseRevisions.append({
        id: 'rev_seed_lounge_1',
        expenseId: lounge.id,
        revisionNumber: 1,
        eventType: 'CREATED',
        actorUserId: bilal.id,
        timestamp: '2026-03-13T08:10:00.000Z',
        snapshot: {
          title: lounge.title,
          totalAmount: lounge.totalAmount,
          currencyCode: lounge.currencyCode,
          expenseDate: lounge.expenseDate,
          notes: lounge.notes,
          splitMode: lounge.splitMode,
          isDeleted: false,
          payers: loungePayers,
          splits: loungeSplits,
        },
        diffs: [],
      });

      await repos.activities.append({
        id: 'act_seed_lounge_created',
        groupId: lisbon.id,
        eventType: 'EXPENSE_CREATED',
        actorUserId: bilal.id,
        subjectExpenseId: lounge.id,
        summary: 'Bilal Ahmad added "Airport Lounge" ($60.00 USD)',
        metadata: { amount: 6000, currencyCode: 'USD' },
        createdAt: '2026-03-13T08:10:00.000Z',
      });
      activitiesCreated += 1;
    }

    // 4d. Tram 28 Tickets (€18.00, Maya paid, SHARES split)
    if (!(await repos.expenses.findById(SEED_IDS.expenses.tram28))) {
      const tramPayers = [{ userId: maya.id, amountPaid: 1800 }];
      const tramSplits = computeExpenseSplits({
        expenseId: SEED_IDS.expenses.tram28,
        totalAmount: 1800,
        splitMode: 'SHARES',
        participants: [
          { userId: maya.id, inputValue: 100 }, // 1 share  -> €3.00
          { userId: bilal.id, inputValue: 200 }, // 2 shares -> €6.00
          { userId: sara.id, inputValue: 100 }, // 1 share  -> €3.00
          { userId: omar.id, inputValue: 200 }, // 2 shares -> €6.00 (auto-inherited by Omar!)
        ],
      });

      const tram = await repos.expenses.create({
        id: SEED_IDS.expenses.tram28,
        groupId: lisbon.id,
        title: 'Tram 28 Tickets',
        totalAmount: 1800,
        currencyCode: 'EUR',
        expenseDate: '2026-03-13',
        notes: 'Day passes + round-trip tram tickets',
        splitMode: 'SHARES',
        createdBy: maya.id,
        payers: tramPayers,
        splits: tramSplits,
        createdAt: '2026-03-13T11:30:00.000Z',
      });
      expensesCreated += 1;

      await repos.expenseRevisions.append({
        id: 'rev_seed_tram_1',
        expenseId: tram.id,
        revisionNumber: 1,
        eventType: 'CREATED',
        actorUserId: maya.id,
        timestamp: '2026-03-13T11:30:00.000Z',
        snapshot: {
          title: tram.title,
          totalAmount: tram.totalAmount,
          currencyCode: tram.currencyCode,
          expenseDate: tram.expenseDate,
          notes: tram.notes,
          splitMode: tram.splitMode,
          isDeleted: false,
          payers: tramPayers,
          splits: tramSplits,
        },
        diffs: [],
      });

      await repos.activities.append({
        id: 'act_seed_tram_created',
        groupId: lisbon.id,
        eventType: 'EXPENSE_CREATED',
        actorUserId: maya.id,
        subjectExpenseId: tram.id,
        summary: 'Maya Lin added "Tram 28 Tickets" (€18.00)',
        metadata: { amount: 1800, currencyCode: 'EUR', splitMode: 'SHARES' },
        createdAt: '2026-03-13T11:30:00.000Z',
      });
      activitiesCreated += 1;
    }

    // -------------------------------------------------------------------------
    // 5. Companion Group Expenses (Flat 4B Utilities & Friday Dinner Club)
    // -------------------------------------------------------------------------
    if (!(await repos.expenses.findById(SEED_IDS.expenses.fiberInternet))) {
      const payers = [{ userId: maya.id, amountPaid: 8000 }];
      const splits = computeExpenseSplits({
        expenseId: SEED_IDS.expenses.fiberInternet,
        totalAmount: 8000,
        splitMode: 'EQUAL',
        participants: [{ userId: maya.id }, { userId: bilal.id }],
      });

      const fiber = await repos.expenses.create({
        id: SEED_IDS.expenses.fiberInternet,
        groupId: flat4b.id,
        title: 'Fiber Internet (March)',
        totalAmount: 8000,
        currencyCode: 'USD',
        expenseDate: '2026-03-11',
        notes: 'Monthly gigabit fiber bill',
        splitMode: 'EQUAL',
        createdBy: maya.id,
        payers,
        splits,
        createdAt: '2026-03-11T10:00:00.000Z',
      });
      expensesCreated += 1;

      await repos.expenseRevisions.append({
        id: 'rev_seed_fiber_1',
        expenseId: fiber.id,
        revisionNumber: 1,
        eventType: 'CREATED',
        actorUserId: maya.id,
        timestamp: '2026-03-11T10:00:00.000Z',
        snapshot: {
          title: fiber.title,
          totalAmount: fiber.totalAmount,
          currencyCode: fiber.currencyCode,
          expenseDate: fiber.expenseDate,
          notes: fiber.notes,
          splitMode: fiber.splitMode,
          isDeleted: false,
          payers,
          splits,
        },
        diffs: [],
      });

      await repos.activities.append({
        id: 'act_seed_fiber_created',
        groupId: flat4b.id,
        eventType: 'EXPENSE_CREATED',
        actorUserId: maya.id,
        subjectExpenseId: fiber.id,
        summary: 'Maya Lin added "Fiber Internet (March)" ($80.00)',
        metadata: { amount: 8000, currencyCode: 'USD' },
        createdAt: '2026-03-11T10:00:00.000Z',
      });
      activitiesCreated += 1;
    }

    if (!(await repos.expenses.findById(SEED_IDS.expenses.bbqDinner))) {
      const payers = [{ userId: bilal.id, amountPaid: 480000 }];
      const splits = computeExpenseSplits({
        expenseId: SEED_IDS.expenses.bbqDinner,
        totalAmount: 480000,
        splitMode: 'EQUAL',
        participants: [{ userId: bilal.id }, { userId: sara.id }],
      });

      const bbq = await repos.expenses.create({
        id: SEED_IDS.expenses.bbqDinner,
        groupId: friday.id,
        title: 'BBQ Platter & Chai',
        totalAmount: 480000,
        currencyCode: 'PKR',
        expenseDate: '2026-03-13',
        notes: 'Friday rooftop dinner',
        splitMode: 'EQUAL',
        createdBy: bilal.id,
        payers,
        splits,
        createdAt: '2026-03-13T19:30:00.000Z',
      });
      expensesCreated += 1;

      await repos.expenseRevisions.append({
        id: 'rev_seed_bbq_1',
        expenseId: bbq.id,
        revisionNumber: 1,
        eventType: 'CREATED',
        actorUserId: bilal.id,
        timestamp: '2026-03-13T19:30:00.000Z',
        snapshot: {
          title: bbq.title,
          totalAmount: bbq.totalAmount,
          currencyCode: bbq.currencyCode,
          expenseDate: bbq.expenseDate,
          notes: bbq.notes,
          splitMode: bbq.splitMode,
          isDeleted: false,
          payers,
          splits,
        },
        diffs: [],
      });

      await repos.activities.append({
        id: 'act_seed_bbq_created',
        groupId: friday.id,
        eventType: 'EXPENSE_CREATED',
        actorUserId: bilal.id,
        subjectExpenseId: bbq.id,
        summary: 'Bilal Ahmad added "BBQ Platter & Chai" (Rs 4,800.00)',
        metadata: { amount: 480000, currencyCode: 'PKR' },
        createdAt: '2026-03-13T19:30:00.000Z',
      });
      activitiesCreated += 1;
    }

    // -------------------------------------------------------------------------
    // 6. Pending Settlement in Lisbon Trip (Bilal -> Maya €25.00 Bank Transfer)
    // -------------------------------------------------------------------------
    const existingSettlement = await repos.settlements.findById(
      SEED_IDS.settlements.lisbonPending,
    );
    if (!existingSettlement) {
      const settlement = await repos.settlements.create({
        id: SEED_IDS.settlements.lisbonPending,
        groupId: lisbon.id,
        fromUserId: bilal.id,
        toUserId: maya.id,
        initiatedBy: bilal.id,
        amount: 2500,
        currencyCode: 'EUR',
        paymentMethod: 'BANK_TRANSFER',
        payoutMethodLabel: 'Wise EUR IBAN',
        note: 'Wise transfer ref #LW-4821',
        idempotencyKey: 'seed-lisbon-settlement-1',
        createdAt: '2026-03-14T09:15:00.000Z',
      });
      settlementsCreated += 1;

      await repos.activities.append({
        id: 'act_seed_lisbon_settlement_req',
        groupId: lisbon.id,
        eventType: 'SETTLEMENT_REQUESTED',
        actorUserId: bilal.id,
        subjectSettlementId: settlement.id,
        summary: 'Bilal Ahmad recorded €25.00 Bank Transfer to Maya Lin (Pending confirmation)',
        metadata: {
          amount: 2500,
          currencyCode: 'EUR',
          paymentMethod: 'BANK_TRANSFER',
          fromUserId: bilal.id,
          toUserId: maya.id,
        },
        createdAt: '2026-03-14T09:15:00.000Z',
      });
      activitiesCreated += 1;
    }

    const totalCreated =
      usersCreated +
      groupsCreated +
      expensesCreated +
      settlementsCreated +
      payoutMethodsCreated +
      activitiesCreated;

    return {
      alreadySeeded: totalCreated === 0,
      usersCreated,
      groupsCreated,
      expensesCreated,
      settlementsCreated,
      payoutMethodsCreated,
      activitiesCreated,
    };
  });
}
