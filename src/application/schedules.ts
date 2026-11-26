import type {
  RecipientRepository,
  ScheduleData,
  ScheduleRepository,
  SongRepository,
} from '../contracts/repositories.js';
import { NotFoundError, ValidationError } from '../domain/errors.js';
import { MessageStatus, composeBody } from '../domain/message.js';
import {
  MAX_LATENESS_MS,
  RunStatus,
  nextOccurrence,
  validateTiming,
  type Schedule,
  type ScheduleRun,
  type ScheduleTiming,
} from '../domain/schedule.js';
import { shortenSongUrl } from '../domain/song-url.js';
import type { SendSms } from './send-sms.js';

export interface ScheduleInput extends ScheduleTiming {
  recipientId: string;
  songId: string | null;
  text: string | null;
}

/** Cria, altera, pausa e retoma agendamentos, validando o conteúdo como no envio manual. */
export class ManageSchedules {
  constructor(
    private readonly schedules: ScheduleRepository,
    private readonly recipients: RecipientRepository,
    private readonly songs: SongRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(input: ScheduleInput): Promise<Schedule> {
    return this.schedules.create(await this.prepare(input));
  }

  async update(id: string, input: ScheduleInput): Promise<Schedule> {
    const schedule = await this.schedules.update(id, await this.prepare(input));
    if (!schedule) throw new NotFoundError('Agendamento');
    return schedule;
  }

  async setActive(id: string, active: boolean): Promise<Schedule> {
    const current = await this.schedules.findById(id);
    if (!current) throw new NotFoundError('Agendamento');

    const nextRunAt = active ? this.upcoming(current) : null;
    const schedule = await this.schedules.update(id, { active, nextRunAt });
    if (!schedule) throw new NotFoundError('Agendamento');
    return schedule;
  }

  private async prepare(input: ScheduleInput): Promise<ScheduleData> {
    validateTiming(input);
    if (!(await this.recipients.findById(input.recipientId))) throw new NotFoundError('Destinatário');

    const song = input.songId ? await this.songs.findById(input.songId) : null;
    if (input.songId && !song) throw new NotFoundError('Música');

    const text = input.text?.trim() || null;
    composeBody(text, song ? shortenSongUrl(song.url) : null);

    const timing = {
      time: input.time,
      date: input.date,
      weekdays: input.date === null ? [...new Set(input.weekdays)].sort() : [],
    };
    return {
      ...timing,
      recipientId: input.recipientId,
      songId: input.songId,
      text,
      active: true,
      nextRunAt: this.upcoming(timing),
    };
  }

  private upcoming(timing: ScheduleTiming): Date {
    const next = nextOccurrence(timing, this.now());
    if (!next) {
      throw new ValidationError('schedule_in_past', 'Esse horário já passou. Escolha uma data e hora futuras.');
    }
    return next;
  }
}

/** Executa os agendamentos vencidos. Chamado periodicamente pelo relógio da aplicação. */
export class RunSchedules {
  constructor(
    private readonly schedules: ScheduleRepository,
    private readonly sendSms: SendSms,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async runDue(): Promise<ScheduleRun[]> {
    const now = this.now();
    const runs: ScheduleRun[] = [];

    for (const schedule of await this.schedules.due(now)) {
      const scheduledFor = schedule.nextRunAt;
      if (!scheduledFor) continue;
      // Reserva antes de enviar: se o processo cair no meio, o SMS não sai duas vezes.
      if (!(await this.schedules.claim(schedule.id, scheduledFor, nextOccurrence(schedule, now)))) continue;

      if (now.getTime() - scheduledFor.getTime() > MAX_LATENESS_MS) {
        runs.push(
          await this.schedules.addRun({
            scheduleId: schedule.id,
            status: RunStatus.Missed,
            detail: 'O servidor estava fora do ar no horário marcado; o envio foi pulado.',
            messageId: null,
          }),
        );
        continue;
      }
      runs.push(await this.send(schedule));
    }
    return runs;
  }

  private async send(schedule: Schedule): Promise<ScheduleRun> {
    try {
      const message = await this.sendSms.execute({
        recipientId: schedule.recipientId,
        ...(schedule.text ? { text: schedule.text } : {}),
        ...(schedule.songId ? { songId: schedule.songId } : {}),
      });
      const accepted = message.status === MessageStatus.Queued || message.status === MessageStatus.HeldNoBalance;
      return await this.schedules.addRun({
        scheduleId: schedule.id,
        status: accepted ? RunStatus.Sent : RunStatus.Failed,
        detail: accepted ? null : (message.error ?? message.status),
        messageId: message.id,
      });
    } catch (error) {
      return this.schedules.addRun({
        scheduleId: schedule.id,
        status: RunStatus.Failed,
        detail: error instanceof Error ? error.message : String(error),
        messageId: null,
      });
    }
  }
}
