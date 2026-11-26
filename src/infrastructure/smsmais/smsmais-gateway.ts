import type {
  Balance,
  BalanceReader,
  DeliveryStatus,
  DeliveryStatusReader,
  SendSmsInput,
  SendSmsResult,
  SmsSender,
} from '../../contracts/sms-gateway.js';
import { GatewayError } from '../../domain/errors.js';
import { MessageStatus } from '../../domain/message.js';

const TIMEOUT_MS = 15_000;

const ACCEPTED = new Set(['queued', 'duplicate']);
const REJECTED = new Set(['optout', 'chars_exceeded', 'invalid_number']);

// A SMS Mais envia horários em America/Sao_Paulo (UTC-3 fixo), sem fuso no texto.
export function parseSmsMaisDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const date = new Date(`${value.trim().replace(' ', 'T')}-03:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export class SmsMaisGateway implements SmsSender, DeliveryStatusReader, BalanceReader {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  async send(input: SendSmsInput): Promise<SendSmsResult> {
    const response = await this.request('/api/enviar_sms.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: input.to, message: input.message, ext_id: input.externalId }),
    });
    const text = await response.text();
    const data = asRecord(parseJson(text));
    const status = typeof data.status === 'string' ? data.status : '';
    const providerId = data.id == null ? null : String(data.id);
    const detail = firstString(data.message, data.detail, data.error, data.erro);

    if (status === 'held_no_balance') {
      return { status: MessageStatus.HeldNoBalance, providerId, detail };
    }
    if (REJECTED.has(status)) {
      return { status: MessageStatus.Rejected, providerId, detail: detail ?? status };
    }
    if (response.ok && (ACCEPTED.has(status) || data.sucesso === true || data.success === true)) {
      return { status: MessageStatus.Queued, providerId, detail };
    }
    // 422 é recusa do conteúdo ou do número: reenviar igual não adianta.
    if (response.status === 422) {
      return { status: MessageStatus.Rejected, providerId, detail: detail ?? 'Recusado pela SMS Mais.' };
    }
    throw new GatewayError(`SMS Mais respondeu HTTP ${response.status}: ${detail ?? text.slice(0, 300)}`);
  }

  async getStatus(externalId: string): Promise<DeliveryStatus | null> {
    const response = await this.request(`/status?ext_id=${encodeURIComponent(externalId)}`);
    if (response.status === 404) return null;

    const text = await response.text();
    if (!response.ok) {
      throw new GatewayError(`SMS Mais respondeu HTTP ${response.status}: ${text.slice(0, 300)}`);
    }
    const parsed = parseJson(text);
    const entry = asRecord(Array.isArray(parsed) ? parsed.at(-1) : parsed);
    const delivery = firstString(entry.entrega, entry.delivery);
    if (!delivery) return null;

    return { delivery, occurredAt: parseSmsMaisDate(entry.data), raw: parsed };
  }

  async getBalance(): Promise<Balance> {
    const response = await this.request('/saldo');
    const text = await response.text();
    if (!response.ok) {
      throw new GatewayError(`SMS Mais respondeu HTTP ${response.status}: ${text.slice(0, 300)}`);
    }
    const data = asRecord(asRecord(parseJson(text)).data);
    return {
      amount: Number(data.saldo ?? 0),
      smsPrice: Number(data.preco_sms_atual ?? 0),
      smsRemaining: Number(data.sms_equivalente ?? 0),
    };
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    if (!this.token) {
      throw new GatewayError('SMSMAIS_TOKEN não configurado no .env.');
    }

    let response: Response;
    try {
      response = await fetch(new URL(path, this.baseUrl), {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new GatewayError(`Falha ao conectar na SMS Mais: ${reason}`);
    }

    if (response.status === 401) {
      throw new GatewayError('SMS Mais recusou o token (HTTP 401). Confira SMSMAIS_TOKEN.');
    }
    if (response.status === 429) {
      throw new GatewayError('SMS Mais: limite de requisições atingido (HTTP 429).');
    }
    return response;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}
