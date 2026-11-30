import 'dotenv/config';
import { parseArgs } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { hashPassword } from '../src/modules/auth/password.js';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    password: { type: 'string' },
    name: { type: 'string' },
    'reset-password': { type: 'boolean', default: false },
  },
  allowPositionals: false,
});

const email = (values.email ?? process.env['OWNER_EMAIL'] ?? '').trim().toLowerCase();
const password = values.password ?? process.env['OWNER_PASSWORD'] ?? '';
const name = (values.name ?? process.env['OWNER_NAME'] ?? 'Owner').trim();

function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  fail('provide a valid --email (or OWNER_EMAIL)');
}

if (password.length < 12) {
  fail('provide --password (or OWNER_PASSWORD) with at least 12 characters');
}

if (name.length < 2 || name.length > 120) {
  fail('provide --name (or OWNER_NAME) between 2 and 120 characters');
}

const connectionString =
  process.env['DATABASE_URL'] ??
  'postgresql://postgres:postgres@localhost:51214/template1?sslmode=disable';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

try {
  const existing = await prisma.user.findUnique({ where: { email } });
  const passwordHash = await hashPassword(password);

  if (existing && !values['reset-password']) {
    fail(
      `a user with ${email} already exists. Use --reset-password to replace its password deliberately.`,
    );
  }

  if (existing) {
    const user = await prisma.user.update({
      where: { id: existing.id },
      data: {
        passwordHash,
        name,
        role: 'OWNER',
        isActive: true,
        deletedAt: null,
        passwordChangedAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
      select: { id: true, email: true, name: true, role: true },
    });

    const revoked = await prisma.refreshSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    console.log('Owner password reset.', { ...user, sessionsRevoked: revoked.count });
  } else {
    const user = await prisma.user.create({
      data: { email, name, passwordHash, role: 'OWNER' },
      select: { id: true, email: true, name: true, role: true },
    });

    console.log('Owner created.', user);
  }
} finally {
  await prisma.$disconnect();
}
