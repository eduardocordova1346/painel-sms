import type { MessageStatus } from '../domain/message.js';

export interface SendSmsInput {
  to: string;
  message: string;
  /** Identificador nosso; o provedor usa para não duplicar reenvios. */
  externalId: string;
}

export interface SendSmsResult {
  status: Exclude<MessageStatus, 'pending' | 'failed'>;
  providerId: string | null;
  detail: string | null;
}

export interface DeliveryStatus {
  delivery: string;
  occurredAt: Date | null;
  raw: unknown;
}

export interface Balance {
  amount: number;
  smsPrice: number;
  smsRemaining: number;
}

export interface SmsSender {
  send(input: SendSmsInput): Promise<SendSmsResult>;
}

export interface DeliveryStatusReader {
  /** Retorna null se o provedor ainda não conhece a mensagem. */
  getStatus(externalId: string): Promise<DeliveryStatus | null>;
}

export interface BalanceReader {
  getBalance(): Promise<Balance>;
}
