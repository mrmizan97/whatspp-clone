import dotenv from 'dotenv';
dotenv.config();

import { Worker } from 'bullmq';
import { EXPORT_QUEUE, exportQueue, redisConnection } from './queues/exportQueue.js';
import exportMessages from './jobs/exportMessages.js';
import cleanupExports from './jobs/cleanupExports.js';

// Runs separately from server.js: `npm run worker` (PM2 keeps it alive on the server).

const handlers = {
  'export-messages': (job) => exportMessages(job),
  'cleanup-exports': () => cleanupExports(),
};

const worker = new Worker(EXPORT_QUEUE, async (job) => {
  const handler = handlers[job.name];
  if (!handler) throw new Error(`No handler for job "${job.name}"`);
  return handler(job);
}, { connection: redisConnection });

worker.on('completed', (job, result) => console.log(`${job.name} #${job.id} done`, result));
worker.on('failed', (job, err) => console.error(`${job?.name} #${job?.id} failed:`, err.message));
worker.on('error', (err) => console.error('Worker error:', err.message));

// The schedule is stored in Redis. Upsert updates the existing entry, so
// registering it on every start never creates a duplicate.
await exportQueue.upsertJobScheduler(
  'cleanup-exports',
  { pattern: process.env.EXPORT_CLEANUP_CRON || '0 * * * *' },
  { name: 'cleanup-exports' },
);

console.log('Export worker started');

// PM2 sends SIGINT on stop/restart; let the running job finish first.
const shutdown = async () => {
  await worker.close();
  await exportQueue.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
