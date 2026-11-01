import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from './auth.service';
import { IS_PUBLIC_KEY, ROLES_KEY, AUTH_REQUIRED_KEY, RequestUser } from './decorators';

/**
 * 全局鉴权 Guard（兼容期策略）：
 * - 公开接口（@Public）或未标注鉴权装饰器的接口：无 token 也放行，保证历史接口不瘫痪。
 * - 标 @Authenticated 的接口：必须携带合法 token。
 * - 标 @Roles(...) 的接口：必须携带合法 token 且角色命中。
 *
 * 带 token 的请求统一解析出 req.user，业务代码可逐步从 req.user 取身份，
 * 不再信任 Query/Body 里可伪造的 user_id / admin_user_id。
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const authRequired = this.reflector.getAllAndOverride<boolean>(AUTH_REQUIRED_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest();
    const authHeader =
      request.headers?.authorization || request.headers?.Authorization || '';
    const token = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7)
      : '';

    const user: RequestUser | null = token ? this.authService.verify(token) : null;
    request.user = user;

    if (isPublic) return true;

    if (requiredRoles?.length || authRequired) {
      if (!user) {
        throw new UnauthorizedException('未登录或登录已过期');
      }
      if (requiredRoles?.length && !requiredRoles.includes(user.role)) {
        throw new ForbiddenException('无权限执行此操作');
      }
    }

    return true;
  }
}
