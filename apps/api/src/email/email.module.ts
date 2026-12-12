import { Global, Module } from '@nestjs/common';
import { DevInboxEmailProvider } from './dev-inbox-email.provider.js';
import { DevController } from './dev.controller.js';
import { EMAIL_PROVIDER } from './email.interface.js';

@Global()
@Module({
  controllers: [DevController],
  providers: [
    {
      provide: EMAIL_PROVIDER,
      useClass: DevInboxEmailProvider,
    },
  ],
  exports: [EMAIL_PROVIDER],
})
export class EmailModule {}
