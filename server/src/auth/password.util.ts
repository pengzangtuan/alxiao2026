import * as bcrypt from 'bcryptjs';

const BCRYPT_PREFIXES = ['$2a$', '$2b$', '$2y$'];

/** 判断数据库中的密码是否已经是 bcrypt 哈希 */
export function isHashedPassword(stored: string | null | undefined): boolean {
  if (!stored) return false;
  return BCRYPT_PREFIXES.some((prefix) => stored.startsWith(prefix));
}

/** 明文密码 → bcrypt 哈希（cost 10，兼顾安全与性能） */
export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export interface VerifyResult {
  valid: boolean;
  /** 库里是明文但校验通过时置为 true，调用方应异步改写为哈希（渐进迁移） */
  needsRehash: boolean;
}

/**
 * 校验密码，兼容历史明文数据：
 * - 库里是 bcrypt 哈希 → bcrypt.compare
 * - 库里是明文（历史遗留）→ 直接比较，并通过 needsRehash 提示迁移
 */
export async function verifyPassword(
  plain: string,
  stored: string | null | undefined,
): Promise<VerifyResult> {
  if (!stored) return { valid: false, needsRehash: false };
  if (isHashedPassword(stored)) {
    const valid = await bcrypt.compare(plain, stored);
    return { valid, needsRehash: false };
  }
  return { valid: plain === stored, needsRehash: true };
}
