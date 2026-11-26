import { PrismaClient } from '@prisma/client';
import { RegisterDeliveryUpdates, SyncDeliveryStatus } from './application/delivery-status.js';
import { GenerateMessage } from './application/generate-message.js';
import { ManageSchedules, RunSchedules } from './application/schedules.js';
import { SendSms } from './application/send-sms.js';
import { loadEnv } from './config/env.js';
import { buildServer } from './http/server.js';
import { OpenAiTextEmbedder } from './infrastructure/openai/openai-text-embedder.js';
import { OpenAiTextGenerator } from './infrastructure/openai/openai-text-generator.js';
import {
  PrismaAgentRepository,
  PrismaGenerationRepository,
  PrismaMessageRepository,
  PrismaRecipientRepository,
  PrismaScheduleRepository,
  PrismaSongRepository,
} from './infrastructure/prisma/repositories.js';
import { SmsMaisGateway } from './infrastructure/smsmais/smsmais-gateway.js';

const env = loadEnv();
const prisma = new PrismaClient();

const gateway = new SmsMaisGateway(env.SMSMAIS_BASE_URL, env.SMSMAIS_TOKEN);
const messages = new PrismaMessageRepository(prisma);
const recipients = new PrismaRecipientRepository(prisma);
const songs = new PrismaSongRepository(prisma);
const agents = new PrismaAgentRepository(prisma);
const generations = new PrismaGenerationRepository(prisma);
const schedules = new PrismaScheduleRepository(prisma);
const sendSms = new SendSms(gateway, messages, recipients, songs);
const runSchedules = new RunSchedules(schedules, sendSms);
const textGenerator = new OpenAiTextGenerator(
  env.OPENAI_BASE_URL,
  env.OPENAI_API_KEY,
  env.OPENAI_MODEL,
);

const textEmbedder = new OpenAiTextEmbedder(
  env.OPENAI_BASE_URL,
  env.OPENAI_API_KEY,
  env.OPENAI_EMBEDDING_MODEL,
);

const app = buildServer({
  auth: env.PANEL_PASSWORD_HASH
    ? { passwordHash: env.PANEL_PASSWORD_HASH, sessionSecret: env.SESSION_SECRET }
    : null,
  webhookSecret: env.WEBHOOK_SECRET,
  sendSms,
  syncDeliveryStatus: new SyncDeliveryStatus(gateway, messages),
  registerDeliveryUpdates: new RegisterDeliveryUpdates(messages),
  balance: gateway,
  messages,
  recipients,
  songs,
  agents,
  generations,
  generateMessage: new GenerateMessage(textGenerator, textEmbedder, agents, songs, generations),
  schedules,
  manageSchedules: new ManageSchedules(schedules, recipients, songs),
});

const SCHEDULE_TICK_MS = 30_000;
let scheduleTickRunning = false;

async function scheduleTick(): Promise<void> {
  if (scheduleTickRunning) return;
  scheduleTickRunning = true;
  try {
    for (const run of await runSchedules.runDue()) {
      app.log.info({ scheduleId: run.scheduleId, status: run.status, detail: run.detail }, 'Agendamento executado');
    }
  } catch (error) {
    app.log.error(error, 'Falha ao executar agendamentos');
  } finally {
    scheduleTickRunning = false;
  }
}
const scheduleTimer = setInterval(scheduleTick, SCHEDULE_TICK_MS);

async function shutdown(): Promise<void> {
  clearInterval(scheduleTimer);
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

try {
  await app.listen({ host: '0.0.0.0', port: env.PORT });
  if (!env.PANEL_PASSWORD_HASH) {
    app.log.warn('PANEL_PASSWORD_HASH vazio: painel SEM senha. Use assim apenas na sua máquina.');
  }
  if (!env.SMSMAIS_TOKEN) {
    app.log.warn('SMSMAIS_TOKEN vazio: os envios vão falhar até você configurar o token no .env.');
  }
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
