import fs from 'fs/promises';
import path from 'path';
import { EXPORT_DIR } from './exportDir.js';

// Scheduled job: deletes export files older than EXPORT_TTL_HOURS (24 by default).
export default async function cleanupExports({
  dir = EXPORT_DIR,
  ttlHours = Number(process.env.EXPORT_TTL_HOURS || 24),
  now = Date.now(),
} = {}) {
  let files;
  try {
    files = await fs.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return { removed: 0 }; // nothing exported yet
    throw err;
  }

  const cutoff = now - ttlHours * 60 * 60 * 1000;
  let removed = 0;

  for (const name of files) {
    if (!name.endsWith('.json')) continue;

    const filePath = path.join(dir, name);
    const { mtimeMs } = await fs.stat(filePath);
    if (mtimeMs < cutoff) {
      await fs.unlink(filePath);
      removed++;
    }
  }

  return { removed };
}
