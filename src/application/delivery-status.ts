import type { MessageRepository } from '../contracts/repositories.js';
import type { DeliveryStatusReader } from '../contracts/sms-gateway.js';
import { NotFoundError } from '../domain/errors.js';
import { isDelivered, type Message } from '../domain/message.js';

export interface DeliveryUpdate {
  messageId: string;
  delivery: string;
  occurredAt: Date | null;
  raw: unknown;
}

export class RegisterDeliveryUpdates {
  constructor(private readonly messages: MessageRepository) {}

  async execute(updates: DeliveryUpdate[]): Promise<number> {
    let applied = 0;
    for (const update of updates) {
      const message = await this.messages.findById(update.messageId);
      if (!message) continue;
      await this.messages.recordDelivery(message.id, {
        delivery: update.delivery,
        source: 'webhook',
        raw: update.raw,
        deliveredAt: isDelivered(update.delivery) ? (update.occurredAt ?? new Date()) : null,
      });
      applied += 1;
    }
    return applied;
  }
}

export class SyncDeliveryStatus {
  constructor(
    private readonly reader: DeliveryStatusReader,
    private readonly messages: MessageRepository,
  ) {}

  async execute(id: string): Promise<Message> {
    const message = await this.messages.findById(id);
    if (!message) throw new NotFoundError('Mensagem');

    const status = await this.reader.getStatus(id);
    if (!status || status.delivery === message.delivery) return message;

    return this.messages.recordDelivery(id, {
      delivery: status.delivery,
      source: 'polling',
      raw: status.raw,
      deliveredAt: isDelivered(status.delivery) ? (status.occurredAt ?? new Date()) : null,
    });
  }
}
