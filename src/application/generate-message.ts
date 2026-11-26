import type {
  AgentRepository,
  GenerationRepository,
  SongRepository,
} from '../contracts/repositories.js';
import type { TextEmbedder } from '../contracts/text-embedder.js';
import type { TextGenerator } from '../contracts/text-generator.js';
import {
  SIMILARITY_LIMIT,
  cleanGeneratedText,
  closestMemory,
  countChars,
  fitToLength,
  textBudget,
  textFingerprint,
  type GenerationMemory,
  type TextBudget,
} from '../domain/agent.js';
import { dayPeriod, describeMoment, toLocal } from '../domain/clock.js';
import { GatewayError, NotFoundError } from '../domain/errors.js';
import { shortenSongUrl } from '../domain/song-url.js';

const MAX_ATTEMPTS = 4;

const RECENT_SHOWN = 30;

export interface GenerateMessageCommand {
  agentId: string;
  /** Pedido específico desta mensagem (tema, ocasião...). Opcional. */
  instruction?: string;
  /** A música que vai junto define quanto espaço sobra para o texto. */
  songId?: string;
  songUrl?: string;
  /** Horário em que o SMS será enviado (HH:MM, Brasília). Sem ele, vale a hora atual. */
  sendTime?: string;
}

export interface GeneratedMessage {
  /** Id do registro no histórico do agente. */
  id: string;
  text: string;
  length: number;
  maxLength: number;
  /** true quando o modelo não respeitou o limite e o texto precisou ser cortado. */
  truncated: boolean;
}

interface Candidate {
  text: string;
  embedding: number[];
}

export class GenerateMessage {
  constructor(
    private readonly generator: TextGenerator,
    private readonly embedder: TextEmbedder,
    private readonly agents: AgentRepository,
    private readonly songs: SongRepository,
    private readonly generations: GenerationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(command: GenerateMessageCommand): Promise<GeneratedMessage> {
    const agent = await this.agents.findById(command.agentId);
    if (!agent) throw new NotFoundError('Agente');

    const song = await this.resolveSong(command);
    const budget = textBudget(song.url);
    const memory = await this.loadMemory(agent.id);
    const alreadyWritten = new Set(memory.map((item) => textFingerprint(item.text)));

    const instructions = buildInstructions(
      agent.persona,
      budget,
      memory.slice(0, RECENT_SHOWN).map((item) => item.text),
      describeSendTime(command.sendTime, this.now()),
    );
    const request = buildRequest(command.instruction, song.title);

    let prompt = request;
    let bestFit: Candidate | null = null;
    let shortestOverflow: Candidate | null = null;
    let repeated = false;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const draft = cleanGeneratedText(await this.generator.generate({ instructions, prompt }));
      const length = countChars(draft);
      if (length === 0) continue;

      const [embedding = []] = await this.embedder.embed([draft]);
      const closest = closestMemory(embedding, memory);
      const tooSimilar = closest !== null && closest.similarity >= SIMILARITY_LIMIT;
      if (tooSimilar || alreadyWritten.has(textFingerprint(draft))) {
        repeated = true;
        prompt = buildRepetitionNotice(request, tooSimilar ? closest.memory.text : draft);
        continue;
      }

      const candidate = { text: draft, embedding };
      if (length <= budget.max) {
        if (!bestFit || length > countChars(bestFit.text)) bestFit = candidate;
        if (length >= budget.min) break;
      } else if (!shortestOverflow || length < countChars(shortestOverflow.text)) {
        shortestOverflow = candidate;
      }
      prompt = buildRevision(request, draft, length, budget);
    }

    const chosen = bestFit ?? shortestOverflow;
    if (!chosen) {
      throw new GatewayError(
        repeated
          ? 'O agente só conseguiu textos parecidos com os que já escreveu. Tente de novo ou mude o tema.'
          : 'O modelo de IA não devolveu nenhum texto.',
      );
    }

    const text = bestFit ? chosen.text : fitToLength(chosen.text, budget.max);
    const saved = await this.generations.create({
      agentId: agent.id,
      text,
      instruction: command.instruction?.trim() || null,
      embedding: chosen.embedding,
    });
    return {
      id: saved.id,
      text,
      length: countChars(text),
      maxLength: budget.max,
      truncated: !bestFit,
    };
  }

  private async loadMemory(agentId: string): Promise<GenerationMemory[]> {
    const memory = await this.generations.memoryOf(agentId);
    const missing = memory.filter((item) => item.embedding.length === 0);
    if (missing.length > 0) {
      const vectors = await this.embedder.embed(missing.map((item) => item.text));
      await Promise.all(
        missing.map((item, index) => {
          item.embedding = vectors[index] ?? [];
          return this.generations.saveEmbedding(item.id, item.embedding);
        }),
      );
    }
    return memory;
  }

  private async resolveSong(command: GenerateMessageCommand) {
    if (command.songId) {
      const song = await this.songs.findById(command.songId);
      if (!song) throw new NotFoundError('Música');
      return { url: shortenSongUrl(song.url), title: song.title };
    }
    const url = command.songUrl?.trim();
    return { url: url ? shortenSongUrl(url) : null, title: null };
  }
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' / ');
}

function describeSendTime(sendTime: string | undefined, now: Date): string {
  const hour = sendTime ? Number(sendTime.slice(0, 2)) : toLocal(now).hour;
  const when = sendTime ? `às ${sendTime} (horário de Brasília)` : `agora: ${describeMoment(now)}`;
  const { name, greeting } = dayPeriod(hour);
  return `O SMS será enviado ${when}, período da ${name}. Se o texto tiver um cumprimento, ele deve ser "${greeting}"; nunca use o cumprimento de outro período do dia.`;
}

function buildInstructions(persona: string, budget: TextBudget, recent: string[], sendTime: string): string {
  const lines = [
    persona.trim(),
    '',
    'Você está escrevendo o texto de um SMS. Regras obrigatórias de formato:',
    '- Responda somente com o texto final, sem título, sem aspas, sem explicações.',
    '- Texto puro: sem markdown, sem emojis e sem links.',
    `- O texto deve ter entre ${budget.min} e ${budget.max} caracteres, contando espaços, pontuação e quebras de linha.`,
    `- Nunca passe de ${budget.max} caracteres. Chegue o mais perto possível desse limite, terminando com uma frase completa.`,
    `- ${sendTime}`,
  ];

  if (recent.length > 0) {
    lines.push(
      '',
      'Textos que você já escreveu antes (do mais recente ao mais antigo).',
      'Não repita nenhum deles: nada de reaproveitar frases, versos, rimas, imagens ou a mesma abertura. Traga uma ideia nova.',
      ...recent.map((text, index) => `${index + 1}. ${oneLine(text)}`),
    );
  }
  return lines.join('\n');
}

function buildRequest(instruction: string | undefined, songTitle: string | null): string {
  const lines = [instruction?.trim() ? `Pedido: ${instruction.trim()}` : 'Escreva a mensagem.'];
  if (songTitle) lines.push(`A mensagem vai acompanhada do link da música "${songTitle}".`);
  return lines.join('\n');
}

function buildRepetitionNotice(request: string, similarText: string): string {
  return [
    request,
    '',
    'Sua tentativa anterior ficou parecida demais com este texto que você já escreveu:',
    oneLine(similarText),
    'Escreva algo totalmente diferente: outra ideia, outras imagens e outra abertura.',
  ].join('\n');
}

function buildRevision(request: string, draft: string, length: number, budget: TextBudget): string {
  const problem =
    length > budget.max
      ? `passou do limite de ${budget.max}. Reescreva mais curto`
      : `ficou abaixo do mínimo de ${budget.min}. Reescreva mais longo, sem passar de ${budget.max}`;
  return [
    request,
    '',
    `Sua tentativa anterior tinha ${length} caracteres e ${problem}, mantendo a ideia:`,
    draft,
  ].join('\n');
}
