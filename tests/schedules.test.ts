import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ManageSchedules, RunSchedules } from '../src/application/schedules.js';
import type { SendSms } from '../src/application/send-sms.js';
import type {
  RecipientRepository,
  ScheduleData,
  ScheduleRepository,
  SongRepository,
} from '../src/contracts/repositories.js';
import { dayPeriod, describeMoment, fromLocal, toLocal } from '../src/domain/clock.js';
import { NotFoundError, ValidationError } from '../src/domain/errors.js';
import { nextOccurrence, type Schedule } from '../src/domain/schedule.js';

// 22/11/2026 é domingo. Brasília fica 3 horas atrás do UTC.
const utc = (iso: string) => new Date(`${iso}:00Z`);

test('relógio: converte para o horário de Brasília sem depender do fuso do servidor', () => {
  assert.deepEqual(toLocal(utc('2026-11-22T11:30')), { year: 2026, month: 11, day: 22, hour: 8, minute: 30, weekday: 0 });
  assert.deepEqual(toLocal(utc('2026-11-23T02:00')), { year: 2026, month: 11, day: 22, hour: 23, minute: 0, weekday: 0 });
  assert.equal(fromLocal(2026, 11, 22, 8, 30).toISOString(), '2026-11-22T11:30:00.000Z');
  assert.equal(fromLocal(2026, 12, 31, 23, 59).toISOString(), '2027-01-01T02:59:00.000Z');
  assert.equal(describeMoment(utc('2026-11-22T11:30')), 'domingo, 22/11/2026, 08:30 (horário de Brasília)');
});

test('período do dia e cumprimento', () => {
  assert.equal(dayPeriod(5).greeting, 'bom dia');
  assert.equal(dayPeriod(11).greeting, 'bom dia');
  assert.equal(dayPeriod(12).greeting, 'boa tarde');
  assert.equal(dayPeriod(17).greeting, 'boa tarde');
  assert.equal(dayPeriod(18).greeting, 'boa noite');
  assert.equal(dayPeriod(0).greeting, 'boa noite');
  assert.equal(dayPeriod(4).greeting, 'boa noite');
});

test('próxima execução: envio único', () => {
  const timing = { time: '08:30', date: '2026-11-22', weekdays: [] };

  assert.equal(nextOccurrence(timing, utc('2026-11-22T11:00'))?.toISOString(), '2026-11-22T11:30:00.000Z');
  assert.equal(nextOccurrence(timing, utc('2026-11-22T11:30')), null);
  assert.equal(nextOccurrence(timing, utc('2026-11-23T00:00')), null);
});

test('próxima execução: recorrente por dia da semana', () => {
  const everyDay = { time: '08:30', date: null, weekdays: [0, 1, 2, 3, 4, 5, 6] };
  const weekdaysOnly = { time: '08:30', date: null, weekdays: [1, 3] };

  // 08:00 de domingo em Brasília: ainda sai hoje.
  assert.equal(nextOccurrence(everyDay, utc('2026-11-22T11:00'))?.toISOString(), '2026-11-22T11:30:00.000Z');
  // Exatamente no horário: só amanhã.
  assert.equal(nextOccurrence(everyDay, utc('2026-11-22T11:30'))?.toISOString(), '2026-11-23T11:30:00.000Z');
  // Domingo -> próxima segunda; segunda depois do horário -> quarta.
  assert.equal(nextOccurrence(weekdaysOnly, utc('2026-11-22T11:00'))?.toISOString(), '2026-11-23T11:30:00.000Z');
  assert.equal(nextOccurrence(weekdaysOnly, utc('2026-11-23T12:00'))?.toISOString(), '2026-11-25T11:30:00.000Z');
  // 23:00 de domingo em Brasília já é segunda em UTC: o dia que vale é o de Brasília.
  const lateNight = { time: '23:30', date: null, weekdays: [0] };
  assert.equal(nextOccurrence(lateNight, utc('2026-11-23T02:00'))?.toISOString(), '2026-11-23T02:30:00.000Z');
});

function setup(now: Date) {
  const stored: Schedule[] = [];
  const runs: { scheduleId: string; status: string; detail: string | null; messageId: string | null }[] = [];
  const sent: unknown[] = [];
  let nextStatus = 'queued';
  let failWith: Error | null = null;

  const schedules = {
    create: async (data: ScheduleData) => {
      const schedule = { id: `s${stored.length + 1}`, createdAt: now, ...data };
      stored.push(schedule);
      return schedule;
    },
    update: async (id: string, data: Partial<ScheduleData>) => {
      const schedule = stored.find((item) => item.id === id);
      if (!schedule) return null;
      Object.assign(schedule, data);
      return schedule;
    },
    findById: async (id: string) => stored.find((item) => item.id === id) ?? null,
    due: async (moment: Date) =>
      stored.filter((item) => item.active && item.nextRunAt && item.nextRunAt <= moment).map((item) => ({ ...item })),
    claim: async (id: string, expected: Date, next: Date | null) => {
      const schedule = stored.find((item) => item.id === id);
      if (!schedule || !schedule.active || schedule.nextRunAt?.getTime() !== expected.getTime()) return false;
      schedule.nextRunAt = next;
      schedule.active = next !== null;
      return true;
    },
    addRun: async (run: (typeof runs)[number]) => {
      runs.push(run);
      return { id: `r${runs.length}`, ranAt: now, ...run };
    },
  } as unknown as ScheduleRepository;
  const recipients = {
    findById: async (id: string) => (id === 'mae' ? { id, name: 'mae', phone: '5511999990000' } : null),
  } as unknown as RecipientRepository;
  const songs = {
    findById: async (id: string) =>
      id === 'musica' ? { id, title: 'Música', url: 'https://www.youtube.com/watch?v=dFcaOKeGqU8' } : null,
  } as unknown as SongRepository;
  const sendSms = {
    execute: async (command: unknown) => {
      if (failWith) throw failWith;
      sent.push(command);
      return { id: `m${sent.length}`, status: nextStatus, error: nextStatus === 'failed' ? 'sem conexão' : null };
    },
  } as unknown as SendSms;

  let clock = now;
  return {
    stored,
    runs,
    sent,
    manage: new ManageSchedules(schedules, recipients, songs, () => clock),
    runner: new RunSchedules(schedules, sendSms, () => clock),
    setNow: (value: Date) => { clock = value; },
    setSendStatus: (status: string) => { nextStatus = status; },
    setSendError: (error: Error) => { failWith = error; },
  };
}

const once = { recipientId: 'mae', songId: null, text: 'Bom dia, mãe!', time: '08:30', date: '2026-11-22', weekdays: [] };
const daily = { ...once, date: null, weekdays: [0, 1, 2, 3, 4, 5, 6] };

test('criar agendamento calcula a próxima execução no fuso de Brasília', async () => {
  const { manage } = setup(utc('2026-11-22T11:00'));
  const schedule = await manage.create(once);

  assert.equal(schedule.active, true);
  assert.equal(schedule.nextRunAt?.toISOString(), '2026-11-22T11:30:00.000Z');
});

test('criar agendamento valida destinatário, música, conteúdo, tamanho e horário', async () => {
  const { manage } = setup(utc('2026-11-22T11:00'));

  await assert.rejects(manage.create({ ...once, recipientId: 'ninguem' }), NotFoundError);
  await assert.rejects(manage.create({ ...once, songId: 'nao-existe' }), NotFoundError);
  await assert.rejects(manage.create({ ...once, text: '   ' }), /Informe uma mensagem/);
  await assert.rejects(manage.create({ ...once, text: 'a'.repeat(161) }), /limite é 160/);
  await assert.rejects(manage.create({ ...once, text: 'a'.repeat(140), songId: 'musica' }), /limite é 160/);
  await assert.rejects(manage.create({ ...once, time: '25:00' }), /Horário inválido/);
  await assert.rejects(manage.create({ ...once, date: '2026-02-30' }), /Data inválida/);
  await assert.rejects(manage.create({ ...once, date: '2026-11-21' }), /já passou/);
  await assert.rejects(manage.create({ ...daily, weekdays: [] }), ValidationError);
  assert.equal((await manage.create({ ...once, text: null, songId: 'musica' })).text, null);
});

test('envio único: executa na hora, uma vez só, e fica concluído', async () => {
  const { manage, runner, stored, sent, runs, setNow } = setup(utc('2026-11-22T11:00'));
  await manage.create({ ...once, songId: 'musica' });

  assert.deepEqual(await runner.runDue(), []);
  setNow(utc('2026-11-22T11:30'));
  await runner.runDue();
  await runner.runDue();

  assert.deepEqual(sent, [{ recipientId: 'mae', text: 'Bom dia, mãe!', songId: 'musica' }]);
  assert.deepEqual(runs, [{ scheduleId: 's1', status: 'sent', detail: null, messageId: 'm1' }]);
  assert.equal(stored[0]!.active, false);
  assert.equal(stored[0]!.nextRunAt, null);
});

test('recorrente: envia e remarca para o dia seguinte', async () => {
  const { manage, runner, stored, sent, setNow } = setup(utc('2026-11-22T11:00'));
  await manage.create(daily);

  setNow(utc('2026-11-22T11:31'));
  await runner.runDue();
  assert.equal(sent.length, 1);
  assert.equal(stored[0]!.active, true);
  assert.equal(stored[0]!.nextRunAt?.toISOString(), '2026-11-23T11:30:00.000Z');

  setNow(utc('2026-11-23T11:30'));
  await runner.runDue();
  assert.equal(sent.length, 2);
});

test('servidor fora do ar por mais de uma hora: pula o envio e registra', async () => {
  const { manage, runner, stored, sent, runs, setNow } = setup(utc('2026-11-22T11:00'));
  await manage.create(daily);

  setNow(utc('2026-11-22T12:31'));
  await runner.runDue();

  assert.equal(sent.length, 0);
  assert.equal(runs[0]!.status, 'missed');
  assert.equal(stored[0]!.nextRunAt?.toISOString(), '2026-11-23T11:30:00.000Z');
});

test('falha de envio fica registrada e não trava os próximos', async () => {
  const { manage, runner, runs, setNow, setSendStatus, setSendError } = setup(utc('2026-11-22T11:00'));
  await manage.create(daily);

  setSendStatus('failed');
  setNow(utc('2026-11-22T11:30'));
  await runner.runDue();
  assert.deepEqual(runs[0], { scheduleId: 's1', status: 'failed', detail: 'sem conexão', messageId: 'm1' });

  setSendError(new Error('Destinatário não encontrado(a).'));
  setNow(utc('2026-11-23T11:30'));
  await runner.runDue();
  assert.deepEqual(runs[1], { scheduleId: 's1', status: 'failed', detail: 'Destinatário não encontrado(a).', messageId: null });
});

test('pausar tira da fila; retomar recalcula; envio único vencido não retoma', async () => {
  const { manage, runner, stored, sent, setNow } = setup(utc('2026-11-22T11:00'));
  await manage.create(daily);
  await manage.create(once);

  await manage.setActive('s1', false);
  setNow(utc('2026-11-22T11:30'));
  await runner.runDue();
  assert.equal(sent.length, 1);
  assert.equal(stored[0]!.nextRunAt, null);

  assert.equal((await manage.setActive('s1', true)).nextRunAt?.toISOString(), '2026-11-23T11:30:00.000Z');
  await assert.rejects(manage.setActive('s2', true), /já passou/);
  await assert.rejects(manage.setActive('nao-existe', true), NotFoundError);
});
