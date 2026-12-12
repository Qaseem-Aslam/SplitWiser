import { Global, Module } from '@nestjs/common';
import { AuthGuard } from './auth.guard.js';
import { SystemController } from './system.controller.js';

@Global()
@Module({
  controllers: [SystemController],
  providers: [AuthGuard],
  exports: [AuthGuard],
})
export class CommonModule {}
