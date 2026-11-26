import type { TextGenerationRequest, TextGenerator } from '../../contracts/text-generator.js';
import { GatewayError } from '../../domain/errors.js';

const TIMEOUT_MS = 60_000;

interface ChatCompletionResponse {
  choices?: { message?: { content?: string | null } }[];
  error?: { message?: string; code?: string };
}

// Só `model` e `messages`: os modelos atuais recusam `n` e variam no suporte a `temperature` e `max_tokens`.
export class OpenAiTextGenerator implements TextGenerator {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async generate(request: TextGenerationRequest): Promise<string> {
    if (!this.apiKey) {
      throw new GatewayError('OPENAI_API_KEY não configurada no .env.');
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'developer', content: request.instructions },
            { role: 'user', content: request.prompt },
          ],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new GatewayError(`Falha ao conectar na OpenAI: ${reason}`);
    }

    const raw = await response.text();
    let data: ChatCompletionResponse = {};
    try {
      data = JSON.parse(raw) as ChatCompletionResponse;
    } catch {
      // Resposta não-JSON: tratada abaixo pelo status.
    }

    if (!response.ok) {
      throw new GatewayError(describeFailure(response.status, data.error?.message ?? raw));
    }
    return data.choices?.[0]?.message?.content ?? '';
  }
}

function describeFailure(status: number, detail: string): string {
  const summary = detail.trim().slice(0, 300);
  if (status === 401) return 'OpenAI recusou a chave (HTTP 401). Confira OPENAI_API_KEY.';
  if (status === 404) return `OpenAI não encontrou o modelo (HTTP 404). Confira OPENAI_MODEL. ${summary}`;
  if (status === 429) return `OpenAI: limite de uso ou saldo esgotado (HTTP 429). ${summary}`;
  return `OpenAI respondeu HTTP ${status}: ${summary}`;
}
