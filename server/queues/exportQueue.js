import dotenv from 'dotenv';
import { Queue } from 'bullmq';

dotenv.config();

export const EXPORT_QUEUE = 'exports';

export const redisConnection = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: Number(process.env.REDIS_PORT || 6379),
};

// enableOfflineQueue: false makes add() fail fast when Redis is down,
// instead of leaving the HTTP request hanging.
export const exportQueue = new Queue(EXPORT_QUEUE, {
  connection: { ...redisConnection, enableOfflineQueue: false },
});

// Without a listener, a Redis error event would crash the API process.
exportQueue.on('error', (err) => {
  console.error('Export queue error:', err.message);
});
