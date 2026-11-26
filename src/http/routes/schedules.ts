import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { NotFoundError } from '../../domain/errors.js';
import type { HttpDependencies } from '../server.js';

const scheduleSchema = z
  .object({
    recipientId: z.string().min(1),
    songId: z.string().min(1).nullish(),
    text: z.string().max(1000).nullish(),
    time: z.string(),
    date: z.string().nullish(),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  })
  .transform((data) => ({
    ...data,
    songId: data.songId ?? null,
    text: data.text ?? null,
    date: data.date || null,
  }));

const idSchema = z.object({ id: z.string().min(1) });
const activeSchema = z.object({ active: z.boolean() });

const RUNS_LIMIT = 100;

export function registerScheduleRoutes(app: FastifyInstance, deps: HttpDependencies): void {
  app.get('/schedules', async () => {
    const schedules = await deps.schedules.list();
    const latest = await deps.schedules.latestRuns(schedules.map((schedule) => schedule.id));
    return schedules.map((schedule) => ({
      ...schedule,
      lastRun: latest.find((run) => run.scheduleId === schedule.id) ?? null,
    }));
  });

  app.post('/schedules', async (request, reply) => {
    const schedule = await deps.manageSchedules.create(scheduleSchema.parse(request.body));
    return reply.status(201).send(schedule);
  });

  app.put('/schedules/:id', async (request) => {
    const { id } = idSchema.parse(request.params);
    return deps.manageSchedules.update(id, scheduleSchema.parse(request.body));
  });

  /** Pausa ou retoma. */
  app.post('/schedules/:id/active', async (request) => {
    const { id } = idSchema.parse(request.params);
    return deps.manageSchedules.setActive(id, activeSchema.parse(request.body).active);
  });

  app.delete('/schedules/:id', async (request, reply) => {
    const { id } = idSchema.parse(request.params);
    if (!(await deps.schedules.delete(id))) throw new NotFoundError('Agendamento');
    return reply.status(204).send();
  });

  app.get('/schedules/:id/runs', async (request) => {
    const { id } = idSchema.parse(request.params);
    if (!(await deps.schedules.findById(id))) throw new NotFoundError('Agendamento');
    return deps.schedules.runs(id, RUNS_LIMIT);
  });
}
