import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Served by the existing /uploads static route.
export const EXPORT_DIR = path.join(__dirname, '..', 'uploads', 'exports');
