import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { verifyPassword } from '../infrastructure/security/password.js';

export interface AuthConfig {
  /** Hash scrypt da senha do painel (PANEL_PASSWORD_HASH). */
  passwordHash: string;
  /** Segredo que assina as sessões (SESSION_SECRET). */
  sessionSecret: string;
}

const COOKIE_NAME = 'sms_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED_IPS = 10_000;

export class LoginRateLimiter {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  retryAfter(ip: string): number {
    const entry = this.failures.get(ip);
    if (!entry) return 0;
    if (entry.resetAt <= this.now()) {
      this.failures.delete(ip);
      return 0;
    }
    return entry.count >= MAX_FAILURES ? Math.ceil((entry.resetAt - this.now()) / 1000) : 0;
  }

  recordFailure(ip: string): void {
    const now = this.now();
    const entry = this.failures.get(ip);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      return;
    }
    if (this.failures.size >= MAX_TRACKED_IPS) this.prune(now);
    this.failures.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  }

  recordSuccess(ip: string): void {
    this.failures.delete(ip);
  }

  private prune(now: number): void {
    for (const [ip, entry] of this.failures) {
      if (entry.resetAt <= now) this.failures.delete(ip);
    }
    // Sob ataque com muitos IPs, descarta os mais antigos em vez de crescer sem limite.
    for (const ip of this.failures.keys()) {
      if (this.failures.size < MAX_TRACKED_IPS) break;
      this.failures.delete(ip);
    }
  }
}

function sign(expiresAt: number, config: AuthConfig): string {
  return createHmac('sha256', `${config.sessionSecret}:${config.passwordHash}`)
    .update(String(expiresAt))
    .digest('base64url');
}

export function createSessionToken(config: AuthConfig, now = Date.now()): string {
  const expiresAt = now + SESSION_TTL_MS;
  return `${expiresAt}.${sign(expiresAt, config)}`;
}

export function isValidSessionToken(token: string | undefined, config: AuthConfig, now = Date.now()): boolean {
  if (!token) return false;
  const [expires = '', signature = ''] = token.split('.');
  const expiresAt = Number(expires);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;

  const expected = Buffer.from(sign(expiresAt, config));
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function readSessionCookie(request: FastifyRequest): string | undefined {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === COOKIE_NAME) return value.join('=');
  }
  return undefined;
}

function sessionCookie(request: FastifyRequest, value: string, maxAgeSeconds: number): string {
  const attributes = [
    `${COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (request.protocol === 'https') attributes.push('Secure');
  return attributes.join('; ');
}

const loginSchema = z.object({ password: z.string().min(1).max(200) });

export function registerAuth(app: FastifyInstance, config: AuthConfig | null) {
  const limiter = new LoginRateLimiter();
  const isAuthenticated = (request: FastifyRequest) =>
    config === null || isValidSessionToken(readSessionCookie(request), config);

  app.get('/auth/session', async (request) => ({
    required: config !== null,
    authenticated: isAuthenticated(request),
  }));

  app.post('/auth/login', async (request, reply) => {
    if (config === null) return { authenticated: true };

    const blockedFor = limiter.retryAfter(request.ip);
    if (blockedFor > 0) {
      return reply
        .header('Retry-After', blockedFor)
        .status(429)
        .send({
          error: 'too_many_attempts',
          message: `Muitas tentativas. Tente de novo em ${Math.ceil(blockedFor / 60)} min.`,
        });
    }

    const { password } = loginSchema.parse(request.body);
    if (!(await verifyPassword(password, config.passwordHash))) {
      limiter.recordFailure(request.ip);
      request.log.warn({ ip: request.ip }, 'Tentativa de login com senha incorreta');
      return reply.status(401).send({ error: 'invalid_password', message: 'Senha incorreta.' });
    }

    limiter.recordSuccess(request.ip);
    reply.header('Set-Cookie', sessionCookie(request, createSessionToken(config), SESSION_TTL_MS / 1000));
    return { authenticated: true };
  });

  app.post('/auth/logout', async (request, reply) => {
    reply.header('Set-Cookie', sessionCookie(request, '', 0));
    return { authenticated: false };
  });

  return async function requireSession(request: FastifyRequest, reply: FastifyReply) {
    if (!isAuthenticated(request)) {
      return reply.status(401).send({ error: 'unauthorized', message: 'Faça login para continuar.' });
    }
  };
}
