import { SetMetadata, createParamDecorator, ExecutionContext } from '@nestjs/common';

/** 标记为公开接口：无需登录即可访问 */
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** 标记接口允许的角色，如 @Roles('admin', 'merchant') */
export const ROLES_KEY = 'roles';
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);

/** 标记接口需要登录（任意角色），与 @Roles 二选一或叠加使用 */
export const AUTH_REQUIRED_KEY = 'authRequired';
export const Authenticated = () => SetMetadata(AUTH_REQUIRED_KEY, true);

export interface RequestUser {
  userId: string;
  role: string;
  merchantId: number | null;
  phone: string | null;
}

/** 从请求上下文读取已解析的登录用户（由 JwtAuthGuard 注入） */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestUser | null => {
    const request = ctx.switchToHttp().getRequest();
    return request.user || null;
  },
);
