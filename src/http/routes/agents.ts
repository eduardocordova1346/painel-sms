import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { NotFoundError } from '../../domain/errors.js';
import type { HttpDependencies } from '../server.js';

const agentSchema = z.object({
  name: z.string().trim().min(1).max(60),
  persona: z.string().trim().min(10, 'Descreva a persona com pelo menos 10 caracteres.').max(4000),
});

const generateSchema = z
  .object({
    instruction: z.string().trim().max(500).optional(),
    /** Horário em que o SMS será enviado (HH:MM, Brasília); sem ele, vale a hora atual. */
    sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    songId: z.string().min(1).optional(),
    songUrl: z.url().optional(),
  })
  .refine((data) => !(data.songId && data.songUrl), {
    message: 'Informe songId ou songUrl (apenas um).',
  });

const idSchema = z.object({ id: z.string().min(1) });

const HISTORY_LIMIT = 200;

export function registerAgentRoutes(app: FastifyInstance, deps: HttpDependencies): void {
  app.get('/agents', async () => deps.agents.list());

  app.post('/agents', async (request, reply) => {
    const data = agentSchema.parse(request.body);
    return reply.status(201).send(await deps.agents.create(data));
  });

  app.put('/agents/:id', async (request) => {
    const { id } = idSchema.parse(request.params);
    const agent = await deps.agents.update(id, agentSchema.parse(request.body));
    if (!agent) throw new NotFoundError('Agente');
    return agent;
  });

  app.delete('/agents/:id', async (request, reply) => {
    const { id } = idSchema.parse(request.params);
    if (!(await deps.agents.delete(id))) throw new NotFoundError('Agente');
    return reply.status(204).send();
  });

  app.get('/agents/:id/generations', async (request) => {
    const { id } = idSchema.parse(request.params);
    if (!(await deps.agents.findById(id))) throw new NotFoundError('Agente');
    const generations = await deps.generations.listByAgent(id, HISTORY_LIMIT);
    const sent = await deps.messages.sentTexts(generations.map((generation) => generation.text));
    return generations.map((generation) => ({ ...generation, sent: sent.has(generation.text) }));
  });

  app.get('/generations/unsent', async () => {
    const generations = await deps.generations.listRecent(HISTORY_LIMIT);
    const sent = await deps.messages.sentTexts(generations.map((generation) => generation.text));
    const scheduled = await deps.schedules.pendingTexts();
    return generations.filter((generation) => !sent.has(generation.text) && !scheduled.has(generation.text));
  });

  app.delete('/generations/:id', async (request, reply) => {
    const { id } = idSchema.parse(request.params);
    if (!(await deps.generations.delete(id))) throw new NotFoundError('Texto gerado');
    return reply.status(204).send();
  });

  app.post('/agents/:id/generate', async (request) => {
    const { id } = idSchema.parse(request.params);
    const data = generateSchema.parse(request.body ?? {});
    return deps.generateMessage.execute({ agentId: id, ...data });
  });
}
