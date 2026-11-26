import { ValidationError } from './errors.js';

/**
 * Devolve o celular no formato da SMS Mais: 55 + DDD + 9 dígitos.
 * Celular antigo de 8 dígitos ganha o nono dígito; telefone fixo é recusado.
 */
export function normalizePhone(input: string): string {
  let digits = input.replace(/\D/g, '');
  if (digits.length === 12 || digits.length === 13) {
    if (!digits.startsWith('55')) throw invalid();
    digits = digits.slice(2);
  }

  const match = /^([1-9][1-9])(\d{8,9})$/.exec(digits);
  if (!match) throw invalid();
  const [, ddd, number = ''] = match;

  if (number.length === 9) {
    if (number[0] !== '9') throw invalid();
    return `55${ddd}${number}`;
  }
  if ('6789'.includes(number[0] ?? '')) return `55${ddd}9${number}`;
  throw new ValidationError('invalid_number', 'Esse número é de telefone fixo, que não recebe SMS. Informe um celular.');
}

function invalid(): ValidationError {
  return new ValidationError(
    'invalid_number',
    'Celular inválido. Use DDD + 9 dígitos, ex.: (11) 99999-9999.',
  );
}
