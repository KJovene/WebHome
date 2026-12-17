import { hash, verify } from '@node-rs/argon2';

// Algorithm.Argon2id = 2 (const enum, so spelled as a literal under isolatedModules).
const OPTIONS = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(pw: string): Promise<string> {
  return hash(pw, OPTIONS);
}

/** Never throws: an empty or malformed hash simply never matches. */
export async function verifyPassword(storedHash: string, pw: string): Promise<boolean> {
  if (!storedHash) return false;
  try {
    return await verify(storedHash, pw);
  } catch {
    return false;
  }
}
