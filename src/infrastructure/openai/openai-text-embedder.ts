import type { TextEmbedder } from '../../contracts/text-embedder.js';
import { GatewayError } from '../../domain/errors.js';

const TIMEOUT_MS = 30_000;

const DIMENSIONS = 512;

interface EmbeddingsResponse {
  data?: { index: number; embedding: number[] }[];
  error?: { message?: string };
}

export class OpenAiTextEmbedder implements TextEmbedder {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (!this.apiKey) {
      throw new GatewayError('OPENAI_API_KEY não configurada no .env.');
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/+$/, '')}/embeddings`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: this.model, input: texts, dimensions: DIMENSIONS }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new GatewayError(`Falha ao conectar na OpenAI (embeddings): ${reason}`);
    }

    const raw = await response.text();
    let data: EmbeddingsResponse = {};
    try {
      data = JSON.parse(raw) as EmbeddingsResponse;
    } catch {
      // Resposta não-JSON: tratada abaixo.
    }

    if (!response.ok) {
      const detail = (data.error?.message ?? raw).trim().slice(0, 300);
      throw new GatewayError(
        `OpenAI (embeddings) respondeu HTTP ${response.status}. Confira OPENAI_EMBEDDING_MODEL. ${detail}`,
      );
    }

    const vectors = [...(data.data ?? [])]
      .sort((a, b) => a.index - b.index)
      .map((item) => item.embedding);
    if (vectors.length !== texts.length) {
      throw new GatewayError('OpenAI (embeddings) devolveu uma quantidade inesperada de vetores.');
    }
    return vectors;
  }
}
