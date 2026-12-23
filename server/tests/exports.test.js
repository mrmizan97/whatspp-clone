/**
 * Export cleanup — the scheduled job that deletes old export files
 */
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import cleanupExports from '../jobs/cleanupExports.js';

let dir;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'exports-'));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const writeAged = async (name, ageHours) => {
  const filePath = path.join(dir, name);
  await fs.writeFile(filePath, '[]');
  const time = new Date(Date.now() - ageHours * 3600 * 1000);
  await fs.utimes(filePath, time, time);
};

describe('cleanupExports', () => {
  test('removes exports older than the TTL and keeps newer ones', async () => {
    await writeAged('old.json', 30);
    await writeAged('fresh.json', 1);

    const result = await cleanupExports({ dir, ttlHours: 24 });

    expect(result).toEqual({ removed: 1 });
    expect(await fs.readdir(dir)).toEqual(['fresh.json']);
  });

  test('leaves files that are not exports alone', async () => {
    await writeAged('notes.txt', 30);

    const result = await cleanupExports({ dir, ttlHours: 24 });

    expect(result).toEqual({ removed: 0 });
    expect(await fs.readdir(dir)).toEqual(['notes.txt']);
  });

  test('does nothing before the first export exists', async () => {
    const result = await cleanupExports({ dir: path.join(dir, 'missing'), ttlHours: 24 });

    expect(result).toEqual({ removed: 0 });
  });
});
