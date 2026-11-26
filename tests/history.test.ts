import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { buildServer, type HttpDependencies } from '../src/http/server.js';
import { PrismaMessageRepository } from '../src/infrastructure/prisma/repositories.js';

const phone = '5511999990000';

function setup() {
  const calls: { limit: number; filter: unknown }[] = [];
  const deps = {
    messages: {
      list: async (limit: number, filter: unknown) => {
        calls.push({ limit, filter });
        return [];
      },
      countsByPhone: async (phones: string[]) => {
        assert.deepEqual(phones, [phone, '5511988880000']);
        return { [phone]: 203 };
      },
    },
    recipients: {
      list: async () => [
        { id: 'a', name: 'Ana', phone },
        { id: 'b', name: 'Bia', phone: '5511988880000' },
      ],
    },
  } as unknown as HttpDependencies;
  return { app: buildServer(deps), calls };
}

test('histórico normaliza o telefone e encaminha paginação ao repositório', async () => {
  const { app, calls } = setup();
  try {
    const response = await app.inject({ url: '/messages?phone=(11)%2099999-0000&limit=51&offset=100' });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(calls, [{ limit: 51, filter: { phone, offset: 100 } }]);
  } finally { await app.close(); }
});

test('histórico geral continua sem filtro e com limite padrão', async () => {
  const { app, calls } = setup();
  try {
    assert.equal((await app.inject({ url: '/messages' })).statusCode, 200);
    assert.deepEqual(calls, [{ limit: 50, filter: { offset: 0 } }]);
  } finally { await app.close(); }
});

test('telefone inválido e paginação inválida não consultam mensagens', async () => {
  const { app, calls } = setup();
  try {
    for (const query of ['phone=123', 'offset=-1', 'offset=1.5', 'limit=201']) {
      assert.equal((await app.inject({ url: `/messages?${query}` })).statusCode, 422);
    }
    assert.equal(calls.length, 0);
  } finally { await app.close(); }
});

test('cadastros recebem contagem integral por telefone e zero sem disparos', async () => {
  const { app } = setup();
  try {
    const response = await app.inject({ url: '/recipients' });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().map((r: { messageCount: number }) => r.messageCount), [203, 0]);
  } finally { await app.close(); }
});

test('consulta por número não depende do vínculo do cadastro e ordena páginas de forma estável', async () => {
  let query: unknown;
  const prisma = {
    message: {
      findMany: async (args: unknown) => { query = args; return []; },
      groupBy: async (args: unknown) => {
        assert.deepEqual(args, { by: ['phone'], where: { phone: { in: [phone] } }, _count: { _all: true } });
        return [{ phone, _count: { _all: 203 } }];
      },
    },
  } as unknown as PrismaClient;
  const repository = new PrismaMessageRepository(prisma);
  await repository.list(51, { phone, offset: 50 });
  assert.deepEqual(query, {
    where: { phone }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: 50, take: 51,
  });
  assert.deepEqual(await repository.countsByPhone([phone]), { [phone]: 203 });
  assert.deepEqual(await repository.countsByPhone([]), {});
});
