import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { hashPassword } from '../auth/password.js';

/** Prompts on stderr and reads one line from stdin without echoing it. */
function promptHidden(question: string): Promise<string> {
  let muted = false;
  const out = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stderr.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output: out, terminal: process.stdin.isTTY });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      if (process.stdin.isTTY) process.stderr.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

const password = await promptHidden('Mot de passe : ');
if (!password) {
  console.error('Mot de passe vide, abandon.');
  process.exit(1);
}
console.log(await hashPassword(password));
