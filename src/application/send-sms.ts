import type {
  MessageRepository,
  RecipientRepository,
  SongRepository,
} from '../contracts/repositories.js';
import type { SmsSender } from '../contracts/sms-gateway.js';
import { NotFoundError, ValidationError } from '../domain/errors.js';
import { MessageStatus, canBeResent, composeBody, type Message } from '../domain/message.js';
import { normalizePhone } from '../domain/phone.js';
import { shortenSongUrl } from '../domain/song-url.js';

export interface SendSmsCommand {
  /** Destinatário cadastrado... */
  recipientId?: string;
  /** ...ou número avulso. */
  to?: string;
  text?: string;
  /** Música cadastrada... */
  songId?: string;
  /** ...ou URL avulsa. */
  songUrl?: string;
}

export class SendSms {
  constructor(
    private readonly sender: SmsSender,
    private readonly messages: MessageRepository,
    private readonly recipients: RecipientRepository,
    private readonly songs: SongRepository,
  ) {}

  async execute(command: SendSmsCommand): Promise<Message> {
    const { phone, recipientId } = await this.resolveDestination(command);
    const { songUrl, songId } = await this.resolveSong(command);
    const text = command.text?.trim() || null;
    const body = composeBody(text, songUrl);

    const message = await this.messages.create({
      recipientId,
      songId,
      phone,
      text,
      songUrl,
      body,
    });
    return this.dispatch(message);
  }

  async retry(id: string): Promise<Message> {
    const message = await this.messages.findById(id);
    if (!message) throw new NotFoundError('Mensagem');
    if (!canBeResent(message.status)) {
      throw new ValidationError(
        'not_resendable',
        `Mensagem com status "${message.status}" não pode ser reenviada.`,
      );
    }
    return this.dispatch(message);
  }

  private async dispatch(message: Message): Promise<Message> {
    try {
      const result = await this.sender.send({
        to: message.phone,
        message: message.body,
        externalId: message.id,
      });
      const rejected = result.status === MessageStatus.Rejected;
      return await this.messages.saveDispatchOutcome(message.id, {
        status: result.status,
        providerId: result.providerId,
        error: rejected ? result.detail : null,
        sentAt: rejected ? undefined : new Date(),
      });
    } catch (error) {
      return this.messages.saveDispatchOutcome(message.id, {
        status: MessageStatus.Failed,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async resolveDestination(command: SendSmsCommand) {
    if (command.recipientId) {
      const recipient = await this.recipients.findById(command.recipientId);
      if (!recipient) throw new NotFoundError('Destinatário');
      return { phone: recipient.phone, recipientId: recipient.id };
    }
    if (command.to) {
      const phone = normalizePhone(command.to);
      const known = await this.recipients.findByPhone(phone);
      return { phone, recipientId: known?.id ?? null };
    }
    throw new ValidationError('missing_destination', 'Informe recipientId ou to.');
  }

  private async resolveSong(command: SendSmsCommand) {
    if (command.songId) {
      const song = await this.songs.findById(command.songId);
      if (!song) throw new NotFoundError('Música');
      return { songUrl: shortenSongUrl(song.url), songId: song.id };
    }
    const songUrl = command.songUrl?.trim();
    return { songUrl: songUrl ? shortenSongUrl(songUrl) : null, songId: null };
  }
}
