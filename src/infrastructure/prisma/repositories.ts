import { NotFoundError, ValidationError } from '../../domain/errors.js';
import type { Message as MessageRow, Prisma, PrismaClient } from '@prisma/client';
import type {
  AgentRepository,
  ScheduleData,
  ScheduleRepository,
  DeliveryRecord,
  GenerationRepository,
  DispatchOutcome,
  MessageRepository,
  NewMessage,
  RecipientRepository,
  SongRepository,
} from '../../contracts/repositories.js';
import type { Agent, Generation, GenerationMemory } from '../../domain/agent.js';
import type { Message, MessageStatus, Recipient, Song } from '../../domain/message.js';
import type { RunStatus, Schedule, ScheduleRun } from '../../domain/schedule.js';

function toMessage(row: MessageRow): Message {
  return { ...row, status: row.status as MessageStatus };
}

export class PrismaMessageRepository implements MessageRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(data: NewMessage): Promise<Message> {
    return toMessage(await this.prisma.message.create({ data }));
  }

  async findById(id: string): Promise<Message | null> {
    const row = await this.prisma.message.findUnique({ where: { id } });
    return row ? toMessage(row) : null;
  }

  async list(limit: number, filter: { phone?: string; offset?: number } = {}): Promise<Message[]> {
    const rows = await this.prisma.message.findMany({
      where: filter.phone ? { phone: filter.phone } : {},
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: filter.offset ?? 0,
      take: limit,
    });
    return rows.map(toMessage);
  }

  async sentTexts(texts: string[]): Promise<Set<string>> {
    if (!texts.length) return new Set();
    const rows = await this.prisma.message.findMany({
      where: { text: { in: texts }, status: { in: ['queued', 'held_no_balance'] } },
      select: { text: true },
      distinct: ['text'],
    });
    return new Set(rows.flatMap((row) => (row.text ? [row.text] : [])));
  }

  async countsByPhone(phones: string[]): Promise<Record<string, number>> {
    if (!phones.length) return {};
    const rows = await this.prisma.message.groupBy({
      by: ['phone'], where: { phone: { in: phones } }, _count: { _all: true },
    });
    return Object.fromEntries(rows.map((row) => [row.phone, row._count._all]));
  }

  async saveDispatchOutcome(id: string, outcome: DispatchOutcome): Promise<Message> {
    return toMessage(await this.prisma.message.update({ where: { id }, data: outcome }));
  }

  async recordDelivery(id: string, record: DeliveryRecord): Promise<Message> {
    const [, row] = await this.prisma.$transaction([
      this.prisma.deliveryEvent.create({
        data: {
          messageId: id,
          delivery: record.delivery,
          source: record.source,
          raw: (record.raw ?? {}) as Prisma.InputJsonValue,
        },
      }),
      this.prisma.message.update({
        where: { id },
        data: {
          delivery: record.delivery,
          ...(record.deliveredAt ? { deliveredAt: record.deliveredAt } : {}),
        },
      }),
    ]);
    return toMessage(row);
  }
}

export class PrismaRecipientRepository implements RecipientRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(data: { name: string; phone: string }): Promise<Recipient> {
    return this.prisma.recipient.create({ data });
  }

  findById(id: string): Promise<Recipient | null> {
    return this.prisma.recipient.findUnique({ where: { id } });
  }

  findByPhone(phone: string): Promise<Recipient | null> {
    return this.prisma.recipient.findUnique({ where: { phone } });
  }

  list(): Promise<Recipient[]> {
    return this.prisma.recipient.findMany({ orderBy: { name: 'asc' } });
  }

  async update(id: string, data: { name: string; phone: string }): Promise<Recipient> {
    try {
      return await this.prisma.recipient.update({ where: { id }, data });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'P2002') throw new ValidationError('duplicate_phone', 'Já existe um destinatário com esse número.');
      if (code === 'P2025') throw new NotFoundError('Destinatário');
      throw error;
    }
  }

  async delete(id: string): Promise<boolean> {
    const { count } = await this.prisma.recipient.deleteMany({ where: { id } });
    return count > 0;
  }
}

export class PrismaSongRepository implements SongRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(data: { title: string; url: string }): Promise<Song> {
    return this.prisma.song.create({ data });
  }

  findById(id: string): Promise<Song | null> {
    return this.prisma.song.findUnique({ where: { id } });
  }

  list(): Promise<Song[]> {
    return this.prisma.song.findMany({ orderBy: { title: 'asc' } });
  }

  async delete(id: string): Promise<boolean> {
    const { count } = await this.prisma.song.deleteMany({ where: { id } });
    return count > 0;
  }
}

export class PrismaAgentRepository implements AgentRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(data: { name: string; persona: string }): Promise<Agent> {
    return this.prisma.agent.create({ data });
  }

  async update(id: string, data: { name: string; persona: string }): Promise<Agent | null> {
    const { count } = await this.prisma.agent.updateMany({ where: { id }, data });
    return count > 0 ? this.findById(id) : null;
  }

  findById(id: string): Promise<Agent | null> {
    return this.prisma.agent.findUnique({ where: { id } });
  }

  list(): Promise<Agent[]> {
    return this.prisma.agent.findMany({ orderBy: { name: 'asc' } });
  }

  async delete(id: string): Promise<boolean> {
    const { count } = await this.prisma.agent.deleteMany({ where: { id } });
    return count > 0;
  }
}

const GENERATION_FIELDS = {
  id: true,
  agentId: true,
  text: true,
  instruction: true,
  createdAt: true,
} as const;

export class PrismaGenerationRepository implements GenerationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(data: {
    agentId: string;
    text: string;
    instruction: string | null;
    embedding: number[];
  }): Promise<Generation> {
    return this.prisma.generation.create({ data, select: GENERATION_FIELDS });
  }

  listByAgent(agentId: string, limit: number): Promise<Generation[]> {
    return this.prisma.generation.findMany({
      where: { agentId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: GENERATION_FIELDS,
    });
  }

  memoryOf(agentId: string): Promise<GenerationMemory[]> {
    return this.prisma.generation.findMany({
      where: { agentId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, text: true, embedding: true },
    });
  }

  async saveEmbedding(id: string, embedding: number[]): Promise<void> {
    await this.prisma.generation.update({ where: { id }, data: { embedding } });
  }

  listRecent(limit: number): Promise<Generation[]> {
    return this.prisma.generation.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: GENERATION_FIELDS,
    });
  }

  async delete(id: string): Promise<boolean> {
    const { count } = await this.prisma.generation.deleteMany({ where: { id } });
    return count > 0;
  }
}

export class PrismaScheduleRepository implements ScheduleRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(data: ScheduleData): Promise<Schedule> {
    return this.prisma.schedule.create({ data });
  }

  async update(id: string, data: Partial<ScheduleData>): Promise<Schedule | null> {
    const { count } = await this.prisma.schedule.updateMany({ where: { id }, data });
    return count > 0 ? this.findById(id) : null;
  }

  findById(id: string): Promise<Schedule | null> {
    return this.prisma.schedule.findUnique({ where: { id } });
  }

  list(): Promise<Schedule[]> {
    return this.prisma.schedule.findMany({
      orderBy: [{ active: 'desc' }, { nextRunAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
    });
  }

  async delete(id: string): Promise<boolean> {
    const { count } = await this.prisma.schedule.deleteMany({ where: { id } });
    return count > 0;
  }

  due(now: Date): Promise<Schedule[]> {
    return this.prisma.schedule.findMany({
      where: { active: true, nextRunAt: { lte: now } },
      orderBy: { nextRunAt: 'asc' },
    });
  }

  async claim(id: string, expected: Date, next: Date | null): Promise<boolean> {
    const { count } = await this.prisma.schedule.updateMany({
      where: { id, active: true, nextRunAt: expected },
      data: { nextRunAt: next, active: next !== null },
    });
    return count > 0;
  }

  async addRun(run: {
    scheduleId: string;
    status: RunStatus;
    detail: string | null;
    messageId: string | null;
  }): Promise<ScheduleRun> {
    return toRun(await this.prisma.scheduleRun.create({ data: run }));
  }

  async runs(scheduleId: string, limit: number): Promise<ScheduleRun[]> {
    const rows = await this.prisma.scheduleRun.findMany({
      where: { scheduleId },
      orderBy: [{ ranAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toRun);
  }

  async latestRuns(scheduleIds: string[]): Promise<ScheduleRun[]> {
    if (!scheduleIds.length) return [];
    const rows = await this.prisma.scheduleRun.findMany({
      where: { scheduleId: { in: scheduleIds } },
      orderBy: [{ scheduleId: 'asc' }, { ranAt: 'desc' }],
      distinct: ['scheduleId'],
    });
    return rows.map(toRun);
  }

  async pendingTexts(): Promise<Set<string>> {
    const rows = await this.prisma.schedule.findMany({
      where: { active: true, nextRunAt: { not: null }, text: { not: null } },
      select: { text: true },
    });
    return new Set(rows.flatMap((row) => (row.text ? [row.text] : [])));
  }
}

function toRun<T extends { status: string }>(row: T): T & { status: RunStatus } {
  return { ...row, status: row.status as RunStatus };
}
