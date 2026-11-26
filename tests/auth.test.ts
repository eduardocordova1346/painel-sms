import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadEnv } from '../src/config/env.js';
import { LoginRateLimiter, createSessionToken, isValidSessionToken } from '../src/http/auth.js';
import { buildServer, type HttpDependencies } from '../src/http/server.js';
import { hashPassword, isPasswordHash, verifyPassword } from '../src/infrastructure/security/password.js';

const PASSWORD = 'uma-senha-bem-comprida';
const SECRET = 'segredo-de-sessao-com-mais-de-32-caracteres';

async function setup(withAuth = true) {
  const passwordHash = await hashPassword(PASSWORD);
  const deps = {
    auth: withAuth ? { passwordHash, sessionSecret: SECRET } : null,
    webhookSecret: 'segredo-do-webhook-1234567890',
    songs: { list: async () => [{ id: 's1' }] },
    registerDeliveryUpdates: { execute: async () => 0 },
  } as unknown as HttpDependencies;
  const app = buildServer(deps);
  const login = (password: string, ip = '10.0.0.1') =>
    app.inject({ method: 'POST', url: '/auth/login', payload: { password }, remoteAddress: ip });
  return { app, login, passwordHash };
}

function cookieOf(response: { headers: Record<string, unknown> }): string {
  return String(response.headers['set-cookie']).split(';')[0]!;
}

test('hash de senha: formato sem "$", verificação e sal aleatório', async () => {
  const first = await hashPassword(PASSWORD);
  const second = await hashPassword(PASSWORD);

  assert.ok(isPasswordHash(first));
  assert.ok(!first.includes('$'));
  assert.ok(!first.includes(PASSWORD));
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(PASSWORD, first), true);
  assert.equal(await verifyPassword('senha-errada-qualquer', first), false);
  assert.equal(await verifyPassword(PASSWORD, 'texto-que-nao-e-hash'), false);
});

test('sem sessão as rotas da API respondem 401; health e sessão ficam abertos', async () => {
  const { app } = await setup();

  assert.equal((await app.inject({ url: '/songs' })).statusCode, 401);
  assert.equal((await app.inject({ url: '/agents' })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/messages', payload: {} })).statusCode, 401);
  assert.equal((await app.inject({ url: '/health' })).statusCode, 200);
  assert.deepEqual((await app.inject({ url: '/auth/session' })).json(), { required: true, authenticated: false });
});

test('login com a senha certa libera a API por cookie HttpOnly', async () => {
  const { app, login } = await setup();
  const response = await login(PASSWORD);
  const setCookie = String(response.headers['set-cookie']);

  assert.equal(response.statusCode, 200);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.doesNotMatch(setCookie, /Secure/);

  const cookie = cookieOf(response);
  assert.equal((await app.inject({ url: '/songs', headers: { cookie } })).statusCode, 200);
  assert.deepEqual((await app.inject({ url: '/auth/session', headers: { cookie } })).json(), {
    required: true,
    authenticated: true,
  });
});

test('atrás de HTTPS o cookie sai marcado como Secure', async () => {
  const { app } = await setup();
  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { password: PASSWORD },
    headers: { 'x-forwarded-proto': 'https' },
  });
  assert.match(String(response.headers['set-cookie']), /Secure/);
});

test('senha errada e cookie forjado não entram', async () => {
  const { app, login } = await setup();

  assert.equal((await login('senha-errada')).statusCode, 401);
  const forged = `sms_session=${Date.now() + 100000}.assinatura-falsa`;
  assert.equal((await app.inject({ url: '/songs', headers: { cookie: forged } })).statusCode, 401);
});

test('bloqueia o IP depois de 5 senhas erradas, sem afetar outros IPs', async () => {
  const { login } = await setup();

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    assert.equal((await login('errada', '10.0.0.9')).statusCode, 401);
  }
  const blocked = await login(PASSWORD, '10.0.0.9');
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  assert.equal((await login(PASSWORD, '10.0.0.10')).statusCode, 200);
});

test('limitador: a janela expira e o acerto zera a contagem', () => {
  let now = 0;
  const limiter = new LoginRateLimiter(() => now);

  for (let i = 0; i < 4; i += 1) limiter.recordFailure('a');
  assert.equal(limiter.retryAfter('a'), 0);
  limiter.recordFailure('a');
  assert.equal(limiter.retryAfter('a'), 15 * 60);
  now = 15 * 60 * 1000;
  assert.equal(limiter.retryAfter('a'), 0);

  for (let i = 0; i < 4; i += 1) limiter.recordFailure('b');
  limiter.recordSuccess('b');
  limiter.recordFailure('b');
  assert.equal(limiter.retryAfter('b'), 0);
});

test('sessão expira e é invalidada ao trocar a senha ou o segredo', async () => {
  const config = { passwordHash: await hashPassword(PASSWORD), sessionSecret: SECRET };
  const token = createSessionToken(config, 1000);
  const week = 7 * 24 * 60 * 60 * 1000;

  assert.equal(isValidSessionToken(token, config, 2000), true);
  assert.equal(isValidSessionToken(token, config, 1000 + week), false);
  assert.equal(isValidSessionToken(token, { ...config, sessionSecret: `${SECRET}x` }, 2000), false);
  assert.equal(isValidSessionToken(token, { ...config, passwordHash: await hashPassword('outra-senha-longa') }, 2000), false);
  assert.equal(isValidSessionToken(undefined, config), false);
});

test('logout apaga o cookie', async () => {
  const { app } = await setup();
  const response = await app.inject({ method: 'POST', url: '/auth/logout' });
  assert.match(String(response.headers['set-cookie']), /sms_session=;.*Max-Age=0/);
});

test('sem senha configurada (desenvolvimento) a API fica aberta', async () => {
  const { app } = await setup(false);

  assert.equal((await app.inject({ url: '/songs' })).statusCode, 200);
  assert.deepEqual((await app.inject({ url: '/auth/session' })).json(), { required: false, authenticated: true });
});

test('configuração: produção exige senha, e senha exige segredo de sessão', async () => {
  const base = { DATABASE_URL: 'postgresql://x', WEBHOOK_SECRET: 'segredo-do-webhook-1234567890' };
  const hash = await hashPassword(PASSWORD);

  assert.throws(() => loadEnv({ ...base, NODE_ENV: 'production' }), /PANEL_PASSWORD_HASH/);
  assert.throws(() => loadEnv({ ...base, PANEL_PASSWORD_HASH: hash }), /SESSION_SECRET/);
  assert.throws(() => loadEnv({ ...base, PANEL_PASSWORD_HASH: 'senha-em-texto-puro' }), /PANEL_PASSWORD_HASH/);
  assert.equal(loadEnv({ ...base, NODE_ENV: 'production', PANEL_PASSWORD_HASH: hash, SESSION_SECRET: SECRET }).NODE_ENV, 'production');
  assert.equal(loadEnv(base).PANEL_PASSWORD_HASH, '');
});
