import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ValidationError } from '../src/domain/errors.js';
import { normalizePhone } from '../src/domain/phone.js';
import { SmsMaisGateway } from '../src/infrastructure/smsmais/smsmais-gateway.js';

test('aceita celular com nono dígito em qualquer formatação', () => {
  for (const input of ['42998631549', '(42) 99863-1549', '5542998631549', '+55 (42) 9 9863-1549']) {
    assert.equal(normalizePhone(input), '5542998631549', input);
  }
});

test('acrescenta o nono dígito a celular no formato antigo', () => {
  assert.equal(normalizePhone('(42) 9863-1549'), '5542998631549');
  assert.equal(normalizePhone('554298631549'), '5542998631549');
  assert.equal(normalizePhone('1187654321'), '5511987654321');
});

test('recusa telefone fixo e números malformados', () => {
  assert.throws(() => normalizePhone('(11) 3333-4444'), /telefone fixo/);
  assert.throws(() => normalizePhone('551133334444'), /telefone fixo/);
  for (const input of ['', '123', '11899990000', '00999990000', '10999990000', '5511999990000123', '4411999990000', '991199999000']) {
    assert.throws(() => normalizePhone(input), ValidationError, input);
  }
});

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function respondWith(status: number, body: string) {
  globalThis.fetch = (async () => new Response(body, { status })) as typeof fetch;
}

test('recusa 422 da SMS Mais vira "rejected" com a mensagem legível', async () => {
  respondWith(422, '{"erro":"N\\u00famero de celular inv\\u00e1lido (use DDD + 9 d\\u00edgitos + 8 d\\u00edgitos)."}');
  const result = await new SmsMaisGateway('https://smsmais.test', 'token').send({ to: '554298631549', message: 'oi', externalId: 'x' });

  assert.deepEqual(result, {
    status: 'rejected',
    providerId: null,
    detail: 'Número de celular inválido (use DDD + 9 dígitos + 8 dígitos).',
  });
});

test('erro do servidor da SMS Mais continua sendo falha que pode ser reenviada', async () => {
  respondWith(500, 'erro interno');
  await assert.rejects(
    new SmsMaisGateway('https://smsmais.test', 'token').send({ to: '5542998631549', message: 'oi', externalId: 'x' }),
    /HTTP 500/,
  );
});

test('aceite normal continua "queued"', async () => {
  respondWith(200, '{"sucesso":true,"id":123,"to":"5542998631549","status":"queued"}');
  const result = await new SmsMaisGateway('https://smsmais.test', 'token').send({ to: '5542998631549', message: 'oi', externalId: 'x' });
  assert.equal(result.status, 'queued');
  assert.equal(result.providerId, '123');
});
