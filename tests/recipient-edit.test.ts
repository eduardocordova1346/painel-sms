import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildServer, type HttpDependencies } from '../src/http/server.js';

function setup() {
  const recipients = [
    { id: 'a', name: 'Ana', phone: '5511999990000' },
    { id: 'b', name: 'Bia', phone: '5511988880000' },
  ];
  const deps = { recipients: {
    findById: async (id: string) => recipients.find((r) => r.id === id) ?? null,
    findByPhone: async (phone: string) => recipients.find((r) => r.phone === phone) ?? null,
    update: async (id: string, data: { name: string; phone: string }) => {
      const recipient = recipients.find((r) => r.id === id)!;
      Object.assign(recipient, data);
      return recipient;
    },
  } } as unknown as HttpDependencies;
  return { app: buildServer(deps), recipients };
}

test('edita nome mantendo o próprio telefone e normaliza novo número', async () => {
  const { app, recipients } = setup();
  try {
    const samePhone = await app.inject({ method: 'PUT', url: '/recipients/a', payload: { name: ' Ana Silva ', phone: '(11) 99999-0000' } });
    assert.equal(samePhone.statusCode, 200);
    assert.equal(samePhone.json().name, 'Ana Silva');
    const changedPhone = await app.inject({ method: 'PUT', url: '/recipients/a', payload: { name: 'Ana Silva', phone: '(42) 97602-3185' } });
    assert.equal(changedPhone.statusCode, 200);
    assert.equal(recipients[0].phone, '5542976023185');
    assert.equal(recipients[0].id, 'a');
  } finally { await app.close(); }
});

test('rejeita telefone duplicado, inválido, nome vazio e contato inexistente', async () => {
  const { app, recipients } = setup();
  const original = structuredClone(recipients);
  try {
    for (const [id, name, phone, status] of [
      ['a', 'Ana', '11988880000', 422],
      ['a', 'Ana', '123', 422],
      ['a', '   ', '11999990000', 422],
      ['missing', 'Ana', '11999990000', 404],
    ] as const) {
      const response = await app.inject({ method: 'PUT', url: `/recipients/${id}`, payload: { name, phone } });
      assert.equal(response.statusCode, status);
      assert.deepEqual(recipients, original);
    }
  } finally { await app.close(); }
});
