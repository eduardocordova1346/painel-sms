import type { Agent, Generation, GenerationMemory } from '../domain/agent.js';
import type { Message, MessageStatus, Recipient, Song } from '../domain/message.js';
import type { RunStatus, Schedule, ScheduleRun, ScheduleTiming } from '../domain/schedule.js';

export interface NewMessage {
  recipientId: string | null;
  songId: string | null;
  phone: string;
  text: string | null;
  songUrl: string | null;
  body: string;
}

export interface DispatchOutcome {
  status: MessageStatus;
  providerId?: string | null;
  error: string | null;
  sentAt?: Date;
}

export interface DeliveryRecord {
  delivery: string;
  source: 'webhook' | 'polling';
  raw: unknown;
  deliveredAt: Date | null;
}

export interface MessageRepository {
  create(data: NewMessage): Promise<Message>;
  findById(id: string): Promise<Message | null>;
  list(limit: number, filter?: { phone?: string; offset?: number }): Promise<Message[]>;
  /** Dentre os textos informados, quais já foram aceitos para envio em alguma mensagem. */
  sentTexts(texts: string[]): Promise<Set<string>>;
  countsByPhone(phones: string[]): Promise<Record<string, number>>;
  saveDispatchOutcome(id: string, outcome: DispatchOutcome): Promise<Message>;
  /** Grava o evento de entrega e atualiza a mensagem na mesma transação. */
  recordDelivery(id: string, record: DeliveryRecord): Promise<Message>;
}

export interface RecipientRepository {
  update(id: string, data: { name: string; phone: string }): Promise<Recipient>;
  create(data: { name: string; phone: string }): Promise<Recipient>;
  findById(id: string): Promise<Recipient | null>;
  findByPhone(phone: string): Promise<Recipient | null>;
  list(): Promise<Recipient[]>;
  /** Retorna false se não existia. As mensagens já enviadas são mantidas. */
  delete(id: string): Promise<boolean>;
}

export interface SongRepository {
  create(data: { title: string; url: string }): Promise<Song>;
  findById(id: string): Promise<Song | null>;
  list(): Promise<Song[]>;
  /** Retorna false se não existia. As mensagens já enviadas são mantidas. */
  delete(id: string): Promise<boolean>;
}

export interface AgentRepository {
  create(data: { name: string; persona: string }): Promise<Agent>;
  /** Retorna null se não existia. */
  update(id: string, data: { name: string; persona: string }): Promise<Agent | null>;
  findById(id: string): Promise<Agent | null>;
  list(): Promise<Agent[]>;
  /** Retorna false se não existia. */
  delete(id: string): Promise<boolean>;
}

export interface GenerationRepository {
  create(data: {
    agentId: string;
    text: string;
    instruction: string | null;
    embedding: number[];
  }): Promise<Generation>;
  /** Mais recentes primeiro, sem os vetores (para exibir). */
  listByAgent(agentId: string, limit: number): Promise<Generation[]>;
  /** Tudo o que o agente já escreveu, com os vetores, do mais recente ao mais antigo. */
  memoryOf(agentId: string): Promise<GenerationMemory[]>;
  saveEmbedding(id: string, embedding: number[]): Promise<void>;
  /** Os textos mais recentes de todos os agentes, sem os vetores. */
  listRecent(limit: number): Promise<Generation[]>;
  /** Retorna false se não existia. O agente deixa de lembrar desse texto. */
  delete(id: string): Promise<boolean>;
}

export interface ScheduleData extends ScheduleTiming {
  recipientId: string;
  songId: string | null;
  text: string | null;
  active: boolean;
  nextRunAt: Date | null;
}

export interface ScheduleRepository {
  create(data: ScheduleData): Promise<Schedule>;
  /** Retorna null se não existia. */
  update(id: string, data: Partial<ScheduleData>): Promise<Schedule | null>;
  findById(id: string): Promise<Schedule | null>;
  list(): Promise<Schedule[]>;
  /** Retorna false se não existia. */
  delete(id: string): Promise<boolean>;
  /** Ativos com execução marcada até `now`. */
  due(now: Date): Promise<Schedule[]>;
  /**
   * Reserva a execução: avança a próxima data só se ninguém a reservou antes.
   * Retorna false se outra execução chegou primeiro.
   */
  claim(id: string, expected: Date, next: Date | null): Promise<boolean>;
  addRun(run: {
    scheduleId: string;
    status: RunStatus;
    detail: string | null;
    messageId: string | null;
  }): Promise<ScheduleRun>;
  /** Mais recentes primeiro. */
  runs(scheduleId: string, limit: number): Promise<ScheduleRun[]>;
  /** A execução mais recente de cada agendamento informado. */
  latestRuns(scheduleIds: string[]): Promise<ScheduleRun[]>;
  /** Textos de agendamentos que ainda vão executar. */
  pendingTexts(): Promise<Set<string>>;
}
