import { ValidationError } from './errors.js';
import { SMS_MAX_LENGTH } from './message.js';

export interface Agent {
  id: string;
  name: string;
  /** Instruções de quem o agente é e como escreve (ex.: "Você é um poeta romântico..."). */
  persona: string;
  createdAt: Date;
}

const MIN_USEFUL_BUDGET = 20;

const TARGET_FILL = 0.85;

export interface TextBudget {
  /** Menor tamanho aceitável, para o texto aproveitar o espaço do SMS. */
  min: number;
  /** Maior tamanho possível: o que sobra dos 160 depois do link da música. */
  max: number;
}

export function countChars(text: string): number {
  return [...text].length;
}

export function textBudget(songUrl: string | null): TextBudget {
  const max = SMS_MAX_LENGTH - (songUrl ? countChars(songUrl) + 1 : 0);
  if (max < MIN_USEFUL_BUDGET) {
    throw new ValidationError(
      'no_room_for_text',
      `O link da música ocupa quase todo o SMS; sobram só ${Math.max(max, 0)} caracteres para o texto.`,
    );
  }
  return { min: Math.floor(max * TARGET_FILL), max };
}

export function cleanGeneratedText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .replace(/^["“”'`]+|["“”'`]+$/g, '')
    .trim();
}

export function fitToLength(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;

  const cut = chars.slice(0, max).join('');
  const nextIsBoundary = /\s/.test(chars[max] ?? ' ');
  const lastSpace = cut.search(/\s\S*$/);
  const whole = nextIsBoundary || lastSpace <= 0 ? cut : cut.slice(0, lastSpace);
  return whole.replace(/[\s,;:–—-]+$/, '');
}

export interface Generation {
  id: string;
  agentId: string;
  text: string;
  /** O pedido feito na hora (tema, ocasião...), se houve. */
  instruction: string | null;
  createdAt: Date;
}

export function textFingerprint(text: string): string {
  return text
    .toLocaleLowerCase('pt-BR')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface GenerationMemory {
  id: string;
  text: string;
  /** Vazio para textos gravados antes de os vetores existirem. */
  embedding: number[];
}

// Calibrado com embeddings reais: paráfrases ficam em 0,88–0,97; textos diferentes do mesmo tema, até 0,74.
export const SIMILARITY_LIMIT = 0.82;

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  return normA === 0 || normB === 0 ? 0 : dot / Math.sqrt(normA * normB);
}

export function closestMemory(
  embedding: number[],
  memory: GenerationMemory[],
): { memory: GenerationMemory; similarity: number } | null {
  let closest: { memory: GenerationMemory; similarity: number } | null = null;
  for (const item of memory) {
    const similarity = cosineSimilarity(embedding, item.embedding);
    if (!closest || similarity > closest.similarity) closest = { memory: item, similarity };
  }
  return closest;
}
