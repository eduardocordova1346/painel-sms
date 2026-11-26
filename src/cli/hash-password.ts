import { createInterface } from 'node:readline';
import { hashPassword } from '../infrastructure/security/password.js';

const MIN_LENGTH = 12;

function ask(question: string): Promise<string> {
  const input = process.stdin;
  const terminal = Boolean(input.isTTY);
  const reader = createInterface({ input, output: process.stderr, terminal });

  return new Promise((resolve) => {
    if (terminal) {
      // Não ecoa o que é digitado.
      const original = (reader as unknown as { _writeToOutput: (text: string) => void })._writeToOutput;
      process.stderr.write(question);
      (reader as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = () => {};
      reader.question('', (answer) => {
        (reader as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = original;
        process.stderr.write('\n');
        reader.close();
        resolve(answer);
      });
    } else {
      reader.once('line', (answer) => {
        reader.close();
        resolve(answer);
      });
    }
  });
}

const password = await ask('Senha do painel: ');
if ([...password].length < MIN_LENGTH) {
  console.error(`A senha precisa ter pelo menos ${MIN_LENGTH} caracteres.`);
  process.exit(1);
}

console.error('Cole a linha abaixo no .env do servidor:');
console.log(`PANEL_PASSWORD_HASH=${await hashPassword(password)}`);
