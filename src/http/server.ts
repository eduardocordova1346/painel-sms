import { timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RegisterDeliveryUpdates, SyncDeliveryStatus } from '../application/delivery-status.js';
import type { GenerateMessage } from '../application/generate-message.js';
import type { ManageSchedules } from '../application/schedules.js';
import type { SendSms } from '../application/send-sms.js';
import type {
  AgentRepository,
  GenerationRepository,
  MessageRepository,
  RecipientRepository,
  ScheduleRepository,
  SongRepository,
} from '../contracts/repositories.js';
import type { BalanceReader } from '../contracts/sms-gateway.js';
import { GatewayError, NotFoundError, ValidationError } from '../domain/errors.js';
import { registerAuth, type AuthConfig } from './auth.js';
import { registerAgentRoutes } from './routes/agents.js';
import { registerCatalogRoutes } from './routes/catalog.js';
import { registerMessageRoutes } from './routes/messages.js';
import { registerScheduleRoutes } from './routes/schedules.js';
import { registerWebhookRoutes } from './routes/webhook.js';

export interface HttpDependencies {
  /** Senha do painel. Nulo ou ausente = sem login (só para desenvolvimento local). */
  auth?: AuthConfig | null;
  webhookSecret: string;
  sendSms: SendSms;
  syncDeliveryStatus: SyncDeliveryStatus;
  registerDeliveryUpdates: RegisterDeliveryUpdates;
  balance: BalanceReader;
  messages: MessageRepository;
  recipients: RecipientRepository;
  songs: SongRepository;
  agents: AgentRepository;
  generations: GenerationRepository;
  generateMessage: GenerateMessage;
  schedules: ScheduleRepository;
  manageSchedules: ManageSchedules;
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function buildServer(deps: HttpDependencies): FastifyInstance {
  const app = Fastify({ logger: true, trustProxy: true });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError) {
      return reply.status(422).send({ error: 'invalid_payload', issues: error.issues });
    }
    if (error instanceof ValidationError) {
      return reply.status(422).send({ error: error.code, message: error.message });
    }
    if (error instanceof NotFoundError) {
      return reply.status(404).send({ error: 'not_found', message: error.message });
    }
    if (error instanceof GatewayError) {
      return reply.status(502).send({ error: 'gateway_error', message: error.message });
    }

    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.status(status).send({ error: 'bad_request', message: (error as Error).message });
    }
    app.log.error(error);
    return reply.status(500).send({ error: 'internal_error' });
  });

  app.get('/health', async () => ({ status: 'ok' }));

  registerWebhookRoutes(app, deps);

  const requireSession = registerAuth(app, deps.auth ?? null);
  app.register(async (secured) => {
    secured.addHook('onRequest', requireSession);
    registerMessageRoutes(secured, deps);
    registerCatalogRoutes(secured, deps);
    registerAgentRoutes(secured, deps);
    registerScheduleRoutes(secured, deps);
  });

  return app;
}
