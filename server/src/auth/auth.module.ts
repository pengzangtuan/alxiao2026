import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { loadEnv } from '@/storage/database/supabase-client';

function getJwtSecret(): string {
  loadEnv();
  return process.env.JWT_SECRET || process.env.COZE_JWT_SECRET || 'pengzangtuan-dev-secret-change-me';
}

@Global()
@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '7d' },
    }),
  ],
  providers: [AuthService],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
