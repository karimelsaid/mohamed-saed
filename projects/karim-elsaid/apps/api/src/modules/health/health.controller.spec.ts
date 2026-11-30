import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

describe('HealthController', () => {
  let controller: HealthController;
  const healthService = {
    checkDatabase: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: HealthService, useValue: healthService }],
    }).compile();

    controller = module.get(HealthController);
  });

  it('returns liveness metadata', () => {
    const result = controller.liveness();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('karim-api');
    expect(result.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('returns readiness when the database is up', async () => {
    healthService.checkDatabase.mockResolvedValue({ status: 'up', latencyMs: 3 });

    await expect(controller.readiness()).resolves.toMatchObject({
      status: 'ok',
      database: { status: 'up', latencyMs: 3 },
    });
  });

  it('throws 503 when the database is down', async () => {
    healthService.checkDatabase.mockResolvedValue({ status: 'down', latencyMs: 5 });

    await expect(controller.readiness()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
