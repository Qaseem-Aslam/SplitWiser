import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

/**
 * Targeted mutation suite across @splitwiser/shared, SQLite persistence layer,
 * and NestJS domain services. Each mutant breaks a real PRD invariant and verifies
 * that our automated test suite fails (KILLED) rather than silently passing (SURVIVED).
 */
const MUTANTS = [
  {
    id: 'M01',
    prd: 'FR-EXP-06',
    layer: 'shared',
    description: 'Drop Largest Remainder extra-penny distribution',
    file: 'packages/shared/src/math.ts',
    find: 'target.floorShare += 1;',
    replace: 'target.floorShare += 0;',
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M02',
    prd: 'FR-EXP-04',
    layer: 'shared',
    description: 'Bypass multi-payer sum(paid) === totalAmount guard',
    file: 'packages/shared/src/math.ts',
    find: `  if (sum !== totalAmount) {
    throw new Error(
      \`Sum of payer amounts (\${sum}) must equal totalAmount (\${totalAmount})\`,
    );
  }`,
    replace: `  if (false && sum !== totalAmount) {
    throw new Error(
      \`Sum of payer amounts (\${sum}) must equal totalAmount (\${totalAmount})\`,
    );
  }`,
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M03',
    prd: 'FR-EXP-05',
    layer: 'shared',
    description: 'Bypass percentage sum === 100.00% (10000 bps) validation',
    file: 'packages/shared/src/math.ts',
    find: 'if (bpsSum !== 10000) {',
    replace: 'if (false && bpsSum !== 10000) {',
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M04',
    prd: 'FR-SET-03 / FR-BAL-01',
    layer: 'shared',
    description: 'Allow PENDING_CONFIRMATION settlements to mutate confirmed balances',
    file: 'packages/shared/src/balances.ts',
    find: "if (s.status !== 'CONFIRMED') continue;",
    replace: "if (false && s.status !== 'CONFIRMED') continue;",
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M05',
    prd: 'FR-EXP-08',
    layer: 'shared',
    description: 'Include soft-deleted expenses in net balance calculations',
    file: 'packages/shared/src/balances.ts',
    find: 'if (exp.isDeleted) continue;',
    replace: 'if (false && exp.isDeleted) continue;',
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M06',
    prd: 'FR-BAL-03',
    layer: 'shared',
    description: 'Disable exact subset-partition DP in debt simplification',
    file: 'packages/shared/src/balances.ts',
    find: 'if (nonZero.length > 12) {',
    replace: 'if (nonZero.length > 1) {',
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M07',
    prd: 'FR-AUTH-02',
    layer: 'shared',
    description: 'Remove lowercase normalization in canonicalizeEmail()',
    file: 'packages/shared/src/validation.ts',
    find: 'return email.trim().toLowerCase();',
    replace: 'return email.trim();',
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M08',
    prd: 'FR-SYNC-02',
    layer: 'database',
    description: 'Disable SQLite optimistic concurrency version lock on expense updates',
    file: 'apps/api/src/database/adapters/sqlite/repositories/expense.repository.ts',
    find: 'WHERE id = ? AND version = ? AND is_deleted = 0',
    replace: 'WHERE id = ? AND (version = ? OR 1 = 1) AND is_deleted = 0',
    testCmd: ['npm', 'run', 'test:db', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M09',
    prd: 'FR-AUTH-01',
    layer: 'database',
    description: 'Allow Magic Link token replay by dropping used_at IS NULL check in consume()',
    file: 'apps/api/src/database/adapters/sqlite/repositories/magic-link.repository.ts',
    find: `UPDATE magic_links
           SET used_at = ?
           WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
    replace: `UPDATE magic_links
           SET used_at = ?
           WHERE token_hash = ? AND expires_at > ?`,
    testCmd: ['npm', 'run', 'test:db', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M10',
    prd: 'FR-PAY-04',
    layer: 'database',
    description: 'Ignore member left_at in usersShareActiveGroup() privacy check',
    file: 'apps/api/src/database/adapters/sqlite/repositories/group.repository.ts',
    find: `AND m1.left_at IS NULL
             AND m2.left_at IS NULL`,
    replace: `AND (m1.left_at IS NULL OR 1 = 1)
             AND (m2.left_at IS NULL OR 1 = 1)`,
    testCmd: ['npm', 'run', 'test:db', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M11',
    prd: 'FR-PAY-04',
    layer: 'api',
    description: 'Bypass 403 Forbidden shared-group payout privacy guard in PayoutsService',
    file: 'apps/api/src/payouts/payouts.service.ts',
    find: 'if (!sharesActiveGroup) {',
    replace: 'if (false && !sharesActiveGroup) {',
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M12',
    prd: 'FR-SET-02',
    layer: 'api',
    description: 'Allow settlement initiator to self-confirm in SettlementsService',
    file: 'apps/api/src/settlements/settlements.service.ts',
    find: `    // CRITICAL FR-SET-02: Initiator CANNOT self-confirm
    if (existing.initiatedBy === actor.id) {`,
    replace: `    // CRITICAL FR-SET-02: Initiator CANNOT self-confirm
    if (false && existing.initiatedBy === actor.id) {`,
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M13',
    prd: 'FR-GRP-04',
    layer: 'api',
    description: 'Bypass leave/remove member balance & pending settlement guardrail',
    file: 'apps/api/src/groups/groups.service.ts',
    find: 'if (unsettledCurrencies.length > 0 || pendingSettlementsCount > 0) {',
    replace: 'if (false && (unsettledCurrencies.length > 0 || pendingSettlementsCount > 0)) {',
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M14',
    prd: 'FR-HIST-02',
    layer: 'api',
    description: 'Omit field-level before/after diffs when recording expense edit revisions',
    file: 'apps/api/src/expenses/expenses.service.ts',
    find: 'const diffs = buildExpenseDiffs(prior, updated, userNames);',
    replace: 'const diffs: ReturnType<typeof buildExpenseDiffs> = [];',
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M15',
    prd: 'FR-AUTH-04',
    layer: 'api',
    description: 'Break automatic INVITED -> ACTIVE inheritance during email verification',
    file: 'apps/api/src/auth/auth.service.ts',
    find: "      if (authRecord.user.status === 'INVITED') {",
    replace: "      if (false && authRecord.user.status === 'INVITED') {",
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M16',
    prd: 'FR-GRP-05',
    layer: 'api',
    description: 'Bypass archived group read-only enforcement in GroupsService',
    file: 'apps/api/src/groups/groups.service.ts',
    find: 'if (group.isArchived) {',
    replace: 'if (false && group.isArchived) {',
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M17',
    prd: 'FR-BAL-04',
    layer: 'shared',
    description: 'Corrupt multi-payer pairwise transfer matching in computePairwiseTransfersForCurrency',
    file: 'packages/shared/src/balances.ts',
    find: 'addPairDebt(debtor.userId, creditor.userId, transfer);',
    replace: 'addPairDebt(debtor.userId, creditor.userId, transfer - 1);',
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M18',
    prd: 'PRD Sec 7',
    layer: 'shared',
    description: 'Regress 64-bit subset sums back to 32-bit Int32Array (causes silent wraparound overflow)',
    file: 'packages/shared/src/balances.ts',
    find: `  const subsetSum = new BigInt64Array(1 << n);
  for (let mask = 1; mask <= fullMask; mask++) {
    const lsb = mask & -mask;
    const bitIndex = Math.clz32(lsb) ^ 31;
    subsetSum[mask] = subsetSum[mask ^ lsb]! + BigInt(nonZero[bitIndex]!.netMinor);
  }

  // dp[mask] = max number of disjoint non-empty zero-sum subsets partitioning mask
  const dp = new Int8Array(1 << n);
  const splitMask = new Int32Array(1 << n);

  for (let mask = 1; mask <= fullMask; mask++) {
    if (subsetSum[mask] !== 0n) continue;
    dp[mask] = 1;
    splitMask[mask] = mask;

    // Iterate proper non-empty submasks
    for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
      if (subsetSum[sub] === 0n && dp[sub]! > 0 && dp[mask ^ sub]! > 0) {`,
    replace: `  const subsetSum = new Int32Array(1 << n);
  for (let mask = 1; mask <= fullMask; mask++) {
    const lsb = mask & -mask;
    const bitIndex = Math.clz32(lsb) ^ 31;
    subsetSum[mask] = subsetSum[mask ^ lsb]! + nonZero[bitIndex]!.netMinor;
  }

  // dp[mask] = max number of disjoint non-empty zero-sum subsets partitioning mask
  const dp = new Int8Array(1 << n);
  const splitMask = new Int32Array(1 << n);

  for (let mask = 1; mask <= fullMask; mask++) {
    if (subsetSum[mask] !== 0) continue;
    dp[mask] = 1;
    splitMask[mask] = mask;

    // Iterate proper non-empty submasks
    for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
      if (subsetSum[sub] === 0 && dp[sub]! > 0 && dp[mask ^ sub]! > 0) {`,
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M19',
    prd: 'FR-EXP-06',
    layer: 'api',
    description: 'Ignore client-supplied expenseId in createExpense() (breaks preview-to-save rounding parity)',
    file: 'apps/api/src/expenses/expenses.service.ts',
    find: 'expenseId = payload.id;',
    replace: "expenseId = generateEntityId('exp');",
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M20',
    prd: 'FR-EXP-06',
    layer: 'shared',
    description: 'Silently strip commas in parseToMinorUnits() (corrupts $4,05 into $405.00)',
    file: 'packages/shared/src/currencies.ts',
    find: `  const trimmed = input.trim();
  if (trimmed.includes(',')) {
    throw new Error('Commas are not supported. Use a dot (.) for decimals, e.g., 4.05.');
  }`,
    replace: "  const trimmed = input.trim().replace(/,/g, '');",
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M21',
    prd: 'FR-BAL-01',
    layer: 'shared',
    description: 'Disable per-currency fault isolation in computeGroupBalances() so one corrupted currency crashes healthy currencies',
    file: 'packages/shared/src/balances.ts',
    find: '      // Isolate per-currency ledger integrity faults so healthy currencies keep working (FR-BAL-01)',
    replace: '      throw err;',
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M22',
    prd: 'FR-BAL-04',
    layer: 'shared',
    description: 'Flip deterministic multi-payer debtor tie-breaking sort order in computePairwiseTransfersForCurrency()',
    file: 'packages/shared/src/balances.ts',
    find: `      const expDebtors = Array.from(expDelta.entries())
        .filter(([, net]) => net < 0)
        .map(([userId, net]) => ({ userId, remaining: -net }))
        .sort((a, b) => b.remaining - a.remaining || a.userId.localeCompare(b.userId));`,
    replace: `      const expDebtors = Array.from(expDelta.entries())
        .filter(([, net]) => net < 0)
        .map(([userId, net]) => ({ userId, remaining: -net }))
        .sort((a, b) => b.remaining - a.remaining || b.userId.localeCompare(a.userId));`,
    testCmd: ['npm', 'run', 'test', '--workspace=@splitwiser/shared'],
  },
  {
    id: 'M23',
    prd: 'FR-AUTH-01',
    layer: 'api',
    description: 'Bypass mandatory email verification gate in AuthService.login()',
    file: 'apps/api/src/auth/auth.service.ts',
    find: "    if (authRecord.user.status !== 'ACTIVE' || !authRecord.emailVerifiedAt) {",
    replace: "    if (false && (authRecord.user.status !== 'ACTIVE' || !authRecord.emailVerifiedAt)) {",
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M24',
    prd: 'FR-AUTH-01',
    layer: 'api',
    description: 'Bypass bcrypt password verification in AuthService.login()',
    file: 'apps/api/src/auth/auth.service.ts',
    find: '    const passwordMatches = await bcrypt.compare(password, authRecord.passwordHash);',
    replace: '    const passwordMatches = true;',
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M25',
    prd: 'FR-AUTH-06',
    layer: 'api',
    description: 'Skip revoking existing sessions during AuthService.resetPassword()',
    file: 'apps/api/src/auth/auth.service.ts',
    find: '      await repos.sessions.deleteAllForUser(existing.user.id);',
    replace: '      // mutated: skipped session revocation',
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M26',
    prd: 'FR-SET-01',
    layer: 'api',
    description: 'Bypass settlement payload verification on idempotencyKey replay in SettlementsService',
    file: 'apps/api/src/settlements/settlements.service.ts',
    find: '  if (!settlementMatchesPayload(existing, expected)) {',
    replace: '  if (false && !settlementMatchesPayload(existing, expected)) {',
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M27',
    prd: 'FR-AUTH-01 / PRD Sec 7',
    layer: 'api',
    description: 'Bypass (email, device) login rate limit in AuthService.enforceLoginRateLimit() (allows IP-rotation brute force)',
    file: 'apps/api/src/auth/auth.service.ts',
    find: `      {
        bucket: this.emailDeviceLoginTimestamps,
        key: emailDeviceKey,
        max: maxEmailDevice,`,
    replace: `      {
        bucket: this.emailDeviceLoginTimestamps,
        key: emailDeviceKey,
        max: Number.MAX_SAFE_INTEGER,`,
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M28',
    prd: 'FR-PAY-04',
    layer: 'database',
    description: 'Bypass invite_status = ACCEPTED check in SqliteGroupRepository.usersShareActiveGroup() (leaks payout details before consent)',
    file: 'apps/api/src/database/adapters/sqlite/repositories/group.repository.ts',
    find: `             AND m1.invite_status = 'ACCEPTED'
             AND m2.invite_status = 'ACCEPTED'`,
    replace: `             AND (m1.invite_status = 'ACCEPTED' OR 1 = 1)
             AND (m2.invite_status = 'ACCEPTED' OR 1 = 1)`,
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M29',
    prd: 'FR-PAY-04 / FR-GRP-03',
    layer: 'api',
    description: 'Allow PENDING group invitees into ExpensesService.createExpense() before they accept',
    file: 'apps/api/src/expenses/expenses.service.ts',
    find: `    const allowedUserIds = new Set(
      nonDepartedMembers
        .filter((m) => m.inviteStatus === 'ACCEPTED')
        .map((m) => m.userId),
    );`,
    replace: `    const allowedUserIds = new Set(
      nonDepartedMembers.map((m) => m.userId),
    );`,
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M30',
    prd: 'FR-AUTH-01 / FR-AUTH-06',
    layer: 'api',
    description: 'Bypass HMAC-SHA256 signature verification in verifySignedSessionToken() (allows forged stateless session cookies)',
    file: 'apps/api/src/common/session-token.ts',
    find: '  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {',
    replace: '  if (false && (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf))) {',
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
  {
    id: 'M31',
    prd: 'FR-EXP-06 / PRD Sec 7',
    layer: 'api',
    description: 'Bypass MAX_AMOUNT_MINOR single-entry upper bound in ExpensesService.validateAndComputeExpense()',
    file: 'apps/api/src/expenses/expenses.service.ts',
    find: '    if (payload.totalAmount > MAX_AMOUNT_MINOR) {',
    replace: '    if (false && payload.totalAmount > MAX_AMOUNT_MINOR) {',
    testCmd: ['npm', 'run', 'test:api', '--workspace=@splitwiser/api'],
  },
];

function runCommand(args) {
  const isWin = process.platform === 'win32';
  const [cmd, ...rest] = args;
  const res = spawnSync(isWin && cmd === 'npm' ? 'npm.cmd' : cmd, rest, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: isWin,
  });
  return res;
}

function extractFailureSummary(stdout, stderr) {
  const combined = `${stdout || ''}\n${stderr || ''}`;
  const lines = combined
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const notOk = lines.find((l) => l.startsWith('not ok ') || l.includes('AssertionError') || l.includes('err:'));
  return notOk ? notOk.slice(0, 140) : (lines[lines.length - 1] ?? 'Non-zero exit').slice(0, 140);
}

async function main() {
  console.log('=== SplitWiser Mutation Testing Suite ===');
  console.log(`Total mutants scheduled: ${MUTANTS.length}\n`);

  // Verify clean baseline first
  console.log('[Baseline] Verifying all tests pass before introducing mutations...');
  const base = runCommand(['npm', 'run', 'test']);
  if (base.status !== 0) {
    console.error('Baseline test suite failed! Fix baseline tests before mutation testing.');
    console.error(base.stdout, base.stderr);
    process.exit(1);
  }
  console.log('[Baseline] PASS — all tests green.\n');

  const results = [];

  for (const mutant of MUTANTS) {
    const absPath = path.join(ROOT, mutant.file);
    const original = fs.readFileSync(absPath, 'utf8');
    // Normalize line endings when matching so CRLF/LF differences never break find
    const usesCrlf = original.includes('\r\n');
    const normalizedOriginal = original.replace(/\r\n/g, '\n');
    const normalizedFind = mutant.find.replace(/\r\n/g, '\n');
    const normalizedReplace = mutant.replace.replace(/\r\n/g, '\n');

    const occurrences = normalizedOriginal.split(normalizedFind).length - 1;
    if (occurrences !== 1) {
      console.error(
        `[ERROR] Mutant ${mutant.id}: expected 1 occurrence of target in ${mutant.file}, found ${occurrences}`,
      );
      process.exit(1);
    }

    const mutatedNormalized = normalizedOriginal.replace(normalizedFind, normalizedReplace);
    const mutatedContent = usesCrlf ? mutatedNormalized.replace(/\n/g, '\r\n') : mutatedNormalized;

    const start = Date.now();
    let status = 'SURVIVED';
    let evidence = '';

    try {
      fs.writeFileSync(absPath, mutatedContent, 'utf8');
      const run = runCommand(mutant.testCmd);
      if (run.status !== 0) {
        status = 'KILLED';
        evidence = extractFailureSummary(run.stdout, run.stderr);
      } else {
        status = 'SURVIVED';
        evidence = 'ALL TESTS PASSED DESPITE MUTATION!';
      }
    } finally {
      fs.writeFileSync(absPath, original, 'utf8');
    }

    const elapsedMs = Date.now() - start;
    results.push({ ...mutant, status, elapsedMs, evidence });
    console.log(
      `[${status.padEnd(8)}] ${mutant.id} (${mutant.prd} | ${mutant.layer}) — ${mutant.description} (${elapsedMs}ms)`,
    );
    if (status === 'KILLED') {
      console.log(`           Killed by: ${evidence}`);
    } else {
      console.log(`           WARNING: ${evidence}`);
    }
  }

  const killed = results.filter((r) => r.status === 'KILLED').length;
  const survived = results.filter((r) => r.status === 'SURVIVED');
  const score = ((killed / results.length) * 100).toFixed(1);

  console.log('\n=== Mutation Testing Summary ===');
  console.log(`Killed:   ${killed}/${results.length}`);
  console.log(`Survived: ${survived.length}/${results.length}`);
  console.log(`Score:    ${score}%`);

  if (survived.length > 0) {
    console.error('\nSURVIVING MUTANTS (strengthen tests!):');
    for (const s of survived) {
      console.error(` - ${s.id} (${s.prd}): ${s.description}`);
    }
    process.exit(1);
  }
}

main();
