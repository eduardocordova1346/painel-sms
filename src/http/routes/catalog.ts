import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { NotFoundError, ValidationError } from '../../domain/errors.js';
import { normalizePhone } from '../../domain/phone.js';
import { shortenSongUrl } from '../../domain/song-url.js';
import type { HttpDependencies } from '../server.js';

const recipientSchema = z.object({
  name: z.string().trim().min(1),
  phone: z.string().min(1),
});

const songSchema = z.object({
  title: z.string().trim().min(1),
  url: z.url(),
});

const idSchema = z.object({ id: z.string().min(1) });

export function registerCatalogRoutes(app: FastifyInstance, deps: HttpDependencies): void {
  app.post('/recipients', async (request, reply) => {
    const data = recipientSchema.parse(request.body);
    const phone = normalizePhone(data.phone);
    if (await deps.recipients.findByPhone(phone)) {
      throw new ValidationError('duplicate_phone', 'Já existe um destinatário com esse número.');
    }
    return reply.status(201).send(await deps.recipients.create({ name: data.name, phone }));
  });

  app.get('/recipients', async () => {
    const recipients = await deps.recipients.list();
    const counts = await deps.messages.countsByPhone(recipients.map((recipient) => recipient.phone));
    return recipients.map((recipient) => ({ ...recipient, messageCount: counts[recipient.phone] ?? 0 }));
  });

  app.put('/recipients/:id', async (request) => {
    const { id } = idSchema.parse(request.params);
    const data = recipientSchema.parse(request.body);
    const phone = normalizePhone(data.phone);
    if (!(await deps.recipients.findById(id))) throw new NotFoundError('Destinatário');
    const existing = await deps.recipients.findByPhone(phone);
    if (existing && existing.id !== id) {
      throw new ValidationError('duplicate_phone', 'Já existe um destinatário com esse número.');
    }
    return deps.recipients.update(id, { name: data.name, phone });
  });

  app.delete('/recipients/:id', async (request, reply) => {
    const { id } = idSchema.parse(request.params);
    if (!(await deps.recipients.delete(id))) throw new NotFoundError('Destinatário');
    return reply.status(204).send();
  });

  app.post('/songs', async (request, reply) => {
    const data = songSchema.parse(request.body);
    const song = await deps.songs.create({ title: data.title, url: shortenSongUrl(data.url) });
    return reply.status(201).send(song);
  });

  app.get('/songs', async () => deps.songs.list());

  app.delete('/songs/:id', async (request, reply) => {
    const { id } = idSchema.parse(request.params);
    if (!(await deps.songs.delete(id))) throw new NotFoundError('Música');
    return reply.status(204).send();
  });
}
