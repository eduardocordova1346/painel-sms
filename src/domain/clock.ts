// Todo horário de negócio é calculado neste fuso, independentemente do relógio do servidor.
export const TIME_ZONE = 'America/Sao_Paulo';

export interface LocalDateTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 = domingo ... 6 = sábado */
  weekday: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_NAMES = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
});

export function toLocal(date: Date): LocalDateTime {
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? ''),
  };
}

export function fromLocal(year: number, month: number, day: number, hour: number, minute: number): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const local = toLocal(new Date(guess));
  const offset = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - guess;
  return new Date(guess - offset);
}

export interface DayPeriod {
  name: 'manhã' | 'tarde' | 'noite';
  greeting: 'bom dia' | 'boa tarde' | 'boa noite';
}

export function dayPeriod(hour: number): DayPeriod {
  if (hour >= 5 && hour < 12) return { name: 'manhã', greeting: 'bom dia' };
  if (hour >= 12 && hour < 18) return { name: 'tarde', greeting: 'boa tarde' };
  return { name: 'noite', greeting: 'boa noite' };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** Ex.: "sábado, 22/11/2026, 08:30 (horário de Brasília)" */
export function describeMoment(date: Date): string {
  const local = toLocal(date);
  return `${WEEKDAY_NAMES[local.weekday]}, ${pad(local.day)}/${pad(local.month)}/${local.year}, ${pad(local.hour)}:${pad(local.minute)} (horário de Brasília)`;
}
