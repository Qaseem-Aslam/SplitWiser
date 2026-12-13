import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import {
  computeExpenseSplits,
  generateExpenseId,
  type ApiErrorPayload,
  type CurrencyBalanceBreakdown,
  type DevEmailMessage,
  type Expense,
  type ExpenseRevision,
  type Group,
  type GroupInvitation,
  type GroupMember,
  type GroupSummary,
  type PayoutMethod,
  type Settlement,
  type User,
} from '@splitwiser/shared';
import { createApp } from '../src/app.factory.js';
import { hashToken, SESSION_COOKIE_NAME } from '../src/common/constants.js';
import { clearRevokedSessionTokensForTest } from '../src/common/session-token.js';
import {
  DATABASE_PROVIDER,
  DEMO_USER_PASSWORD,
  type IDatabaseProvider,
} from '../src/database/index.js';

/**
 * Lightweight stateful HTTP client with per-user cookie jar for real E2E tests.
 */
class HttpClient {
  private readonly cookies = new Map<string, string>();

  constructor(private readonly baseUrl: string) {}

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<{ status: number; data: T; headers: Headers }> {
    const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
    if (this.cookies.size > 0) {
      headers.cookie = Array.from(this.cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const setCookies = res.headers.getSetCookie?.() ?? [];
    for (const raw of setCookies) {
      const firstPart = raw.split(';')[0] ?? '';
      const eqIdx = firstPart.indexOf('=');
      if (eqIdx > 0) {
        const name = firstPart.slice(0, eqIdx).trim();
        const val = firstPart.slice(eqIdx + 1).trim();
        if (val === '' || raw.toLowerCase().includes('max-age=0')) {
          this.cookies.delete(name);
        } else {
          this.cookies.set(name, val);
        }
      }
    }

    const text = await res.text();
    const data = (text ? JSON.parse(text) : null) as T;
    return { status: res.status, data, headers: res.headers };
  }

  get<T = unknown>(path: string) {
    return this.request<T>('GET', path);
  }

  post<T = unknown>(path: string, body?: unknown, extraHeaders?: Record<string, string>) {
    return this.request<T>('POST', path, body, extraHeaders);
  }

  patch<T = unknown>(path: string, body?: unknown) {
    return this.request<T>('PATCH', path, body);
  }

  delete<T = unknown>(path: string, body?: unknown) {
    return this.request<T>('DELETE', path, body);
  }

  getCookie(name: string): string | undefined {
    return this.cookies.get(name);
  }

  setCookie(name: string, value: string): void {
    this.cookies.set(name, value);
  }
}

async function registerAndVerify(
  client: HttpClient,
  email: string,
  displayName?: string,
  password = 'Password123!',
): Promise<{ user: User; isNewUser: boolean }> {
  const regRes = await client.post<{ requiresVerification: true; email: string }>(
    '/api/auth/register',
    {
      email,
      password,
      ...(displayName ? { displayName } : {}),
    },
  );
  assert.equal(regRes.status, 201, `Expected 201 registering ${email}`);
  assert.equal(regRes.data.requiresVerification, true);

  const inboxRes = await client.get<{ messages: DevEmailMessage[] }>(
    `/api/dev/inbox?email=${encodeURIComponent(regRes.data.email)}`,
  );
  assert.equal(inboxRes.status, 200);
  const latest = inboxRes.data.messages[0];
  assert.ok(latest?.token, `Expected email verification token in dev inbox for ${email}`);

  const verifyRes = await client.post<{ verified: true; user: User; isNewUser: boolean }>(
    '/api/auth/verify-email',
    { token: latest.token },
  );
  assert.equal(verifyRes.status, 200, `Expected 200 verifying email for ${email}`);
  assert.equal(verifyRes.data.verified, true);

  return { user: verifyRes.data.user, isNewUser: verifyRes.data.isNewUser };
}

async function acceptGroupInvite(client: HttpClient, groupId: string): Promise<void> {
  const res = await client.post(`/api/groups/${groupId}/invitations/accept`);
  assert.equal(res.status, 200, `Expected 200 accepting invite for group ${groupId}`);
}

describe('SplitWiser NestJS REST API — End-to-End Integration Suite', () => {
  let app: INestApplication;
  let baseUrl: string;
  let db: IDatabaseProvider;

  before(async () => {
    process.env.NODE_ENV = 'test';
    app = await createApp({
      dbConfig: { driver: 'sqlite', sqlitePath: ':memory:', autoMigrate: true },
      seedDemo: false,
      silent: true,
    });
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    db = app.get<IDatabaseProvider>(DATABASE_PROVIDER);
  });

  after(async () => {
    await app.close();
  });

  it('exposes /api/health, /api/currencies, and guards protected routes with 401', async () => {
    const anon = new HttpClient(baseUrl);

    const health = await anon.get<{ status: string; driver: string }>('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    assert.equal(health.data.driver, 'sqlite');

    const currencies = await anon.get<{ currencies: Array<{ code: string; exponent: number }> }>(
      '/api/currencies',
    );
    assert.equal(currencies.status, 200);
    assert.ok(currencies.data.currencies.some((c) => c.code === 'USD' && c.exponent === 2));
    assert.ok(currencies.data.currencies.some((c) => c.code === 'JPY' && c.exponent === 0));
    assert.ok(currencies.data.currencies.some((c) => c.code === 'KWD' && c.exponent === 3));

    const me = await anon.get<ApiErrorPayload>('/api/auth/me');
    assert.equal(me.status, 401);
    assert.equal(me.data.error.code, 'UNAUTHORIZED');
    assert.notEqual(me.data.error.message, 'App Http Exception');
    assert.ok(me.data.error.message.includes('sign in'));
    assert.equal(me.data.error.message, 'Authentication required. Please sign in.');
  });

  it('enforces email+password bcrypt auth, mandatory email verification gate, zero passwordHash exposure, and single-use / expired verification tokens', async () => {
    const mayaClient = new HttpClient(baseUrl);
    const password = 'MayaSecretPassword!99';

    // 1. Register with mixed-case email -> creates unverified account, issues NO session cookie
    const regRes = await mayaClient.post<{ requiresVerification: true; email: string }>(
      '/api/auth/register',
      {
        email: '  Maya.Lin@Example.COM  ',
        password,
        displayName: 'Maya Lin',
      },
    );
    assert.equal(regRes.status, 201);
    assert.equal(regRes.data.requiresVerification, true);
    assert.equal(regRes.data.email, 'maya.lin@example.com');

    // No session cookie granted on registration
    assert.equal((await mayaClient.get('/api/groups')).status, 401);
    assert.equal((await mayaClient.get('/api/auth/me')).status, 401);

    // DB stores real bcrypt hash ($2a$/$2b$) and emailVerifiedAt is null until verified
    const authBeforeVerify = await db.repos.users.findAuthByEmail('maya.lin@example.com');
    assert.ok(authBeforeVerify?.passwordHash, 'Expected bcrypt passwordHash in DB');
    assert.match(authBeforeVerify.passwordHash, /^\$2[ab]\$10\$/);
    assert.equal(authBeforeVerify.user.status, 'INVITED');
    assert.equal(authBeforeVerify.emailVerifiedAt, null);

    // 2. Login with correct password BEFORE verifying email MUST fail with 403 EMAIL_NOT_VERIFIED (no session!)
    const unverifiedLogin = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/login',
      { email: 'MAYA.LIN@EXAMPLE.COM', password },
    );
    assert.equal(unverifiedLogin.status, 403);
    assert.equal(unverifiedLogin.data.error.code, 'EMAIL_NOT_VERIFIED');
    assert.deepEqual(unverifiedLogin.data.error.details, { email: 'maya.lin@example.com' });

    // Wrong password returns 401 INVALID_CREDENTIALS
    const badPwLogin = await new HttpClient(baseUrl).post<ApiErrorPayload>('/api/auth/login', {
      email: 'maya.lin@example.com',
      password: 'WrongPassword123',
    });
    assert.equal(badPwLogin.status, 401);
    assert.equal(badPwLogin.data.error.code, 'INVALID_CREDENTIALS');

    // 3. Verify email via token from Dev Inbox -> activates account & establishes session
    const inboxRes = await mayaClient.get<{ messages: DevEmailMessage[] }>(
      '/api/dev/inbox?email=maya.lin@example.com',
    );
    const verifyToken = inboxRes.data.messages[0]?.token;
    assert.ok(verifyToken, 'Expected verification token in Dev Inbox');
    assert.ok(inboxRes.data.messages[0]?.actionUrl?.includes('?verifyToken='));

    const verifyRes = await mayaClient.post<{
      verified: true;
      user: User;
      isNewUser: boolean;
    }>('/api/auth/verify-email', { token: verifyToken });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.data.verified, true);
    assert.equal(verifyRes.data.user.email, 'maya.lin@example.com');
    assert.equal(verifyRes.data.user.status, 'ACTIVE');
    assert.equal(verifyRes.data.isNewUser, true);
    // Ensure passwordHash is NEVER leaked in API JSON
    assert.equal('passwordHash' in (verifyRes.data.user as unknown as Record<string, unknown>), false);

    // Duplicate registration for active email fails with 409 EMAIL_ALREADY_REGISTERED
    const dupReg = await new HttpClient(baseUrl).post<ApiErrorPayload>('/api/auth/register', {
      email: 'maya.lin@example.com',
      password: 'AnotherPassword123',
    });
    assert.equal(dupReg.status, 409);
    assert.equal(dupReg.data.error.code, 'EMAIL_ALREADY_REGISTERED');

    // 4. Replaying used verification token fails cleanly
    const replayRes = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/verify-email',
      { token: verifyToken },
    );
    assert.equal(replayRes.status, 400);
    assert.equal(replayRes.data.error.code, 'VERIFICATION_TOKEN_USED');

    // 5. Cross-browser login with canonical email + password succeeds in a brand-new HttpClient
    const secondBrowser = new HttpClient(baseUrl);
    const loginRes = await secondBrowser.post<{ user: User }>('/api/auth/login', {
      email: '  MAYA.LIN@example.com ',
      password,
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.data.user.id, verifyRes.data.user.id);
    assert.equal('passwordHash' in (loginRes.data.user as unknown as Record<string, unknown>), false);

    const meRes = await secondBrowser.get<{ user: User }>('/api/auth/me');
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.email, 'maya.lin@example.com');
    assert.equal('passwordHash' in (meRes.data.user as unknown as Record<string, unknown>), false);

    // 6. Expired verification token returns VERIFICATION_TOKEN_EXPIRED with email
    const expiredVerifyRaw = 'expired_verify_token_1234567890abcdef';
    await db.repos.magicLinks.create({
      tokenHash: hashToken(expiredVerifyRaw),
      email: 'expired.verify@example.com',
      purpose: 'EMAIL_VERIFICATION',
      expiresAt: '2020-01-01T00:00:00.000Z',
    });
    const expiredRes = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/verify-email',
      { token: expiredVerifyRaw },
    );
    assert.equal(expiredRes.status, 400);
    assert.equal(expiredRes.data.error.code, 'VERIFICATION_TOKEN_EXPIRED');
    assert.deepEqual(expiredRes.data.error.details, { email: 'expired.verify@example.com' });

    // 7. Resend verification works & rate limits after 5 emails in 15 min (429 RATE_LIMITED)
    const rateClient = new HttpClient(baseUrl);
    const firstReg = await rateClient.post('/api/auth/register', {
      email: 'ratelimit.verify@example.com',
      password: 'Password123!',
    });
    assert.equal(firstReg.status, 201);
    for (let i = 0; i < 4; i++) {
      const r = await rateClient.post('/api/auth/resend-verification', {
        email: 'ratelimit.verify@example.com',
      });
      assert.equal(r.status, 200);
    }
    const blockedRate = await rateClient.post<ApiErrorPayload>(
      '/api/auth/resend-verification',
      { email: 'ratelimit.verify@example.com' },
    );
    assert.equal(blockedRate.status, 429);
    assert.equal(blockedRate.data.error.code, 'RATE_LIMITED');

    // Logout destroys session cleanly
    const logoutRes = await secondBrowser.post('/api/auth/logout');
    assert.equal(logoutRes.status, 200);
    assert.equal((await secondBrowser.get('/api/auth/me')).status, 401);
  });

  it('supports zero-leakage INVITED -> ACTIVE inheritance via both register+verify-email and accept-invite with password', async () => {
    const mayaClient = new HttpClient(baseUrl);
    const omarClient = new HttpClient(baseUrl);

    const maya = (await registerAndVerify(mayaClient, 'inherit.maya@example.com', 'Maya')).user;
    const omar = (await registerAndVerify(omarClient, 'inherit.omar@example.com', 'Omar')).user;

    // 1. Maya creates Group A inviting Sam (unregistered INVITED) with mixed case
    const groupARes = await mayaClient.post<{ group: Group; members: GroupMember[] }>(
      '/api/groups',
      {
        name: 'Lisbon Trip',
        defaultCurrency: 'EUR',
        initialMembers: [
          { email: '  Sam.K@Example.COM ', displayName: 'Sam' },
          { email: 'zara.invite@example.com', displayName: 'Zara' },
        ],
      },
    );
    assert.equal(groupARes.status, 201);
    const groupA = groupARes.data.group;
    const samInA = groupARes.data.members.find((m) => m.email === 'sam.k@example.com')!;
    const zaraInA = groupARes.data.members.find((m) => m.email === 'zara.invite@example.com')!;
    assert.equal(samInA.status, 'INVITED');
    assert.equal(zaraInA.status, 'INVITED');

    // Maya logs €30.00 expense split equally with INVITED Sam
    const expARes = await mayaClient.post<{ expense: Expense }>(
      `/api/groups/${groupA.id}/expenses`,
      {
        title: 'Airport Shuttle',
        totalAmount: 3000,
        currencyCode: 'EUR',
        expenseDate: '2026-04-01',
        splitMode: 'EQUAL',
        payers: [{ userId: maya.id, amountPaid: 3000 }],
        participants: [{ userId: maya.id }, { userId: samInA.userId }],
      },
    );
    assert.equal(expARes.status, 201);

    // 2. Omar creates Group B and invites the SAME sam.k@example.com — zero cross-group leakage
    const groupBRes = await omarClient.post<{ group: Group; members: GroupMember[] }>(
      '/api/groups',
      {
        name: 'Weekend Cabin',
        defaultCurrency: 'USD',
        initialMembers: [{ email: 'sam.k@example.com' }],
      },
    );
    assert.equal(groupBRes.status, 201);
    const groupB = groupBRes.data.group;
    const samInB = groupBRes.data.members.find((m) => m.email === 'sam.k@example.com')!;
    assert.equal(samInB.userId, samInA.userId, 'Must link the exact same canonical INVITED user');

    // Omar cannot access Group A; Maya cannot access Group B
    assert.equal((await omarClient.get(`/api/groups/${groupA.id}`)).status, 403);
    assert.equal((await mayaClient.get(`/api/groups/${groupB.id}`)).status, 403);

    // Omar logs $40.00 USD expense with INVITED Sam
    const expBRes = await omarClient.post<{ expense: Expense }>(
      `/api/groups/${groupB.id}/expenses`,
      {
        title: 'Cabin Groceries',
        totalAmount: 4000,
        currencyCode: 'USD',
        expenseDate: '2026-04-02',
        splitMode: 'EQUAL',
        payers: [{ userId: omar.id, amountPaid: 4000 }],
        participants: [{ userId: omar.id }, { userId: samInB.userId }],
      },
    );
    assert.equal(expBRes.status, 201);

    // 3. Flow A: Unverified signup for Sam's INVITED email CANNOT access groups until email verified!
    const samClient = new HttpClient(baseUrl);
    const samReg = await samClient.post<{ requiresVerification: true; email: string }>(
      '/api/auth/register',
      {
        email: 'SAM.K@EXAMPLE.COM',
        password: 'SamPassword123!',
        displayName: 'Sam Khan',
      },
    );
    assert.equal(samReg.status, 201);
    assert.equal(samReg.data.requiresVerification, true);

    const samBlockedLogin = await samClient.post<ApiErrorPayload>('/api/auth/login', {
      email: 'sam.k@example.com',
      password: 'SamPassword123!',
    });
    assert.equal(samBlockedLogin.status, 403);
    assert.equal(samBlockedLogin.data.error.code, 'EMAIL_NOT_VERIFIED');
    assert.equal((await samClient.get('/api/groups')).status, 401);

    // Once Sam verifies email -> transitions INVITED -> ACTIVE & auto-inherits BOTH groups!
    const samInbox = await samClient.get<{ messages: DevEmailMessage[] }>(
      '/api/dev/inbox?email=sam.k@example.com',
    );
    const samVerifyToken = samInbox.data.messages.find((m) =>
      m.actionUrl?.includes('?verifyToken='),
    )?.token;
    assert.ok(samVerifyToken, 'Expected verifyToken email for Sam');

    const samVerify = await samClient.post<{ verified: true; user: User; isNewUser: boolean }>(
      '/api/auth/verify-email',
      { token: samVerifyToken },
    );
    assert.equal(samVerify.status, 200);
    assert.equal(samVerify.data.user.id, samInA.userId);
    assert.equal(samVerify.data.user.status, 'ACTIVE');
    assert.equal(samVerify.data.isNewUser, true);

    const samGroups = await samClient.get<{ groups: GroupSummary[] }>('/api/groups');
    assert.equal(samGroups.status, 200);
    assert.equal(samGroups.data.groups.length, 2);
    assert.deepEqual(
      samGroups.data.groups.find((g) => g.id === groupA.id)!.myBalances,
      [{ currencyCode: 'EUR', netMinor: -1500 }],
    );
    assert.deepEqual(
      samGroups.data.groups.find((g) => g.id === groupB.id)!.myBalances,
      [{ currencyCode: 'USD', netMinor: -2000 }],
    );

    // 4. Flow B: Zara accepts her group invite via /invite-preview + /accept-invite with password
    const zaraInbox = await mayaClient.get<{ messages: DevEmailMessage[] }>(
      '/api/dev/inbox?email=zara.invite@example.com',
    );
    const zaraInviteMsg = zaraInbox.data.messages.find((m) =>
      m.actionUrl?.includes('?inviteToken='),
    );
    assert.ok(zaraInviteMsg?.token, 'Expected inviteToken link for Zara');

    const zaraClient = new HttpClient(baseUrl);
    const previewRes = await zaraClient.get<{
      email: string;
      displayName: string;
      groupName: string;
      groupId: string;
      alreadyActive: boolean;
    }>(`/api/auth/invite-preview?token=${encodeURIComponent(zaraInviteMsg.token)}`);
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.data.email, 'zara.invite@example.com');
    assert.equal(previewRes.data.displayName, 'Zara');
    assert.equal(previewRes.data.groupName, 'Lisbon Trip');
    assert.equal(previewRes.data.groupId, groupA.id);
    assert.equal(previewRes.data.alreadyActive, false);

    const acceptRes = await zaraClient.post<{
      user: User;
      isNewUser: boolean;
      groupId?: string;
    }>('/api/auth/accept-invite', {
      token: zaraInviteMsg.token,
      password: 'ZaraPassword123!',
      displayName: 'Zara Malik',
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.user.id, zaraInA.userId);
    assert.equal(acceptRes.data.user.status, 'ACTIVE');
    assert.equal(acceptRes.data.user.displayName, 'Zara Malik');
    assert.equal(acceptRes.data.groupId, groupA.id);

    // Zara can immediately access Group A AND log in with her new password in another browser
    assert.equal((await zaraClient.get(`/api/groups/${groupA.id}`)).status, 200);
    const zaraBrowser2 = new HttpClient(baseUrl);
    const zaraLogin2 = await zaraBrowser2.post<{ user: User }>('/api/auth/login', {
      email: 'zara.invite@example.com',
      password: 'ZaraPassword123!',
    });
    assert.equal(zaraLogin2.status, 200);
    assert.equal(zaraLogin2.data.user.id, zaraInA.userId);
  });

  it('supports forgot-password (zero enumeration), reset-password with full session revocation, and login rate limiting', async () => {
    const browser1 = new HttpClient(baseUrl);
    const browser2 = new HttpClient(baseUrl);
    const oldPassword = 'OldPassword123!';
    const newPassword = 'NewPassword456!';

    const { user } = await registerAndVerify(
      browser1,
      'reset.user@example.com',
      'Reset User',
      oldPassword,
    );

    // Establish a second active session in browser2
    const login2 = await browser2.post<{ user: User }>('/api/auth/login', {
      email: user.email,
      password: oldPassword,
    });
    assert.equal(login2.status, 200);

    // Forgot password on unknown email returns 200 { sent: true } without sending any email (zero enumeration)
    await browser1.delete('/api/dev/inbox');
    const unknownForgot = await new HttpClient(baseUrl).post<{ sent: true; email: string }>(
      '/api/auth/forgot-password',
      { email: 'nonexistent.person@example.com' },
    );
    assert.equal(unknownForgot.status, 200);
    assert.equal(unknownForgot.data.sent, true);
    const unknownInbox = await browser1.get<{ messages: DevEmailMessage[] }>(
      '/api/dev/inbox?email=nonexistent.person@example.com',
    );
    assert.equal(unknownInbox.data.messages.length, 0);

    // Forgot password on existing user sends 15m reset link
    const forgotRes = await new HttpClient(baseUrl).post<{ sent: true; email: string }>(
      '/api/auth/forgot-password',
      { email: 'RESET.USER@EXAMPLE.COM' },
    );
    assert.equal(forgotRes.status, 200);

    const resetInbox = await browser1.get<{ messages: DevEmailMessage[] }>(
      '/api/dev/inbox?email=reset.user@example.com',
    );
    const resetToken = resetInbox.data.messages[0]?.token;
    assert.ok(resetToken, 'Expected password reset token in Dev Inbox');
    assert.ok(resetInbox.data.messages[0]?.actionUrl?.includes('?resetToken='));

    // Reset password -> revokes ALL existing sessions!
    const resetRes = await new HttpClient(baseUrl).post<{ reset: true; email: string }>(
      '/api/auth/reset-password',
      { token: resetToken, newPassword },
    );
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.data.reset, true);

    // Both browser1 and browser2 sessions MUST be immediately revoked (401)
    assert.equal((await browser1.get('/api/auth/me')).status, 401);
    assert.equal((await browser2.get('/api/auth/me')).status, 401);

    // Replaying reset token fails (400 RESET_TOKEN_USED)
    const replayReset = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/reset-password',
      { token: resetToken, newPassword: 'AnotherPassword789!' },
    );
    assert.equal(replayReset.status, 400);
    assert.equal(replayReset.data.error.code, 'RESET_TOKEN_USED');

    // Expired reset token returns 400 RESET_TOKEN_EXPIRED with details.email
    const expiredResetRaw = 'expired_reset_token_1234567890abcdef';
    await db.repos.magicLinks.create({
      tokenHash: hashToken(expiredResetRaw),
      email: 'reset.user@example.com',
      purpose: 'PASSWORD_RESET',
      expiresAt: '2020-01-01T00:00:00.000Z',
    });
    const expiredReset = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/reset-password',
      { token: expiredResetRaw, newPassword: 'AnotherPassword789!' },
    );
    assert.equal(expiredReset.status, 400);
    assert.equal(expiredReset.data.error.code, 'RESET_TOKEN_EXPIRED');
    assert.deepEqual(expiredReset.data.error.details, { email: 'reset.user@example.com' });

    // Old password fails (401 INVALID_CREDENTIALS); new password succeeds (200)
    const oldPwRes = await new HttpClient(baseUrl).post<ApiErrorPayload>('/api/auth/login', {
      email: user.email,
      password: oldPassword,
    });
    assert.equal(oldPwRes.status, 401);
    assert.equal(oldPwRes.data.error.code, 'INVALID_CREDENTIALS');

    const newPwClient = new HttpClient(baseUrl);
    const newPwRes = await newPwClient.post<{ user: User }>('/api/auth/login', {
      email: user.email,
      password: newPassword,
    });
    assert.equal(newPwRes.status, 200);
    assert.equal(newPwRes.data.user.id, user.id);

    // Anti-enumeration check: non-existent email hits the exact same 429 threshold on 6th request as existing emails
    const nonExistentEmail = 'ghost.ratelimit@example.com';
    for (let i = 0; i < 5; i++) {
      const r = await new HttpClient(baseUrl).post<{ sent: true; email: string }>(
        '/api/auth/forgot-password',
        { email: nonExistentEmail },
      );
      assert.equal(r.status, 200);
      assert.equal(r.data.sent, true);
    }
    const ghostInbox = await browser1.get<{ messages: DevEmailMessage[] }>(
      `/api/dev/inbox?email=${encodeURIComponent(nonExistentEmail)}`,
    );
    assert.equal(ghostInbox.data.messages.length, 0);
    const ghostBlocked = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/forgot-password',
      { email: nonExistentEmail },
    );
    assert.equal(ghostBlocked.status, 429);
    assert.equal(ghostBlocked.data.error.code, 'RATE_LIMITED');

    // Multi-dimensional login rate limiting across (email, ip, device):
    // 1. Same (email, ip, device) is blocked on the 11th failed attempt, AND cookie-less request sets sw_device
    const targetEmail = user.email;
    const cookieCheckRes = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/login',
      { email: 'cookie.issue@example.com', password: 'WrongPassword123' },
      { 'x-forwarded-for': '203.0.113.10' },
    );
    assert.equal(cookieCheckRes.status, 401);
    const issuedCookies = cookieCheckRes.headers.getSetCookie?.() ?? [];
    assert.ok(
      issuedCookies.some((c) => c.startsWith('sw_device=') && c.toLowerCase().includes('httponly')),
      'Expected HttpOnly sw_device cookie on cookie-less login attempt',
    );

    const attackerHeaders = {
      'x-forwarded-for': '203.0.113.50',
      'x-device-id': 'attacker-device-001',
    };
    for (let i = 0; i < 10; i++) {
      const r = await new HttpClient(baseUrl).post(
        '/api/auth/login',
        { email: targetEmail, password: 'WrongPassword123' },
        attackerHeaders,
      );
      assert.equal(r.status, 401);
    }
    const comboBlocked = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/login',
      { email: targetEmail, password: 'WrongPassword123' },
      attackerHeaders,
    );
    assert.equal(comboBlocked.status, 429);
    assert.equal(comboBlocked.data.error.code, 'RATE_LIMITED');

    // 2. Legitimate user signing into the SAME email from a DIFFERENT IP and DIFFERENT device is NOT locked out!
    const legitClient = new HttpClient(baseUrl);
    const legitLogin = await legitClient.post<{ user: User }>(
      '/api/auth/login',
      { email: targetEmail, password: newPassword },
      { 'x-forwarded-for': '198.51.100.77', 'x-device-id': 'legit-user-device-99' },
    );
    assert.equal(legitLogin.status, 200);
    assert.equal(legitLogin.data.user.id, user.id);

    // 3. Same (email, ip) rotating x-device-id is blocked after 15 attempts (attempt #16 -> 429)
    const emailIpTarget = 'rotate.device@example.com';
    for (let i = 0; i < 15; i++) {
      const r = await new HttpClient(baseUrl).post(
        '/api/auth/login',
        { email: emailIpTarget, password: 'WrongPassword123' },
        { 'x-forwarded-for': '203.0.113.80', 'x-device-id': `rot-dev-${i}` },
      );
      assert.equal(r.status, 401);
    }
    const emailIpBlocked = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/login',
      { email: emailIpTarget, password: 'WrongPassword123' },
      { 'x-forwarded-for': '203.0.113.80', 'x-device-id': 'rot-dev-15' },
    );
    assert.equal(emailIpBlocked.status, 429);
    assert.equal(emailIpBlocked.data.error.code, 'RATE_LIMITED');

    // 4. Same (email, device) rotating x-forwarded-for IP is blocked after 15 attempts (attempt #16 -> 429)
    const emailDeviceTarget = 'rotate.ip@example.com';
    for (let i = 0; i < 15; i++) {
      const r = await new HttpClient(baseUrl).post(
        '/api/auth/login',
        { email: emailDeviceTarget, password: 'WrongPassword123' },
        { 'x-forwarded-for': `198.51.100.${i + 1}`, 'x-device-id': 'sticky-attacker-dev' },
      );
      assert.equal(r.status, 401);
    }
    const emailDeviceBlocked = await new HttpClient(baseUrl).post<ApiErrorPayload>(
      '/api/auth/login',
      { email: emailDeviceTarget, password: 'WrongPassword123' },
      { 'x-forwarded-for': '198.51.100.99', 'x-device-id': 'sticky-attacker-dev' },
    );
    assert.equal(emailDeviceBlocked.status, 429);
    assert.equal(emailDeviceBlocked.data.error.code, 'RATE_LIMITED');
  });

  it('supports all 4 split modes, penny rounding, multi-payer where payer owes 0, Edit History diffs, 409 optimistic lock conflict, and soft-delete + restore', async () => {
    const saraClient = new HttpClient(baseUrl);
    const bilalClient = new HttpClient(baseUrl);
    const aliceClient = new HttpClient(baseUrl);

    const sara = (await registerAndVerify(saraClient, 'sara.exp@example.com', 'Sara Costa')).user;
    const bilal = (await registerAndVerify(bilalClient, 'bilal.exp@example.com', 'Bilal Ahmad')).user;
    const alice = (await registerAndVerify(aliceClient, 'alice.exp@example.com', 'Alice Wu')).user;

    const grpRes = await saraClient.post<{ group: Group }>('/api/groups', {
      name: 'Euro Roadtrip',
      defaultCurrency: 'EUR',
      initialMembers: [{ email: bilal.email }, { email: alice.email }],
    });
    assert.equal(grpRes.status, 201);
    const groupId = grpRes.data.group.id;
    await acceptGroupInvite(bilalClient, groupId);
    await acceptGroupInvite(aliceClient, groupId);

    // 1. EQUAL split with penny rounding ($10.00 / 3 = 334 + 333 + 333)
    const equalRes = await saraClient.post<{ expense: Expense }>(
      `/api/groups/${groupId}/expenses`,
      {
        title: 'Coffee Round',
        totalAmount: 1000,
        currencyCode: 'USD',
        expenseDate: '2026-04-03',
        splitMode: 'EQUAL',
        payers: [{ userId: sara.id, amountPaid: 1000 }],
        participants: [{ userId: sara.id }, { userId: bilal.id }, { userId: alice.id }],
      },
    );
    assert.equal(equalRes.status, 201);
    const equalAmounts = equalRes.data.expense.splits.map((s) => s.amountOwed).sort((a, b) => a - b);
    assert.deepEqual(equalAmounts, [333, 333, 334]);

    // 2. Multi-payer + EXACT split, then Edit -> Revision #2 diffs -> 409 Conflict on stale expectedVersion
    const dinnerRes = await saraClient.post<{ expense: Expense }>(
      `/api/groups/${groupId}/expenses`,
      {
        title: 'Dinner at Time Out',
        totalAmount: 10000,
        currencyCode: 'EUR',
        expenseDate: '2026-04-03',
        notes: 'Food hall',
        splitMode: 'EXACT',
        payers: [
          { userId: sara.id, amountPaid: 6000 },
          { userId: bilal.id, amountPaid: 4000 },
        ],
        participants: [
          { userId: alice.id, inputValue: 2000 },
          { userId: bilal.id, inputValue: 4500 },
          { userId: sara.id, inputValue: 3500 },
        ],
      },
    );
    assert.equal(dinnerRes.status, 201);
    const dinnerId = dinnerRes.data.expense.id;
    assert.equal(dinnerRes.data.expense.version, 1);

    // Bilal edits v1 -> v2
    const editRes = await bilalClient.patch<{ expense: Expense; revision: ExpenseRevision }>(
      `/api/groups/${groupId}/expenses/${dinnerId}`,
      {
        expectedVersion: 1,
        title: 'Dinner at Time Out',
        totalAmount: 10500,
        currencyCode: 'EUR',
        expenseDate: '2026-04-03',
        notes: 'Food hall + dessert',
        splitMode: 'EXACT',
        payers: [
          { userId: sara.id, amountPaid: 6000 },
          { userId: bilal.id, amountPaid: 4500 },
        ],
        participants: [
          { userId: alice.id, inputValue: 2000 },
          { userId: bilal.id, inputValue: 5000 },
          { userId: sara.id, inputValue: 3500 },
        ],
      },
    );
    assert.equal(editRes.status, 200);
    assert.equal(editRes.data.expense.version, 2);

    // Verify full Edit History on Transaction Details endpoint
    const detailRes = await aliceClient.get<{ expense: Expense; revisions: ExpenseRevision[] }>(
      `/api/groups/${groupId}/expenses/${dinnerId}`,
    );
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.data.revisions.length, 2);
    assert.equal(detailRes.data.revisions[0]!.eventType, 'CREATED');
    assert.equal(detailRes.data.revisions[0]!.actorName, 'Sara Costa');
    assert.equal(detailRes.data.revisions[1]!.eventType, 'UPDATED');
    assert.equal(detailRes.data.revisions[1]!.actorName, 'Bilal Ahmad');

    const diffFields = detailRes.data.revisions[1]!.diffs.map((d) => d.field);
    assert.ok(diffFields.includes('totalAmount'));
    assert.ok(diffFields.includes('payers'));
    assert.ok(diffFields.includes('splits'));
    assert.ok(diffFields.includes('notes'));

    const totalDiff = detailRes.data.revisions[1]!.diffs.find((d) => d.field === 'totalAmount')!;
    assert.equal(totalDiff.before, '€100.00');
    assert.equal(totalDiff.after, '€105.00');

    // Alice tries stale edit with expectedVersion = 1 -> 409 CONFLICT_VERSION with latest expense & lastEditorName!
    const staleRes = await aliceClient.patch<ApiErrorPayload>(
      `/api/groups/${groupId}/expenses/${dinnerId}`,
      {
        expectedVersion: 1,
        title: 'Stale overwrite attempt',
        totalAmount: 10000,
        currencyCode: 'EUR',
        expenseDate: '2026-04-03',
        splitMode: 'EQUAL',
        payers: [{ userId: sara.id, amountPaid: 10000 }],
        participants: [{ userId: sara.id }, { userId: bilal.id }],
      },
    );
    assert.equal(staleRes.status, 409);
    assert.equal(staleRes.data.error.code, 'CONFLICT_VERSION');
    const conflictDetails = staleRes.data.error.details as {
      currentExpense: Expense;
      lastEditorName: string;
    };
    assert.equal(conflictDetails.currentExpense.version, 2);
    assert.equal(conflictDetails.currentExpense.totalAmount, 10500);
    assert.equal(conflictDetails.lastEditorName, 'Bilal Ahmad');

    // 3. PERCENTAGE split + Multi-payer where payer owes 0
    const pctRes = await aliceClient.post<{ expense: Expense }>(
      `/api/groups/${groupId}/expenses`,
      {
        title: 'Gift Basket for Friends',
        totalAmount: 6000,
        currencyCode: 'GBP',
        expenseDate: '2026-04-04',
        splitMode: 'PERCENTAGE',
        payers: [{ userId: alice.id, amountPaid: 6000 }], // Alice owes £0!
        participants: [
          { userId: bilal.id, inputValue: 5000 }, // 50%
          { userId: sara.id, inputValue: 5000 }, // 50%
        ],
      },
    );
    assert.equal(pctRes.status, 201);
    assert.equal(pctRes.data.expense.splits.length, 2);

    // 4. SHARES split (1 share vs 2 shares = 600 vs 1200)
    const sharesRes = await saraClient.post<{ expense: Expense }>(
      `/api/groups/${groupId}/expenses`,
      {
        title: 'Tram Passes',
        totalAmount: 1800,
        currencyCode: 'JPY',
        expenseDate: '2026-04-04',
        splitMode: 'SHARES',
        payers: [{ userId: sara.id, amountPaid: 1800 }],
        participants: [
          { userId: sara.id, inputValue: 100 },
          { userId: bilal.id, inputValue: 200 },
        ],
      },
    );
    assert.equal(sharesRes.status, 201);
    const bilalShare = sharesRes.data.expense.splits.find((s) => s.userId === bilal.id)!;
    assert.equal(bilalShare.amountOwed, 1200);

    // 5. Soft-delete GBP expense -> GBP balance disappears; Restore -> GBP balance returns!
    const gbpId = pctRes.data.expense.id;
    const beforeDelBal = await aliceClient.get<{ balances: CurrencyBalanceBreakdown[] }>(
      `/api/groups/${groupId}/balances`,
    );
    assert.ok(beforeDelBal.data.balances.some((b) => b.currencyCode === 'GBP'));

    // Stale delete fails with 409
    const staleDel = await aliceClient.delete<ApiErrorPayload>(
      `/api/groups/${groupId}/expenses/${gbpId}`,
      { expectedVersion: 99 },
    );
    assert.equal(staleDel.status, 409);

    // Valid delete excludes GBP from active balances
    const delRes = await aliceClient.delete<{ expense: Expense }>(
      `/api/groups/${groupId}/expenses/${gbpId}`,
      { expectedVersion: 1 },
    );
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.expense.isDeleted, true);
    assert.equal(delRes.data.expense.version, 2);

    const afterDelBal = await aliceClient.get<{ balances: CurrencyBalanceBreakdown[] }>(
      `/api/groups/${groupId}/balances`,
    );
    assert.ok(!afterDelBal.data.balances.some((b) => b.currencyCode === 'GBP'));

    // Restore brings GBP balance back and creates revision #3 (RESTORED)
    const restoreRes = await bilalClient.post<{ expense: Expense }>(
      `/api/groups/${groupId}/expenses/${gbpId}/restore`,
      { expectedVersion: 2 },
    );
    assert.equal(restoreRes.status, 200);
    assert.equal(restoreRes.data.expense.isDeleted, false);
    assert.equal(restoreRes.data.expense.version, 3);

    const afterRestoreBal = await aliceClient.get<{ balances: CurrencyBalanceBreakdown[] }>(
      `/api/groups/${groupId}/balances`,
    );
    const gbpAfter = afterRestoreBal.data.balances.find((b) => b.currencyCode === 'GBP')!;
    assert.equal(
      gbpAfter.memberBalances.find((m) => m.userId === alice.id)!.netMinor,
      6000,
    );
  });

  it('enforces FR-PAY-04 strict shared-group privacy boundary on payout details, including immediate revocation after leaving', async () => {
    const ownerClient = new HttpClient(baseUrl);
    const peerClient = new HttpClient(baseUrl);
    const outsiderClient = new HttpClient(baseUrl);

    const owner = (await registerAndVerify(ownerClient, 'payout.owner@example.com', 'Owner')).user;
    const peer = (await registerAndVerify(peerClient, 'payout.peer@example.com', 'Peer')).user;
    await registerAndVerify(outsiderClient, 'payout.outsider@example.com', 'Outsider');

    // Owner creates 2 payout methods (second set as preferred)
    const p1 = await ownerClient.post<{ payoutMethod: PayoutMethod }>('/api/payout-methods', {
      methodType: 'BANK_IBAN',
      accountHolderName: 'Owner Name',
      accountIdentifier: 'DE89 3704 0044 0532 0130 00',
      institutionName: 'Commerzbank',
      label: 'EUR Bank',
    });
    assert.equal(p1.status, 201);
    assert.equal(p1.data.payoutMethod.isPreferred, true);

    const p2 = await ownerClient.post<{ payoutMethod: PayoutMethod }>('/api/payout-methods', {
      methodType: 'VENMO',
      accountHolderName: 'Owner Name',
      accountIdentifier: '@owner-handle',
      isPreferred: true,
    });
    assert.equal(p2.status, 201);

    // Outsider (no shared group) -> 403 FORBIDDEN_PAYOUT
    const outsiderCheck = await outsiderClient.get<ApiErrorPayload>(
      `/api/users/${owner.id}/payout-methods`,
    );
    assert.equal(outsiderCheck.status, 403);
    assert.equal(outsiderCheck.data.error.code, 'FORBIDDEN_PAYOUT');

    // Peer before sharing a group -> 403 FORBIDDEN_PAYOUT
    assert.equal(
      (await peerClient.get(`/api/users/${owner.id}/payout-methods`)).status,
      403,
    );

    // Owner creates group inviting Peer (ACTIVE user -> PENDING until Peer accepts)
    const grp = await ownerClient.post<{ group: Group }>('/api/groups', {
      name: 'Payout Privacy Test',
      defaultCurrency: 'USD',
      initialMembers: [{ email: peer.email }],
    });
    const groupId = grp.data.group.id;

    // While invitation is PENDING, Peer STILL cannot view Owner's payout details (403)
    assert.equal(
      (await peerClient.get(`/api/users/${owner.id}/payout-methods`)).status,
      403,
    );

    // Peer accepts invitation -> Shared-group Peer now gets 200 OK with Preferred method first!
    await acceptGroupInvite(peerClient, groupId);

    const peerAllowed = await peerClient.get<{ payoutMethods: PayoutMethod[] }>(
      `/api/users/${owner.id}/payout-methods`,
    );
    assert.equal(peerAllowed.status, 200);
    assert.equal(peerAllowed.data.payoutMethods.length, 2);
    assert.equal(peerAllowed.data.payoutMethods[0]!.methodType, 'VENMO');
    assert.equal(peerAllowed.data.payoutMethods[0]!.isPreferred, true);

    // Peer leaves the last shared group (balance is 0) -> access IMMEDIATELY revoked (403)!
    const leaveRes = await peerClient.delete(`/api/groups/${groupId}/members/${peer.id}`);
    assert.equal(leaveRes.status, 200);

    const peerRevoked = await peerClient.get<ApiErrorPayload>(
      `/api/users/${owner.id}/payout-methods`,
    );
    assert.equal(peerRevoked.status, 403);
    assert.equal(peerRevoked.data.error.code, 'FORBIDDEN_PAYOUT');
  });

  it('requires explicit consent before ACTIVE users join a group, blocking payout harvesting, expenses, and settlements while PENDING (FR-PAY-04)', async () => {
    const attackerClient = new HttpClient(baseUrl);
    const mayaClient = new HttpClient(baseUrl);

    const attacker = (
      await registerAndVerify(attackerClient, 'consent.attacker@example.com', 'Attacker')
    ).user;
    const maya = (await registerAndVerify(mayaClient, 'consent.maya@example.com', 'Maya Consent'))
      .user;

    // Maya saves her payout details
    const payoutRes = await mayaClient.post<{ payoutMethod: PayoutMethod }>('/api/payout-methods', {
      methodType: 'BANK_IBAN',
      accountHolderName: 'Maya Consent',
      accountIdentifier: 'BE68 9670 1234 5678',
      institutionName: 'Wise Europe',
      isPreferred: true,
    });
    assert.equal(payoutRes.status, 201);

    // 1. Attacker creates a group inviting ACTIVE Maya -> Maya is PENDING (NOT ACCEPTED)
    await attackerClient.delete('/api/dev/inbox');
    const createRes = await attackerClient.post<{
      group: Group;
      members: GroupMember[];
      pendingMembers: GroupMember[];
    }>('/api/groups', {
      name: 'Suspicious Group',
      defaultCurrency: 'EUR',
      initialMembers: [{ email: maya.email }],
    });
    assert.equal(createRes.status, 201);
    const groupId = createRes.data.group.id;
    assert.equal(
      createRes.data.members.some((m) => m.userId === maya.id),
      false,
      'Pending invitee must NOT appear in accepted members',
    );
    assert.equal(
      createRes.data.pendingMembers.some(
        (m) => m.userId === maya.id && m.inviteStatus === 'PENDING',
      ),
      true,
      'Pending invitee must appear in pendingMembers',
    );

    // Verify invite notification email was sent to Maya
    const mayaInbox = await mayaClient.get<{ messages: DevEmailMessage[] }>(
      `/api/dev/inbox?email=${encodeURIComponent(maya.email)}`,
    );
    assert.equal(mayaInbox.data.messages.length, 1);

    // 2a. Attacker calling GET /api/users/:mayaId/payout-methods gets 403 FORBIDDEN_PAYOUT (zero payout leakage!)
    const harvestAttempt = await attackerClient.get<ApiErrorPayload>(
      `/api/users/${maya.id}/payout-methods`,
    );
    assert.equal(harvestAttempt.status, 403);
    assert.equal(harvestAttempt.data.error.code, 'FORBIDDEN_PAYOUT');

    // 2b. Attacker trying to include PENDING Maya in an expense gets 400 MEMBER_INVITE_PENDING
    const pendingExpRes = await attackerClient.post<ApiErrorPayload>(
      `/api/groups/${groupId}/expenses`,
      {
        title: 'Fake Bill',
        totalAmount: 5000,
        currencyCode: 'EUR',
        expenseDate: '2026-04-12',
        splitMode: 'EQUAL',
        payers: [{ userId: attacker.id, amountPaid: 5000 }],
        participants: [{ userId: attacker.id }, { userId: maya.id }],
      },
    );
    assert.equal(pendingExpRes.status, 400);
    assert.equal(pendingExpRes.data.error.code, 'MEMBER_INVITE_PENDING');

    // 2c. Attacker trying to record a settlement with PENDING Maya gets 400 MEMBER_INVITE_PENDING
    const pendingSettleRes = await attackerClient.post<ApiErrorPayload>(
      `/api/groups/${groupId}/settlements`,
      {
        fromUserId: maya.id,
        toUserId: attacker.id,
        amount: 1000,
        currencyCode: 'EUR',
        paymentMethod: 'CASH',
      },
    );
    assert.equal(pendingSettleRes.status, 400);
    assert.equal(pendingSettleRes.data.error.code, 'MEMBER_INVITE_PENDING');

    // 2d. Maya sees the invite in GET /api/groups/invitations AND GET /api/groups (invitations), NOT in groups
    const invEndpoint = await mayaClient.get<{ invitations: GroupInvitation[] }>(
      '/api/groups/invitations',
    );
    assert.equal(invEndpoint.status, 200);
    assert.equal(invEndpoint.data.invitations.length, 1);
    assert.equal(invEndpoint.data.invitations[0]!.groupId, groupId);
    assert.equal(invEndpoint.data.invitations[0]!.groupName, 'Suspicious Group');

    const mayaGroupsList = await mayaClient.get<{
      groups: GroupSummary[];
      invitations: GroupInvitation[];
    }>('/api/groups');
    assert.equal(mayaGroupsList.status, 200);
    assert.equal(
      mayaGroupsList.data.groups.some((g) => g.id === groupId),
      false,
    );
    assert.equal(mayaGroupsList.data.invitations.length, 1);

    // Maya cannot load full group detail before accepting
    assert.equal((await mayaClient.get(`/api/groups/${groupId}`)).status, 403);

    // 2e. Re-inviting Maya while already pending returns 409 MEMBER_INVITE_ALREADY_PENDING
    const dupInvite = await attackerClient.post<ApiErrorPayload>(
      `/api/groups/${groupId}/members`,
      { email: maya.email },
    );
    assert.equal(dupInvite.status, 409);
    assert.equal(dupInvite.data.error.code, 'MEMBER_INVITE_ALREADY_PENDING');

    // 3. Decline flow: Maya declines -> invite gone, attacker STILL gets 403 on payout details
    const declineRes = await mayaClient.post<{ declined: true; groupId: string }>(
      `/api/groups/${groupId}/invitations/decline`,
    );
    assert.equal(declineRes.status, 200);
    assert.equal(declineRes.data.declined, true);

    const invAfterDecline = await mayaClient.get<{ invitations: GroupInvitation[] }>(
      '/api/groups/invitations',
    );
    assert.equal(invAfterDecline.data.invitations.length, 0);
    assert.equal(
      (await attackerClient.get<ApiErrorPayload>(`/api/users/${maya.id}/payout-methods`)).status,
      403,
    );

    // 4. Cancel invite flow: Attacker re-invites Maya -> cancels via DELETE /members/:userId -> invite cleared, still 403
    const reInvite1 = await attackerClient.post<{
      member: GroupMember;
      invited: boolean;
      pendingAcceptance: boolean;
    }>(`/api/groups/${groupId}/members`, { email: maya.email });
    assert.equal(reInvite1.status, 201);
    assert.equal(reInvite1.data.pendingAcceptance, true);
    assert.equal(reInvite1.data.member.inviteStatus, 'PENDING');

    const cancelInvRes = await attackerClient.delete<{ removed: true; userId: string }>(
      `/api/groups/${groupId}/members/${maya.id}`,
    );
    assert.equal(cancelInvRes.status, 200);
    assert.equal(cancelInvRes.data.removed, true);

    const invAfterCancel = await mayaClient.get<{ invitations: GroupInvitation[] }>(
      '/api/groups/invitations',
    );
    assert.equal(invAfterCancel.data.invitations.length, 0);
    assert.equal(
      (await attackerClient.get<ApiErrorPayload>(`/api/users/${maya.id}/payout-methods`)).status,
      403,
    );

    // 5. Accept flow: Attacker invites Maya again -> Maya accepts -> full access, expenses, settlements, payout visibility!
    const reInvite2 = await attackerClient.post(`/api/groups/${groupId}/members`, {
      email: maya.email,
    });
    assert.equal(reInvite2.status, 201);

    const acceptRes = await mayaClient.post<{ group: Group; member: GroupMember }>(
      `/api/groups/${groupId}/invitations/accept`,
    );
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.member.inviteStatus, 'ACCEPTED');

    const mayaGroupsAfterAccept = await mayaClient.get<{
      groups: GroupSummary[];
      invitations: GroupInvitation[];
    }>('/api/groups');
    assert.equal(
      mayaGroupsAfterAccept.data.groups.some((g) => g.id === groupId),
      true,
    );
    assert.equal(mayaGroupsAfterAccept.data.invitations.length, 0);

    // Maya can now view group detail
    const detailAfterAccept = await mayaClient.get<{
      members: GroupMember[];
      pendingMembers: GroupMember[];
    }>(`/api/groups/${groupId}`);
    assert.equal(detailAfterAccept.status, 200);
    assert.equal(detailAfterAccept.data.members.length, 2);
    assert.equal(detailAfterAccept.data.pendingMembers.length, 0);

    // Expenses, settlements, and payout details now all succeed (200/201)
    const allowedExp = await attackerClient.post(`/api/groups/${groupId}/expenses`, {
      title: 'Agreed Lunch',
      totalAmount: 2000,
      currencyCode: 'EUR',
      expenseDate: '2026-04-12',
      splitMode: 'EQUAL',
      payers: [{ userId: attacker.id, amountPaid: 2000 }],
      participants: [{ userId: attacker.id }, { userId: maya.id }],
    });
    assert.equal(allowedExp.status, 201);

    const allowedSettle = await attackerClient.post(`/api/groups/${groupId}/settlements`, {
      fromUserId: maya.id,
      toUserId: attacker.id,
      amount: 1000,
      currencyCode: 'EUR',
      paymentMethod: 'CASH',
    });
    assert.equal(allowedSettle.status, 201);

    const allowedPayout = await attackerClient.get<{ payoutMethods: PayoutMethod[] }>(
      `/api/users/${maya.id}/payout-methods`,
    );
    assert.equal(allowedPayout.status, 200);
    assert.equal(allowedPayout.data.payoutMethods.length, 1);
  });

  it('enforces two-sided settlement state machine, blocks self-confirmation, handles idempotency, INVITED settlement emails, and FR-GRP-04 leave-group guardrails', async () => {
    const mayaClient = new HttpClient(baseUrl);
    const bilalClient = new HttpClient(baseUrl);

    const maya = (await registerAndVerify(mayaClient, 'settle.maya@example.com', 'Maya')).user;
    const bilal = (await registerAndVerify(bilalClient, 'settle.bilal@example.com', 'Bilal')).user;

    const grpRes = await mayaClient.post<{ group: Group; members: GroupMember[] }>(
      '/api/groups',
      {
        name: 'Settlement Lab',
        defaultCurrency: 'EUR',
        initialMembers: [
          { email: bilal.email },
          { email: 'settle.invited@example.com', displayName: 'Invited Friend' },
        ],
      },
    );
    const groupId = grpRes.data.group.id;
    await acceptGroupInvite(bilalClient, groupId);
    const invitedMember = grpRes.data.members.find(
      (m) => m.email === 'settle.invited@example.com',
    )!;

    // Maya pays €60.00 split equally between Maya & Bilal -> Bilal owes €30.00
    await mayaClient.post(`/api/groups/${groupId}/expenses`, {
      title: 'Hotel Room',
      totalAmount: 6000,
      currencyCode: 'EUR',
      expenseDate: '2026-04-05',
      splitMode: 'EQUAL',
      payers: [{ userId: maya.id, amountPaid: 6000 }],
      participants: [{ userId: maya.id }, { userId: bilal.id }],
    });

    // Leave guardrail #1: Bilal cannot leave with non-zero balance (€30.00 owed)
    const blockedLeaveBal = await bilalClient.delete<ApiErrorPayload>(
      `/api/groups/${groupId}/members/${bilal.id}`,
    );
    assert.equal(blockedLeaveBal.status, 409);
    assert.equal(blockedLeaveBal.data.error.code, 'LEAVE_BLOCKED');

    // Bilal initiates €30.00 Bank Transfer settlement with idempotencyKey
    const s1 = await bilalClient.post<{
      settlement: Settlement;
      duplicatePendingWarning: boolean;
    }>(`/api/groups/${groupId}/settlements`, {
      fromUserId: bilal.id,
      toUserId: maya.id,
      amount: 3000,
      currencyCode: 'EUR',
      paymentMethod: 'BANK_TRANSFER',
      payoutMethodLabel: 'Wise EUR IBAN',
      note: 'Ref #SEPA-991',
      idempotencyKey: 'idem-bilal-001',
    });
    assert.equal(s1.status, 201);
    assert.equal(s1.data.settlement.status, 'PENDING_CONFIRMATION');
    assert.equal(s1.data.duplicatePendingWarning, false);

    // Idempotent replay with same key AND identical payload returns 200 and same settlement ID
    const s1Replay = await bilalClient.post<{
      settlement: Settlement;
      idempotentReplay: boolean;
    }>(`/api/groups/${groupId}/settlements`, {
      fromUserId: bilal.id,
      toUserId: maya.id,
      amount: 3000,
      currencyCode: 'EUR',
      paymentMethod: 'BANK_TRANSFER',
      payoutMethodLabel: 'Wise EUR IBAN',
      note: 'Ref #SEPA-991',
      idempotencyKey: 'idem-bilal-001',
    });
    assert.equal(s1Replay.status, 200);
    assert.equal(s1Replay.data.settlement.id, s1.data.settlement.id);
    assert.equal(s1Replay.data.idempotentReplay, true);

    // Second pending settlement for same pair/currency triggers duplicatePendingWarning = true
    const s2 = await bilalClient.post<{
      settlement: Settlement;
      duplicatePendingWarning: boolean;
    }>(`/api/groups/${groupId}/settlements`, {
      fromUserId: bilal.id,
      toUserId: maya.id,
      amount: 500,
      currencyCode: 'EUR',
      paymentMethod: 'CASH',
    });
    assert.equal(s2.status, 201);
    assert.equal(s2.data.duplicatePendingWarning, true);

    // Pending settlement does NOT alter confirmed balances yet
    const balPending = await bilalClient.get<{ balances: CurrencyBalanceBreakdown[] }>(
      `/api/groups/${groupId}/balances`,
    );
    assert.equal(
      balPending.data.balances[0]!.memberBalances.find((m) => m.userId === bilal.id)!.netMinor,
      -3000,
    );

    // CRITICAL FR-SET-02: Initiator (Bilal) CANNOT self-confirm!
    const selfConfirm = await bilalClient.post<ApiErrorPayload>(
      `/api/groups/${groupId}/settlements/${s1.data.settlement.id}/confirm`,
    );
    assert.equal(selfConfirm.status, 403);
    assert.equal(selfConfirm.data.error.code, 'CANNOT_SELF_CONFIRM');

    // Counterparty (Maya) CANNOT cancel Bilal's settlement -> 403
    assert.equal(
      (
        await mayaClient.post(
          `/api/groups/${groupId}/settlements/${s2.data.settlement.id}/cancel`,
        )
      ).status,
      403,
    );

    // Maya confirms s1 -> balances become 0, BUT s2 is still pending!
    const confirmRes = await mayaClient.post<{ settlement: Settlement }>(
      `/api/groups/${groupId}/settlements/${s1.data.settlement.id}/confirm`,
    );
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.data.settlement.status, 'CONFIRMED');

    // Confirmed settlement is immutable -> cannot be rejected or cancelled
    assert.equal(
      (
        await mayaClient.post(
          `/api/groups/${groupId}/settlements/${s1.data.settlement.id}/reject`,
        )
      ).status,
      409,
    );

    // Leave guardrail #2: Bilal's confirmed balance is now €0.00, BUT s2 is still PENDING_CONFIRMATION -> BLOCKED (409)!
    const blockedLeavePending = await bilalClient.delete<ApiErrorPayload>(
      `/api/groups/${groupId}/members/${bilal.id}`,
    );
    assert.equal(blockedLeavePending.status, 409);
    assert.equal(blockedLeavePending.data.error.code, 'LEAVE_BLOCKED');
    assert.deepEqual(
      (blockedLeavePending.data.error.details as { pendingSettlementsCount: number })
        .pendingSettlementsCount,
      1,
    );

    // Maya rejects s2 with a note -> initiator emailed & pending count becomes 0
    const rejectRes = await mayaClient.post<{ settlement: Settlement }>(
      `/api/groups/${groupId}/settlements/${s2.data.settlement.id}/reject`,
      { rejectionNote: 'Already settled in full via Wise' },
    );
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.data.settlement.status, 'REJECTED');
    assert.equal(rejectRes.data.settlement.rejectionNote, 'Already settled in full via Wise');

    // Now Bilal has 0 balance AND 0 pending settlements -> leaving SUCCEEDS!
    const leaveOk = await bilalClient.delete(`/api/groups/${groupId}/members/${bilal.id}`);
    assert.equal(leaveOk.status, 200);

    // FR-SET-05: Settling with an INVITED user stays PENDING_CONFIRMATION & emails a Magic Link
    await mayaClient.delete('/api/dev/inbox');
    const invitedSettlement = await mayaClient.post<{ settlement: Settlement }>(
      `/api/groups/${groupId}/settlements`,
      {
        fromUserId: invitedMember.userId,
        toUserId: maya.id,
        amount: 1200,
        currencyCode: 'EUR',
        paymentMethod: 'CASH',
      },
    );
    assert.equal(invitedSettlement.status, 201);
    assert.equal(invitedSettlement.data.settlement.status, 'PENDING_CONFIRMATION');

    const invitedInbox = await mayaClient.get<{ messages: DevEmailMessage[] }>(
      '/api/dev/inbox?email=settle.invited@example.com',
    );
    assert.equal(invitedInbox.data.messages.length, 1);
    assert.ok(invitedInbox.data.messages[0]!.token, 'Expected Magic Link token in INVITED settlement email');

    // Initiator (Maya) cancels the invited settlement
    const cancelRes = await mayaClient.post<{ settlement: Settlement }>(
      `/api/groups/${groupId}/settlements/${invitedSettlement.data.settlement.id}/cancel`,
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.settlement.status, 'CANCELLED');
  });

  it('enforces settlement idempotency payload parity, initiator ownership, and concurrent retry safety (409 IDEMPOTENCY_KEY_MISMATCH)', async () => {
    const mayaClient = new HttpClient(baseUrl);
    const bilalClient = new HttpClient(baseUrl);
    const saraClient = new HttpClient(baseUrl);

    const maya = (await registerAndVerify(mayaClient, 'idem.maya@example.com', 'Maya Idem')).user;
    const bilal = (await registerAndVerify(bilalClient, 'idem.bilal@example.com', 'Bilal Idem')).user;
    const sara = (await registerAndVerify(saraClient, 'idem.sara@example.com', 'Sara Idem')).user;

    const grp = await mayaClient.post<{ group: Group }>('/api/groups', {
      name: 'Idempotency Lab',
      defaultCurrency: 'EUR',
      initialMembers: [{ email: bilal.email }, { email: sara.email }],
    });
    assert.equal(grp.status, 201);
    const groupId = grp.data.group.id;
    await acceptGroupInvite(bilalClient, groupId);
    await acceptGroupInvite(saraClient, groupId);

    const basePayload = {
      fromUserId: bilal.id,
      toUserId: maya.id,
      amount: 2500,
      currencyCode: 'EUR',
      paymentMethod: 'BANK_TRANSFER' as const,
      payoutMethodLabel: 'Wise EUR',
      note: 'Transfer #101',
      idempotencyKey: 'idem-parity-001',
    };

    // a. First create succeeds (201, idempotentReplay: false) and sends 1 email;
    //    identical replay returns 200, idempotentReplay: true, same ID, and NO duplicate email.
    await mayaClient.delete('/api/dev/inbox');
    const created = await bilalClient.post<{
      settlement: Settlement;
      duplicatePendingWarning: boolean;
      idempotentReplay: boolean;
    }>(`/api/groups/${groupId}/settlements`, basePayload);
    assert.equal(created.status, 201);
    assert.equal(created.data.idempotentReplay, false);

    const inboxAfterFirst = await mayaClient.get<{ messages: DevEmailMessage[] }>(
      `/api/dev/inbox?email=${encodeURIComponent(maya.email)}`,
    );
    assert.equal(inboxAfterFirst.data.messages.length, 1);

    const replay = await bilalClient.post<{
      settlement: Settlement;
      duplicatePendingWarning: boolean;
      idempotentReplay: boolean;
    }>(`/api/groups/${groupId}/settlements`, basePayload);
    assert.equal(replay.status, 200);
    assert.equal(replay.data.idempotentReplay, true);
    assert.equal(replay.data.settlement.id, created.data.settlement.id);

    const inboxAfterReplay = await mayaClient.get<{ messages: DevEmailMessage[] }>(
      `/api/dev/inbox?email=${encodeURIComponent(maya.email)}`,
    );
    assert.equal(inboxAfterReplay.data.messages.length, 1, 'Idempotent replay must not send duplicate email');

    // b. Reusing same idempotencyKey with different amount -> 409 IDEMPOTENCY_KEY_MISMATCH
    const diffAmount = await bilalClient.post<ApiErrorPayload>(
      `/api/groups/${groupId}/settlements`,
      { ...basePayload, amount: 4000 },
    );
    assert.equal(diffAmount.status, 409);
    assert.equal(diffAmount.data.error.code, 'IDEMPOTENCY_KEY_MISMATCH');

    // Verify original stored settlement was left untouched
    const storedAfterMismatch = await db.repos.settlements.findById(created.data.settlement.id);
    assert.equal(storedAfterMismatch?.amount, 2500);

    // c. Reusing same idempotencyKey with different note / paymentMethod / currencyCode / payoutMethodLabel / toUserId -> 409
    const mismatchedVariants = [
      { ...basePayload, note: 'Different note' },
      { ...basePayload, paymentMethod: 'CASH' as const },
      { ...basePayload, currencyCode: 'USD' },
      { ...basePayload, payoutMethodLabel: 'Different Bank' },
      { ...basePayload, toUserId: sara.id },
    ];
    for (const variant of mismatchedVariants) {
      const res = await bilalClient.post<ApiErrorPayload>(
        `/api/groups/${groupId}/settlements`,
        variant,
      );
      assert.equal(res.status, 409);
      assert.equal(res.data.error.code, 'IDEMPOTENCY_KEY_MISMATCH');
    }

    // d. Different group member (Maya) reusing the same idempotencyKey with identical fields -> 409 (initiatedBy differs)
    const diffInitiator = await mayaClient.post<ApiErrorPayload>(
      `/api/groups/${groupId}/settlements`,
      basePayload,
    );
    assert.equal(diffInitiator.status, 409);
    assert.equal(diffInitiator.data.error.code, 'IDEMPOTENCY_KEY_MISMATCH');

    // e. Concurrent identical requests -> both succeed (one 201/false, one 200/true), same ID, only 1 row stored
    const concurrentSamePayload = {
      ...basePayload,
      amount: 1500,
      idempotencyKey: 'idem-concurrent-same',
    };
    const [r1, r2] = await Promise.all([
      bilalClient.post<{ settlement: Settlement; idempotentReplay: boolean }>(
        `/api/groups/${groupId}/settlements`,
        concurrentSamePayload,
      ),
      bilalClient.post<{ settlement: Settlement; idempotentReplay: boolean }>(
        `/api/groups/${groupId}/settlements`,
        concurrentSamePayload,
      ),
    ]);
    assert.deepEqual([r1.status, r2.status].sort(), [200, 201]);
    assert.equal(r1.data.settlement.id, r2.data.settlement.id);
    assert.deepEqual(
      [r1.data.idempotentReplay, r2.data.idempotentReplay].sort(),
      [false, true],
    );
    const storedForSameKey = (await db.repos.settlements.listByGroup(groupId)).filter(
      (s) => s.idempotencyKey === 'idem-concurrent-same',
    );
    assert.equal(storedForSameKey.length, 1);

    // f. Concurrent mismatched requests -> one 201 and one 409 IDEMPOTENCY_KEY_MISMATCH (no 500s)
    const [m1, m2] = await Promise.all([
      bilalClient.post<
        { settlement: Settlement; idempotentReplay: boolean } | ApiErrorPayload
      >(`/api/groups/${groupId}/settlements`, {
        ...basePayload,
        amount: 1100,
        idempotencyKey: 'idem-concurrent-mismatch',
      }),
      bilalClient.post<
        { settlement: Settlement; idempotentReplay: boolean } | ApiErrorPayload
      >(`/api/groups/${groupId}/settlements`, {
        ...basePayload,
        amount: 2200,
        idempotencyKey: 'idem-concurrent-mismatch',
      }),
    ]);
    assert.deepEqual([m1.status, m2.status].sort(), [201, 409]);
    const conflictRes = m1.status === 409 ? m1 : m2;
    assert.equal((conflictRes.data as ApiErrorPayload).error.code, 'IDEMPOTENCY_KEY_MISMATCH');
  });

  it('toggles Simplify Debts ON/OFF without mutating expenses or balances, and enforces archived read-only mode', async () => {
    const aClient = new HttpClient(baseUrl);
    const bClient = new HttpClient(baseUrl);
    const cClient = new HttpClient(baseUrl);

    const userA = (await registerAndVerify(aClient, 'chain.a@example.com', 'User A')).user;
    const userB = (await registerAndVerify(bClient, 'chain.b@example.com', 'User B')).user;
    const userC = (await registerAndVerify(cClient, 'chain.c@example.com', 'User C')).user;

    const grp = await aClient.post<{ group: Group }>('/api/groups', {
      name: 'Debt Chain',
      defaultCurrency: 'EUR',
      simplifyDebts: true,
      initialMembers: [{ email: userB.email }, { email: userC.email }],
    });
    const groupId = grp.data.group.id;
    await acceptGroupInvite(bClient, groupId);
    await acceptGroupInvite(cClient, groupId);

    // B pays €20 solely for A -> A owes B €20
    await bClient.post(`/api/groups/${groupId}/expenses`, {
      title: 'Bus Ticket',
      totalAmount: 2000,
      currencyCode: 'EUR',
      expenseDate: '2026-04-06',
      splitMode: 'EXACT',
      payers: [{ userId: userB.id, amountPaid: 2000 }],
      participants: [{ userId: userA.id, inputValue: 2000 }],
    });

    // C pays €20 solely for B -> B owes C €20
    await cClient.post(`/api/groups/${groupId}/expenses`, {
      title: 'Museum Entry',
      totalAmount: 2000,
      currencyCode: 'EUR',
      expenseDate: '2026-04-06',
      splitMode: 'EXACT',
      payers: [{ userId: userC.id, amountPaid: 2000 }],
      participants: [{ userId: userB.id, inputValue: 2000 }],
    });

    // With simplifyDebts = true: only 1 active transfer (A -> C €20)
    const simplified = await aClient.get<{
      simplifyDebts: boolean;
      balances: CurrencyBalanceBreakdown[];
    }>(`/api/groups/${groupId}/balances`);
    assert.equal(simplified.data.simplifyDebts, true);
    assert.equal(simplified.data.balances[0]!.activeTransfers.length, 1);
    assert.equal(simplified.data.balances[0]!.activeTransfers[0]!.fromUserId, userA.id);
    assert.equal(simplified.data.balances[0]!.activeTransfers[0]!.toUserId, userC.id);
    assert.equal(simplified.data.balances[0]!.activeTransfers[0]!.amount, 2000);

    // Toggle simplifyDebts OFF -> 2 pairwise active transfers, exact same net balances!
    const toggleRes = await aClient.patch<{ group: Group }>(`/api/groups/${groupId}`, {
      simplifyDebts: false,
    });
    assert.equal(toggleRes.status, 200);
    assert.equal(toggleRes.data.group.simplifyDebts, false);

    const pairwise = await aClient.get<{
      simplifyDebts: boolean;
      balances: CurrencyBalanceBreakdown[];
    }>(`/api/groups/${groupId}/balances`);
    assert.equal(pairwise.data.simplifyDebts, false);
    assert.equal(pairwise.data.balances[0]!.activeTransfers.length, 2);
    const sortTransfers = (transfers: CurrencyBalanceBreakdown['activeTransfers']) =>
      [...transfers].sort(
        (a, b) =>
          a.fromUserId.localeCompare(b.fromUserId) || a.toUserId.localeCompare(b.toUserId),
      );
    assert.deepEqual(
      sortTransfers(pairwise.data.balances[0]!.activeTransfers),
      sortTransfers([
        { fromUserId: userA.id, toUserId: userB.id, amount: 2000, currencyCode: 'EUR' },
        { fromUserId: userB.id, toUserId: userC.id, amount: 2000, currencyCode: 'EUR' },
      ]),
    );
    assert.deepEqual(
      pairwise.data.balances[0]!.memberBalances,
      simplified.data.balances[0]!.memberBalances,
    );

    // Archive group -> hidden by default, shown with includeArchived=true, blocks writes (400)
    const archRes = await aClient.post<{ group: Group }>(`/api/groups/${groupId}/archive`);
    assert.equal(archRes.status, 200);
    assert.equal(archRes.data.group.isArchived, true);

    const activeList = await aClient.get<{ groups: GroupSummary[] }>('/api/groups');
    assert.ok(!activeList.data.groups.some((g) => g.id === groupId));

    const allList = await aClient.get<{ groups: GroupSummary[] }>(
      '/api/groups?includeArchived=true',
    );
    assert.ok(allList.data.groups.some((g) => g.id === groupId && g.hasUnsettledBalances));

    const writeWhileArchived = await aClient.post<ApiErrorPayload>(
      `/api/groups/${groupId}/expenses`,
      {
        title: 'Blocked Expense',
        totalAmount: 500,
        currencyCode: 'EUR',
        expenseDate: '2026-04-06',
        splitMode: 'EQUAL',
        payers: [{ userId: userA.id, amountPaid: 500 }],
        participants: [{ userId: userA.id }, { userId: userB.id }],
      },
    );
    assert.equal(writeWhileArchived.status, 400);
    assert.equal(writeWhileArchived.data.error.code, 'GROUP_ARCHIVED');

    // Unarchive restores writability
    const unarchRes = await aClient.post<{ group: Group }>(`/api/groups/${groupId}/unarchive`);
    assert.equal(unarchRes.status, 200);
    assert.equal(unarchRes.data.group.isArchived, false);
  });

  it('supports seeded demo data and /api/dev/demo-login with real sessions', async () => {
    const seededApp = await createApp({
      dbConfig: { driver: 'sqlite', sqlitePath: ':memory:', autoMigrate: true },
      seedDemo: true,
      silent: true,
    });
    await seededApp.listen(0, '127.0.0.1');
    const addr = seededApp.getHttpServer().address() as AddressInfo;
    const seededUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const client = new HttpClient(seededUrl);
      const loginRes = await client.post<{ user: User }>('/api/dev/demo-login', {
        email: 'maya@splitwiser.app',
      });
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.data.user.displayName, 'Maya Lin');

      const groupsRes = await client.get<{ groups: GroupSummary[] }>('/api/groups');
      assert.equal(groupsRes.status, 200);
      const lisbon = groupsRes.data.groups.find((g) => g.name === 'Lisbon Trip');
      assert.ok(lisbon, 'Expected seeded Lisbon Trip group');
      assert.equal(lisbon.pendingConfirmationsForMe, 1);

      // Verify seeded demo account can also sign in with password via /api/auth/login
      const pwClient = new HttpClient(seededUrl);
      const pwLogin = await pwClient.post<{ user: User }>('/api/auth/login', {
        email: 'maya@splitwiser.app',
        password: 'demo1234',
      });
      assert.equal(pwLogin.status, 200);
      assert.equal(pwLogin.data.user.displayName, 'Maya Lin');

      // Verify INVITED user (Omar) cannot use demo-login directly
      const omarDemo = await new HttpClient(seededUrl).post<ApiErrorPayload>(
        '/api/dev/demo-login',
        { email: 'omar@splitwiser.app' },
      );
      assert.equal(omarDemo.status, 400);
      assert.equal(omarDemo.data.error.code, 'USER_NOT_ACTIVE');
    } finally {
      await seededApp.close();
    }
  });

  it('preserves client-supplied expense id for preview-to-save Largest Remainder parity and rejects invalid or duplicate ids (FR-EXP-06)', async () => {
    const u1Client = new HttpClient(baseUrl);
    const u2Client = new HttpClient(baseUrl);
    const u3Client = new HttpClient(baseUrl);

    const u1 = (await registerAndVerify(u1Client, 'parity.a@example.com', 'Parity A')).user;
    const u2 = (await registerAndVerify(u2Client, 'parity.b@example.com', 'Parity B')).user;
    const u3 = (await registerAndVerify(u3Client, 'parity.c@example.com', 'Parity C')).user;

    const grp = await u1Client.post<{ group: Group }>('/api/groups', {
      name: 'Rounding Parity Test',
      defaultCurrency: 'USD',
      initialMembers: [{ email: u2.email }, { email: u3.email }],
    });
    assert.equal(grp.status, 201);
    const groupId = grp.data.group.id;
    await acceptGroupInvite(u2Client, groupId);
    await acceptGroupInvite(u3Client, groupId);
    const participants = [{ userId: u1.id }, { userId: u2.id }, { userId: u3.id }];

    // Discover 3 valid client-generated expense IDs that award the extra cent ($10.00 / 3)
    // to each of the 3 distinct participants (u1, u2, u3) respectively.
    const idByWinner = new Map<string, string>();
    for (let attempt = 0; attempt < 500 && idByWinner.size < 3; attempt++) {
      const candidateId = generateExpenseId();
      const preview = computeExpenseSplits({
        expenseId: candidateId,
        totalAmount: 1000,
        splitMode: 'EQUAL',
        participants,
      });
      const winner = preview.find((s) => s.amountOwed === 334);
      if (winner && !idByWinner.has(winner.userId)) {
        idByWinner.set(winner.userId, candidateId);
      }
    }
    assert.equal(
      idByWinner.size,
      3,
      'Expected to find client expense IDs awarding the extra cent to each of the 3 members',
    );

    const sortSplits = (splits: Array<{ userId: string; amountOwed: number; inputValue: number | null }>) =>
      [...splits].sort((a, b) => a.userId.localeCompare(b.userId));

    let firstUsedId = '';
    for (const [expectedWinnerId, clientId] of idByWinner.entries()) {
      if (!firstUsedId) firstUsedId = clientId;

      const clientPreviewSplits = computeExpenseSplits({
        expenseId: clientId,
        totalAmount: 1000,
        splitMode: 'EQUAL',
        participants,
      });

      const createRes = await u1Client.post<{ expense: Expense }>(
        `/api/groups/${groupId}/expenses`,
        {
          id: clientId,
          title: `Parity Coffee (${expectedWinnerId})`,
          totalAmount: 1000,
          currencyCode: 'USD',
          expenseDate: '2026-04-10',
          splitMode: 'EQUAL',
          payers: [{ userId: u1.id, amountPaid: 1000 }],
          participants,
        },
      );
      assert.equal(createRes.status, 201);
      assert.equal(createRes.data.expense.id, clientId);
      assert.deepEqual(
        sortSplits(createRes.data.expense.splits),
        sortSplits(clientPreviewSplits),
        `Server splits must match client preview bit-for-bit for ${clientId}`,
      );
      const savedWinner = createRes.data.expense.splits.find((s) => s.amountOwed === 334);
      assert.equal(savedWinner?.userId, expectedWinnerId);
    }

    // Invalid client-supplied IDs must return 400 VALIDATION_ERROR
    for (const badId of ['preview', '../bad', 'exp_short', `exp_${'A'.repeat(24)}`]) {
      const badRes = await u1Client.post<ApiErrorPayload>(`/api/groups/${groupId}/expenses`, {
        id: badId,
        title: 'Invalid ID Expense',
        totalAmount: 1000,
        currencyCode: 'USD',
        expenseDate: '2026-04-10',
        splitMode: 'EQUAL',
        payers: [{ userId: u1.id, amountPaid: 1000 }],
        participants,
      });
      assert.equal(badRes.status, 400, `Expected 400 for invalid id "${badId}"`);
      assert.equal(badRes.data.error.code, 'VALIDATION_ERROR');
    }

    // Reusing an already-existing expense ID must return 409 EXPENSE_ID_CONFLICT
    const dupRes = await u1Client.post<ApiErrorPayload>(`/api/groups/${groupId}/expenses`, {
      id: firstUsedId,
      title: 'Duplicate ID Expense',
      totalAmount: 1000,
      currencyCode: 'USD',
      expenseDate: '2026-04-10',
      splitMode: 'EQUAL',
      payers: [{ userId: u1.id, amountPaid: 1000 }],
      participants,
    });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.data.error.code, 'EXPENSE_ID_CONFLICT');

    // Amounts above the single-entry maximum are rejected with a readable message
    const tooLarge = 1_000_000_000_001;
    const bigExpense = await u1Client.post<ApiErrorPayload>(`/api/groups/${groupId}/expenses`, {
      id: generateExpenseId(),
      title: 'Too Large',
      totalAmount: tooLarge,
      currencyCode: 'USD',
      expenseDate: '2026-04-10',
      splitMode: 'EQUAL',
      payers: [{ userId: u1.id, amountPaid: tooLarge }],
      participants,
    });
    assert.equal(bigExpense.status, 400);
    assert.equal(bigExpense.data.error.code, 'AMOUNT_TOO_LARGE');
    assert.equal(
      bigExpense.data.error.message,
      'Amount is too large. The maximum for a single entry is $10,000,000,000.00.',
    );

    const bigExpenseEdit = await u1Client.patch<ApiErrorPayload>(
      `/api/groups/${groupId}/expenses/${firstUsedId}`,
      {
        title: 'Too Large Edit',
        totalAmount: tooLarge,
        currencyCode: 'USD',
        expenseDate: '2026-04-10',
        splitMode: 'EQUAL',
        payers: [{ userId: u1.id, amountPaid: tooLarge }],
        participants,
        expectedVersion: 1,
      },
    );
    assert.equal(bigExpenseEdit.status, 400);
    assert.equal(bigExpenseEdit.data.error.code, 'AMOUNT_TOO_LARGE');
    assert.equal(
      bigExpenseEdit.data.error.message,
      'Amount is too large. The maximum for a single entry is $10,000,000,000.00.',
    );

    const bigSettlement = await u2Client.post<ApiErrorPayload>(`/api/groups/${groupId}/settlements`, {
      fromUserId: u2.id,
      toUserId: u1.id,
      amount: tooLarge,
      currencyCode: 'USD',
      paymentMethod: 'CASH',
    });
    assert.equal(bigSettlement.status, 400);
    assert.equal(bigSettlement.data.error.code, 'AMOUNT_TOO_LARGE');
    assert.equal(
      bigSettlement.data.error.message,
      'Amount is too large. The maximum for a single entry is $10,000,000,000.00.',
    );
  });

  it('isolates corrupted currency ledger faults so healthy currencies keep loading across /groups, /groups/:id, and /groups/:id/balances (FR-BAL-01)', async () => {
    const mayaClient = new HttpClient(baseUrl);
    const bilalClient = new HttpClient(baseUrl);

    const maya = (await registerAndVerify(mayaClient, 'resilience.maya@example.com', 'Maya R')).user;
    const bilal = (await registerAndVerify(bilalClient, 'resilience.bilal@example.com', 'Bilal R')).user;

    const grp = await mayaClient.post<{ group: Group }>('/api/groups', {
      name: 'Resilience Test Group',
      defaultCurrency: 'USD',
      initialMembers: [{ email: bilal.email }],
    });
    assert.equal(grp.status, 201);
    const groupId = grp.data.group.id;
    await acceptGroupInvite(bilalClient, groupId);

    // 1. Create a healthy USD expense ($40.00 paid by Maya, split equally -> Bilal owes $20.00)
    const usdRes = await mayaClient.post<{ expense: Expense }>(
      `/api/groups/${groupId}/expenses`,
      {
        title: 'Healthy USD Dinner',
        totalAmount: 4000,
        currencyCode: 'USD',
        expenseDate: '2026-04-12',
        splitMode: 'EQUAL',
        payers: [{ userId: maya.id, amountPaid: 4000 }],
        participants: [{ userId: maya.id }, { userId: bilal.id }],
      },
    );
    assert.equal(usdRes.status, 201);

    // 2. Simulate tampered/imbalanced EUR ledger row directly via DB-agnostic repository interface
    //    (paid €100.00, splits sum only €90.00 -> +1000 imbalance)
    await db.repos.expenses.create({
      groupId,
      title: 'Imbalanced EUR Record',
      totalAmount: 10000,
      currencyCode: 'EUR',
      expenseDate: '2026-04-12',
      notes: 'Simulated corruption',
      splitMode: 'EXACT',
      createdBy: maya.id,
      payers: [{ userId: maya.id, amountPaid: 10000 }],
      splits: [
        { userId: maya.id, amountOwed: 4500, inputValue: 4500 },
        { userId: bilal.id, amountOwed: 4500, inputValue: 4500 },
      ],
    });

    // 3. GET /api/groups -> 200 OK, USD present in myBalances, corrupted EUR omitted from myBalances
    const listRes = await mayaClient.get<{ groups: GroupSummary[] }>('/api/groups');
    assert.equal(listRes.status, 200);
    const summary = listRes.data.groups.find((g) => g.id === groupId)!;
    assert.ok(summary);
    assert.deepEqual(summary.myBalances, [{ currencyCode: 'USD', netMinor: 2000 }]);
    assert.equal(summary.hasUnsettledBalances, true);

    // 4. GET /api/groups/:groupId -> 200 OK, healthy USD + isolated EUR with integrityError
    const detailRes = await mayaClient.get<{ balances: CurrencyBalanceBreakdown[] }>(
      `/api/groups/${groupId}`,
    );
    assert.equal(detailRes.status, 200);
    const detailUsd = detailRes.data.balances.find((b) => b.currencyCode === 'USD')!;
    const detailEur = detailRes.data.balances.find((b) => b.currencyCode === 'EUR')!;
    assert.equal(detailUsd.integrityError ?? null, null);
    assert.deepEqual(detailUsd.activeTransfers, [
      { fromUserId: bilal.id, toUserId: maya.id, amount: 2000, currencyCode: 'USD' },
    ]);
    assert.ok(detailEur.integrityError && detailEur.integrityError.includes('EUR'));
    assert.equal(detailEur.isSettled, false);
    assert.deepEqual(detailEur.activeTransfers, []);

    // 5. GET /api/groups/:groupId/balances -> 200 OK, healthy USD + isolated EUR with integrityError
    const balRes = await mayaClient.get<{ balances: CurrencyBalanceBreakdown[] }>(
      `/api/groups/${groupId}/balances`,
    );
    assert.equal(balRes.status, 200);
    const balUsd = balRes.data.balances.find((b) => b.currencyCode === 'USD')!;
    const balEur = balRes.data.balances.find((b) => b.currencyCode === 'EUR')!;
    assert.equal(balUsd.integrityError ?? null, null);
    assert.equal(balUsd.activeTransfers.length, 1);
    assert.ok(balEur.integrityError && balEur.integrityError.includes('EUR'));
    assert.equal(balEur.isSettled, false);
    assert.deepEqual(balEur.activeTransfers, []);
  });

  it('survives ephemeral DB session loss via HMAC-signed stateless fallback while enforcing signature, logout revocation, and password-reset invalidation', async () => {
    const prevFallback = process.env.STATELESS_SESSION_FALLBACK;
    process.env.STATELESS_SESSION_FALLBACK = 'true';
    clearRevokedSessionTokensForTest();

    const containerA = await createApp({
      dbConfig: { driver: 'sqlite', sqlitePath: ':memory:', autoMigrate: true },
      seedDemo: true,
      silent: true,
    });
    const containerB = await createApp({
      dbConfig: { driver: 'sqlite', sqlitePath: ':memory:', autoMigrate: true },
      seedDemo: true,
      silent: true,
    });

    await containerA.listen(0, '127.0.0.1');
    await containerB.listen(0, '127.0.0.1');
    const urlA = `http://127.0.0.1:${(containerA.getHttpServer().address() as AddressInfo).port}`;
    const urlB = `http://127.0.0.1:${(containerB.getHttpServer().address() as AddressInfo).port}`;
    const dbA = containerA.get<IDatabaseProvider>(DATABASE_PROVIDER);

    try {
      // 1. Login as seeded demo user Maya on container A
      const clientA = new HttpClient(urlA);
      const loginRes = await clientA.post<{ user: User }>('/api/auth/login', {
        email: 'maya@splitwiser.app',
        password: DEMO_USER_PASSWORD,
      });
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.headers.get('cache-control'), 'no-store');
      const maya = loginRes.data.user;
      const signedToken = clientA.getCookie(SESSION_COOKIE_NAME);
      assert.ok(signedToken?.startsWith('sws1.'), 'Expected sws1-prefixed HMAC signed session cookie');

      // 2. Simulate serverless cold start / empty sessions table on container A
      const deletedCount = await dbA.repos.sessions.deleteAllForUser(maya.id);
      assert.equal(deletedCount, 1);

      const meAfterWipe = await clientA.get<{ user: User }>('/api/auth/me');
      assert.equal(meAfterWipe.status, 200);
      assert.equal(meAfterWipe.data.user.id, maya.id);
      assert.equal(meAfterWipe.headers.get('cache-control'), 'no-store');

      const groupsAfterWipe = await clientA.get<{ groups: GroupSummary[] }>('/api/groups');
      assert.equal(groupsAfterWipe.status, 200);
      assert.ok(
        groupsAfterWipe.data.groups.some((g) => g.name === 'Lisbon Trip'),
        'Expected seeded Lisbon Trip group after stateless fallback recovery',
      );

      // Verify best-effort re-hydration restored the session row into local DB
      const rehydrated = await dbA.repos.sessions.findValidByTokenHash(hashToken(signedToken));
      assert.ok(rehydrated, 'Expected session row to be re-hydrated into local DB');

      // 3. Cross-container check: cookie from container A works on freshly seeded container B
      const clientB = new HttpClient(urlB);
      clientB.setCookie(SESSION_COOKIE_NAME, signedToken);
      const crossContainerMe = await clientB.get<{ user: User }>('/api/auth/me');
      assert.equal(crossContainerMe.status, 200);
      assert.equal(crossContainerMe.data.user.id, maya.id);

      const crossContainerGroups = await clientB.get<{ groups: GroupSummary[] }>('/api/groups');
      assert.equal(crossContainerGroups.status, 200);
      assert.ok(crossContainerGroups.data.groups.some((g) => g.name === 'Lisbon Trip'));

      // 4. Tampered HMAC signature MUST be rejected with 401 SESSION_EXPIRED
      const [prefix, payloadB64, sigB64] = signedToken.split('.');
      assert.ok(prefix && payloadB64 && sigB64);
      const flippedChar = sigB64[0] === 'A' ? 'B' : 'A';
      const tamperedToken = `${prefix}.${payloadB64}.${flippedChar}${sigB64.slice(1)}`;
      const tamperedClient = new HttpClient(urlA);
      tamperedClient.setCookie(SESSION_COOKIE_NAME, tamperedToken);
      const tamperedRes = await tamperedClient.get<ApiErrorPayload>('/api/auth/me');
      assert.equal(tamperedRes.status, 401);
      assert.equal(tamperedRes.data.error.code, 'SESSION_EXPIRED');

      // 5. Explicit logout MUST immediately reject replay of the saved signed cookie
      const logoutRes = await clientA.post<{ loggedOut: true }>('/api/auth/logout');
      assert.equal(logoutRes.status, 200);
      assert.equal(logoutRes.data.loggedOut, true);

      const replayAfterLogout = new HttpClient(urlA);
      replayAfterLogout.setCookie(SESSION_COOKIE_NAME, signedToken);
      const replayRes = await replayAfterLogout.get<ApiErrorPayload>('/api/auth/me');
      assert.equal(replayRes.status, 401);
      assert.equal(replayRes.data.error.code, 'SESSION_EXPIRED');

      // 6. Password reset changes passwordHash (rotating pvh) and invalidates old signed cookies
      //    even when DB sessions are cleared in stateless fallback mode
      const preResetClient = new HttpClient(urlA);
      const preResetLogin = await preResetClient.post<{ user: User }>('/api/auth/login', {
        email: 'maya@splitwiser.app',
        password: DEMO_USER_PASSWORD,
      });
      assert.equal(preResetLogin.status, 200);
      const preResetToken = preResetClient.getCookie(SESSION_COOKIE_NAME);
      assert.ok(preResetToken?.startsWith('sws1.'));

      const forgotRes = await new HttpClient(urlA).post<{ sent: true }>('/api/auth/forgot-password', {
        email: 'maya@splitwiser.app',
      });
      assert.equal(forgotRes.status, 200);

      const inboxRes = await new HttpClient(urlA).get<{ messages: DevEmailMessage[] }>(
        '/api/dev/inbox?email=maya%40splitwiser.app',
      );
      assert.equal(inboxRes.status, 200);
      const resetToken = inboxRes.data.messages[0]?.token;
      assert.ok(resetToken, 'Expected password reset token in dev inbox');

      const resetRes = await new HttpClient(urlA).post<{ reset: true }>('/api/auth/reset-password', {
        token: resetToken,
        newPassword: 'NewStrongPassword!2026',
      });
      assert.equal(resetRes.status, 200);
      assert.equal(resetRes.data.reset, true);

      // Ensure DB sessions are empty so verification hits stateless fallback + pvh check
      await dbA.repos.sessions.deleteAllForUser(maya.id);

      const replayPreReset = new HttpClient(urlA);
      replayPreReset.setCookie(SESSION_COOKIE_NAME, preResetToken);
      const replayPreResetRes = await replayPreReset.get<ApiErrorPayload>('/api/auth/me');
      assert.equal(replayPreResetRes.status, 401);
      assert.equal(replayPreResetRes.data.error.code, 'SESSION_EXPIRED');
    } finally {
      if (prevFallback === undefined) {
        delete process.env.STATELESS_SESSION_FALLBACK;
      } else {
        process.env.STATELESS_SESSION_FALLBACK = prevFallback;
      }
      clearRevokedSessionTokensForTest();
      await containerA.close();
      await containerB.close();
    }
  });
});
