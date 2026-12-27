import { PrismaClient } from '@prisma/client'

// SQLite serializes writes. A second concurrent BEGIN on Prisma's default
// pool can block the first transaction's continuation until both expire.
// Queue work on one connection, outside network I/O and backup processing.
const url = process.env.DATABASE_URL
export const prisma = new PrismaClient({
  datasourceUrl: url && !url.includes('?') ? url + '?connection_limit=1' : url,
  transactionOptions: { maxWait: 15_000, timeout: 15_000 },
  log: ['error', 'warn'],
})
