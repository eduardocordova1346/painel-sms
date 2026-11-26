import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GenerateMessage } from '../src/application/generate-message.js';
import type {
  AgentRepository,
  GenerationRepository,
  SongRepository,
} from '../src/contracts/repositories.js';
import type { TextGenerationRequest } from '../src/contracts/text-generator.js';
import {
  SIMILARITY_LIMIT,
  cleanGeneratedText,
  cosineSimilarity,
  fitToLength,
  textBudget,
} from '../src/domain/agent.js';
import { NotFoundError, ValidationError } from '../src/domain/errors.js';

const SONG_URL = 'https://youtu.be/dFcaOKeGqU8';

const DIMENSIONS = 64;

function direction(index: number): number[] {
  return Array.from({ length: DIMENSIONS }, (_, i) => (i === index % DIMENSIONS ? 1 : 0));
}

interface Remembered {
  text: string;
  embedding?: number[];
}

function setup(replies: string[], history: Remembered[] = [], vectors: Record<string, number[]> = {}) {
  const saved: { agentId: string; text: string; instruction: string | null; embedding: number[] }[] = [];
  const backfilled: string[] = [];
  const known = new Map<string, number[]>(Object.entries(vectors));
  const vectorOf = (text: string) => {
    if (!known.has(text)) known.set(text, direction(known.size + 10));
    return known.get(text)!;
  };
  const embedded: string[] = [];
  const embedder = {
    embed: async (texts: string[]) => {
      embedded.push(...texts);
      return texts.map(vectorOf);
    },
  };
  const generations = {
    memoryOf: async () =>
      history.map((item, index) => ({
        id: `h${index}`,
        text: item.text,
        embedding: item.embedding ?? vectorOf(item.text),
      })),
    saveEmbedding: async (id: string) => {
      backfilled.push(id);
    },
    create: async (data: (typeof saved)[number]) => {
      saved.push(data);
      return { id: 'nova', ...data, createdAt: new Date() };
    },
  } as unknown as GenerationRepository;
  const requests: TextGenerationRequest[] = [];
  const generator = {
    generate: async (request: TextGenerationRequest) => {
      requests.push(request);
      return replies[requests.length - 1] ?? '';
    },
  };
  const agents = {
    findById: async (id: string) =>
      id === 'poeta' ? { id, name: 'Poeta', persona: 'Você é um poeta.', createdAt: new Date() } : null,
  } as unknown as AgentRepository;
  const songs = {
    findById: async (id: string) =>
      id === 'musica'
        ? { id, title: 'Fim ou Intervalo', url: 'https://www.youtube.com/watch?v=dFcaOKeGqU8', createdAt: new Date() }
        : null,
  } as unknown as SongRepository;
  return {
    useCase: new GenerateMessage(generator, embedder, agents, songs, generations, () => new Date('2026-11-22T17:10:00Z')),
    requests,
    saved,
    backfilled,
    embedded,
    vectorOf,
  };
}

test('o orçamento desconta o link da música e o espaço', () => {
  assert.deepEqual(textBudget(null), { min: 136, max: 160 });
  assert.deepEqual(textBudget(SONG_URL), { min: 111, max: 131 });
  assert.throws(() => textBudget(`https://exemplo.com/${'a'.repeat(140)}`), ValidationError);
});

test('aceita de primeira um texto dentro da faixa e informa o limite ao modelo', async () => {
  const text = 'a'.repeat(150);
  const { useCase, requests } = setup([text]);
  const result = await useCase.execute({ agentId: 'poeta', instruction: 'sobre saudade' });

  assert.deepEqual(result, { id: 'nova', text, length: 150, maxLength: 160, truncated: false });
  assert.equal(requests.length, 1);
  assert.match(requests[0]!.instructions, /^Você é um poeta\./);
  assert.match(requests[0]!.instructions, /entre 136 e 160 caracteres/);
  assert.match(requests[0]!.prompt, /Pedido: sobre saudade/);
});

test('com música cadastrada usa o link curto no orçamento e cita o título', async () => {
  const { useCase, requests } = setup(['b'.repeat(120)]);
  const result = await useCase.execute({ agentId: 'poeta', songId: 'musica' });

  assert.equal(result.maxLength, 131);
  assert.match(requests[0]!.instructions, /Nunca passe de 131 caracteres/);
  assert.match(requests[0]!.prompt, /Fim ou Intervalo/);
});

test('pede para encurtar quando o modelo passa do limite', async () => {
  const { useCase, requests } = setup(['c'.repeat(200), 'd'.repeat(158)]);
  const result = await useCase.execute({ agentId: 'poeta' });

  assert.equal(result.text, 'd'.repeat(158));
  assert.equal(result.truncated, false);
  assert.match(requests[1]!.prompt, /tinha 200 caracteres e passou do limite de 160/);
});

test('pede para alongar quando o texto fica curto, e fica com o maior que cabe', async () => {
  const { useCase, requests } = setup(['curto', 'e'.repeat(100), 'f'.repeat(90)]);
  const result = await useCase.execute({ agentId: 'poeta' });

  assert.equal(result.text, 'e'.repeat(100));
  assert.equal(requests.length, 4);
  assert.match(requests[1]!.prompt, /abaixo do mínimo de 136/);
});

test('corta na última palavra quando o modelo nunca respeita o limite', async () => {
  const long = Array.from({ length: 40 }, () => 'palavra').join(' ');
  const { useCase } = setup([long, long, long]);
  const result = await useCase.execute({ agentId: 'poeta' });

  assert.equal(result.truncated, true);
  assert.ok(result.length <= 160);
  assert.ok(result.text.endsWith('palavra'));
});

test('erros: agente inexistente, música inexistente e resposta vazia', async () => {
  await assert.rejects(setup(['x']).useCase.execute({ agentId: 'nao-existe' }), NotFoundError);
  await assert.rejects(setup(['x']).useCase.execute({ agentId: 'poeta', songId: 'nao' }), NotFoundError);
  await assert.rejects(setup(['', ' ', '""']).useCase.execute({ agentId: 'poeta' }), /não devolveu nenhum texto/);
});

test('guarda o texto gerado no histórico do agente', async () => {
  const { useCase, saved, vectorOf } = setup(['g'.repeat(150)]);
  await useCase.execute({ agentId: 'poeta', instruction: '  aniversário  ' });

  assert.deepEqual(saved, [
    { agentId: 'poeta', text: 'g'.repeat(150), instruction: 'aniversário', embedding: vectorOf('g'.repeat(150)) },
  ]);
});

test('mostra ao agente o que ele já escreveu e recusa texto repetido', async () => {
  const antigo = `Verso antigo,\n${'h'.repeat(140)}.`;
  const novo = 'i'.repeat(150);
  const { useCase, requests, saved } = setup([antigo.toUpperCase().replace(',', ' '), novo], [{ text: antigo }]);
  const result = await useCase.execute({ agentId: 'poeta' });

  assert.match(requests[0]!.instructions, /Não repita nenhum deles/);
  assert.match(requests[0]!.instructions, /1\. Verso antigo, \/ h+\./);
  assert.match(requests[1]!.prompt, /parecida demais com este texto que você já escreveu/);
  assert.equal(result.text, novo);
  assert.equal(saved.length, 1);
});

test('avisa quando o agente só devolve textos repetidos', async () => {
  const antigo = 'j'.repeat(150);
  const { useCase, saved, requests } = setup([antigo, antigo, antigo, antigo, 'k'.repeat(150)], [{ text: antigo }]);

  await assert.rejects(useCase.execute({ agentId: 'poeta' }), /só conseguiu textos parecidos/);
  assert.equal(requests.length, 4);
  assert.equal(saved.length, 0);
});

test('recusa por vetor um texto parecido com qualquer item do histórico, mesmo antigo', async () => {
  const history = Array.from({ length: 40 }, (_, index) => ({ text: `Texto antigo número ${index + 1}.` }));
  const maisAntigo = history[39]!.text;
  const parafrase = 'l'.repeat(150);
  const novo = 'm'.repeat(150);
  const quaseIgual = direction(5).map((value, index) => (index === 6 ? 0.2 : value));
  const { useCase, requests, saved } = setup([parafrase, novo], history, {
    [maisAntigo]: direction(5),
    [parafrase]: quaseIgual,
  });
  const result = await useCase.execute({ agentId: 'poeta' });

  assert.ok(cosineSimilarity(direction(5), quaseIgual) >= SIMILARITY_LIMIT);
  assert.doesNotMatch(requests[0]!.instructions, /Texto antigo número 40\./);
  assert.match(requests[0]!.instructions, /30\. Texto antigo número 30\./);
  assert.match(requests[1]!.prompt, /parecida demais[\s\S]*Texto antigo número 40\./);
  assert.equal(result.text, novo);
  assert.deepEqual(saved.map((item) => item.text), [novo]);
});

test('aceita texto de mesmo tema quando a semelhança fica abaixo do limite', async () => {
  const antigo = 'Bom dia antigo.';
  const novo = 'n'.repeat(150);
  const mesmoTema = direction(5).map((value, index) => (index === 6 ? 0.9 : value));
  const { useCase, requests } = setup([novo], [{ text: antigo }], { [antigo]: direction(5), [novo]: mesmoTema });
  const result = await useCase.execute({ agentId: 'poeta' });

  assert.ok(cosineSimilarity(direction(5), mesmoTema) < SIMILARITY_LIMIT);
  assert.equal(result.text, novo);
  assert.equal(requests.length, 1);
});

test('gera o vetor dos textos antigos que ainda não têm', async () => {
  const { useCase, backfilled, embedded } = setup(
    ['o'.repeat(150)],
    [{ text: 'Sem vetor.', embedding: [] }, { text: 'Com vetor.' }],
  );
  await useCase.execute({ agentId: 'poeta' });

  assert.deepEqual(backfilled, ['h0']);
  assert.deepEqual(embedded, ['Sem vetor.', 'o'.repeat(150)]);
});

test('informa ao agente a hora do envio e o cumprimento do período', async () => {
  const agora = setup(['p'.repeat(150)]);
  await agora.useCase.execute({ agentId: 'poeta' });
  // 17:10 UTC = 14:10 em Brasília
  assert.match(agora.requests[0]!.instructions, /enviado agora: domingo, 22\/11\/2026, 14:10 \(horário de Brasília\), período da tarde/);
  assert.match(agora.requests[0]!.instructions, /deve ser "boa tarde"/);

  const manha = setup(['q'.repeat(150)]);
  await manha.useCase.execute({ agentId: 'poeta', sendTime: '08:00' });
  assert.match(manha.requests[0]!.instructions, /enviado às 08:00 \(horário de Brasília\), período da manhã/);
  assert.match(manha.requests[0]!.instructions, /deve ser "bom dia"/);

  const noite = setup(['r'.repeat(150)]);
  await noite.useCase.execute({ agentId: 'poeta', sendTime: '21:30' });
  assert.match(noite.requests[0]!.instructions, /deve ser "boa noite"/);
});

test('semelhança de cosseno', () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([2, 0], [5, 0]), 1);
  assert.equal(cosineSimilarity([], []), 0);
  assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
});

test('limpeza e corte do texto gerado', () => {
  assert.equal(cleanGeneratedText('  "Verso um  \r\n\r\n\r\n\r\nverso dois"  '), 'Verso um\n\nverso dois');
  assert.equal(fitToLength('um dois tres', 20), 'um dois tres');
  assert.equal(fitToLength('um dois tres', 9), 'um dois');
  assert.equal(fitToLength('um dois, tres', 8), 'um dois');
  assert.equal(fitToLength('um dois tres', 7), 'um dois');
  assert.equal(fitToLength('semespacos', 4), 'seme');
});
