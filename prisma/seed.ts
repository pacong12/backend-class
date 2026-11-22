import 'dotenv/config';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

const email = process.env.SUPERADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.SUPERADMIN_PASSWORD;
if (!email || !password) throw new Error('Isi SUPERADMIN_EMAIL dan SUPERADMIN_PASSWORD di .env');
if (password.length < 10) throw new Error('SUPERADMIN_PASSWORD minimal 10 karakter');

const user = await prisma.user.upsert({
  where: { email },
  update: { role: 'SUPERADMIN', isActive: true, emailVerifiedAt: new Date() },
  create: { email, name: 'Super Admin', role: 'SUPERADMIN', passwordHash: await argon2.hash(password), emailVerifiedAt: new Date() },
});
console.log(`Superadmin siap: ${user.email}`);
await prisma.$disconnect();
