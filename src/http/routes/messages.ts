import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { normalizePhone } from '../../domain/phone.js';
import { NotFoundError } from '../../domain/errors.js';
import type { HttpDependencies } from '../server.js';

const sendSchema = z
  .object({
    recipientId: z.string().min(1).optional(),
    to: z.string().min(1).optional(),
    text: z.string().optional(),
    songId: z.string().min(1).optional(),
    songUrl: z.url().optional(),
  })
  .refine((data) => Boolean(data.recipientId) !== Boolean(data.to), {
    message: 'Informe recipientId ou to (apenas um).',
  })
  .refine((data) => !(data.songId && data.songUrl), {
    message: 'Informe songId ou songUrl (apenas um).',
  });

const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
  phone: z.string().min(1).optional(),
});
const idSchema = z.object({ id: z.string().min(1) });

export function registerMessageRoutes(app: FastifyInstance, deps: HttpDependencies): void {
  app.post('/messages', async (request, reply) => {
    const message = await deps.sendSms.execute(sendSchema.parse(request.body));
    return reply.status(201).send(message);
  });

  app.get('/messages', async (request) => {
    const { limit, offset, phone } = listSchema.parse(request.query);
    return deps.messages.list(limit, { offset, ...(phone ? { phone: normalizePhone(phone) } : {}) });
  });

  app.get('/messages/:id', async (request) => {
    const { id } = idSchema.parse(request.params);
    const message = await deps.messages.findById(id);
    if (!message) throw new NotFoundError('Mensagem');
    return message;
  });

  app.post('/messages/:id/sync', async (request) => {
    const { id } = idSchema.parse(request.params);
    return deps.syncDeliveryStatus.execute(id);
  });

  app.post('/messages/:id/retry', async (request) => {
    const { id } = idSchema.parse(request.params);
    return deps.sendSms.retry(id);
  });

  app.get('/balance', async () => deps.balance.getBalance());
}
