import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { RequestUser } from './decorators';

interface SignPayload {
  user_id: string;
  role?: string | null;
  merchant_id?: number | null;
  phone?: string | null;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger('AuthService');

  constructor(private readonly jwtService: JwtService) {}

  /** 登录成功后签发 JWT，载荷只放身份标识，不落敏感信息 */
  sign(user: SignPayload): string {
    const payload = {
      sub: user.user_id,
      role: String(user.role || 'consumer'),
      merchant_id: user.merchant_id ?? null,
      phone: user.phone ?? null,
    };
    return this.jwtService.sign(payload);
  }

  /** 校验并解析 token，失败返回 null（由 Guard 决定是否放行） */
  verify(token: string): RequestUser | null {
    try {
      const payload = this.jwtService.verify<{
        sub: string;
        role?: string;
        merchant_id?: number | null;
        phone?: string | null;
      }>(token);
      return {
        userId: payload.sub,
        role: String(payload.role || 'consumer'),
        merchantId: payload.merchant_id ?? null,
        phone: payload.phone ?? null,
      };
    } catch (err) {
      this.logger.debug(`JWT 校验失败: ${(err as Error)?.message}`);
      return null;
    }
  }
}
