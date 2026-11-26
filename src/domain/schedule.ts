import { fromLocal, toLocal } from './clock.js';
import { ValidationError } from './errors.js';

export interface ScheduleTiming {
  /** HH:MM, horário de Brasília */
  time: string;
  /** YYYY-MM-DD; preenchido só no envio único */
  date: string | null;
  /** Dias da semana do envio recorrente (0 = domingo); vazio no envio único */
  weekdays: number[];
}

export interface Schedule extends ScheduleTiming {
  id: string;
  recipientId: string;
  songId: string | null;
  /** Texto pronto e aprovado; nulo quando o envio é só a música */
  text: string | null;
  active: boolean;
  /** Próxima execução; nulo quando pausado ou já concluído */
  nextRunAt: Date | null;
  createdAt: Date;
}

export const RunStatus = {
  Sent: 'sent',
  Failed: 'failed',
  /** O servidor estava fora do ar na hora marcada e o atraso passou do limite. */
  Missed: 'missed',
} as const;

export type RunStatus = (typeof RunStatus)[keyof typeof RunStatus];

export interface ScheduleRun {
  id: string;
  scheduleId: string;
  status: RunStatus;
  /** Motivo da falha, quando houve */
  detail: string | null;
  messageId: string | null;
  ranAt: Date;
}

// Um "bom dia" que só consegue sair horas depois não deve sair.
export const MAX_LATENESS_MS = 60 * 60 * 1000;

function parseTime(time: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) throw new ValidationError('invalid_time', 'Horário inválido. Use HH:MM.');
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function validateTiming(timing: ScheduleTiming): void {
  parseTime(timing.time);
  if (timing.date !== null) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(timing.date);
    const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
    if (!date || date.toISOString().slice(0, 10) !== timing.date) {
      throw new ValidationError('invalid_date', 'Data inválida. Use AAAA-MM-DD.');
    }
    return;
  }
  const valid = timing.weekdays.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  if (timing.weekdays.length === 0 || !valid) {
    throw new ValidationError('invalid_weekdays', 'Escolha ao menos um dia da semana.');
  }
}

/** Próximo horário de execução estritamente depois de `after`; nulo se não há mais nenhum. */
export function nextOccurrence(timing: ScheduleTiming, after: Date): Date | null {
  const { hour, minute } = parseTime(timing.time);

  if (timing.date !== null) {
    const [year = 0, month = 0, day = 0] = timing.date.split('-').map(Number);
    const moment = fromLocal(year, month, day, hour, minute);
    return moment.getTime() > after.getTime() ? moment : null;
  }

  const today = toLocal(after);
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    if (!timing.weekdays.includes(day.getUTCDay())) continue;
    const moment = fromLocal(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hour, minute);
    if (moment.getTime() > after.getTime()) return moment;
  }
  return null;
}
