import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { envValidationSchema } from './config/env.validation.js';
import { OriginGuard } from './common/guards/origin.guard.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ActivityModule } from './modules/activity/activity.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { BlogModule } from './modules/blog/blog.module.js';
import { ClientsModule } from './modules/clients/clients.module.js';
import { ContentModule } from './modules/content/content.module.js';
import { DeliveryModule } from './modules/delivery/delivery.module.js';
import { FinanceModule } from './modules/finance/finance.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { LeadsModule } from './modules/leads/leads.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { ProposalsModule } from './modules/proposals/proposals.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { TasksModule } from './modules/tasks/tasks.module.js';
import { UsersModule } from './modules/users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: [join(process.cwd(), '.env'), join(process.cwd(), 'apps/api/.env')],
      validate: (config: Record<string, unknown>) => {
        const { error, value } = envValidationSchema.validate(config, {
          abortEarly: false,
          allowUnknown: true,
        });

        if (error) {
          throw new Error(`Environment validation failed: ${error.message}`);
        }

        return value as Record<string, unknown>;
      },
    }),
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const isDevelopment = configService.get<string>('NODE_ENV') === 'development';

        return {
          pinoHttp: {
            level: configService.get<string>('LOG_LEVEL') ?? 'info',
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'res.headers["set-cookie"]',
              ],
              censor: '[REDACTED]',
            },
            transport: isDevelopment
              ? {
                  target: 'pino-pretty',
                  options: {
                    singleLine: true,
                    colorize: true,
                  },
                }
              : undefined,
          },
        };
      },
    }),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: 100,
      },
    ]),
    PrismaModule,
    AuthModule,
    HealthModule,
    ContentModule,
    LeadsModule,
    ClientsModule,
    ProposalsModule,
    DeliveryModule,
    FinanceModule,
    TasksModule,
    BlogModule,
    MediaModule,
    NotificationsModule,
    SettingsModule,
    AnalyticsModule,
    ActivityModule,
    UsersModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: OriginGuard,
    },
  ],
})
export class AppModule {}
