import { ValidationError } from './errors.js';

export const SMS_MAX_LENGTH = 160;

export const MessageStatus = {
  /** Gravada, ainda não aceita pelo provedor. */
  Pending: 'pending',
  /** Aceita pelo provedor e na fila de envio. */
  Queued: 'queued',
  /** Sem saldo: o provedor envia sozinho na próxima recarga. */
  HeldNoBalance: 'held_no_balance',
  /** Recusada pelo provedor (opt-out, número inválido, tamanho). Não adianta reenviar. */
  Rejected: 'rejected',
  /** Falha de comunicação com o provedor. Pode ser reenviada. */
  Failed: 'failed',
} as const;

export type MessageStatus = (typeof MessageStatus)[keyof typeof MessageStatus];

export interface Message {
  id: string;
  recipientId: string | null;
  songId: string | null;
  phone: string;
  text: string | null;
  songUrl: string | null;
  body: string;
  status: MessageStatus;
  providerId: string | null;
  delivery: string | null;
  error: string | null;
  createdAt: Date;
  sentAt: Date | null;
  deliveredAt: Date | null;
}

export interface Recipient {
  id: string;
  name: string;
  phone: string;
  createdAt: Date;
}

export interface Song {
  id: string;
  title: string;
  url: string;
  createdAt: Date;
}

export function composeBody(text: string | null, songUrl: string | null): string {
  const parts = [text?.trim(), songUrl?.trim()].filter((part): part is string => Boolean(part));
  if (parts.length === 0) {
    throw new ValidationError('empty_message', 'Informe uma mensagem, uma música ou ambos.');
  }

  const body = parts.join(' ');
  const length = [...body].length;
  if (length > SMS_MAX_LENGTH) {
    throw new ValidationError(
      'chars_exceeded',
      `O SMS ficou com ${length} caracteres; o limite é ${SMS_MAX_LENGTH}.`,
    );
  }
  return body;
}

export function canBeResent(status: MessageStatus): boolean {
  return status === MessageStatus.Pending || status === MessageStatus.Failed;
}

export function isDelivered(delivery: string): boolean {
  return delivery.toLowerCase() === 'delivered';
}
