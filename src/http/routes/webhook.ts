import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DeliveryUpdate } from '../../application/delivery-status.js';
import { parseSmsMaisDate } from '../../infrastructure/smsmais/smsmais-gateway.js';
import { safeEqual, type HttpDependencies } from '../server.js';

const itemSchema = z.looseObject({
  externalid: z.coerce.string().min(1),
  delivery: z.string().optional(),
  entrega: z.string().optional(),
  data_entrega: z.string().optional(),
});

const paramsSchema = z.object({ secret: z.string() });

export function registerWebhookRoutes(app: FastifyInstance, deps: HttpDependencies): void {
  app.post('/webhooks/smsmais/:secret', async (request, reply) => {
    const { secret } = paramsSchema.parse(request.params);
    if (!safeEqual(secret, deps.webhookSecret)) {
      return reply.status(401).send({ error: 'unauthorized' });
    }

    const items = Array.isArray(request.body) ? request.body : [request.body];
    const updates: DeliveryUpdate[] = [];
    for (const item of items) {
      const parsed = itemSchema.safeParse(item);
      const delivery = parsed.success ? (parsed.data.delivery ?? parsed.data.entrega) : undefined;
      if (!parsed.success || !delivery) {
        request.log.warn({ item }, 'Item de webhook ignorado: formato inesperado');
        continue;
      }
      updates.push({
        messageId: parsed.data.externalid,
        delivery,
        occurredAt: parseSmsMaisDate(parsed.data.data_entrega),
        raw: item,
      });
    }

    // Sempre 200: a SMS Mais reenvia o callback enquanto não receber sucesso.
    const applied = await deps.registerDeliveryUpdates.execute(updates);
    return { received: items.length, applied };
  });
}
