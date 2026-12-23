import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { Op } from 'sequelize';
import { Message } from '../models/Message.js';
import { EXPORT_DIR } from './exportDir.js';

// Writes every message the user sent or received to a JSON file and
// returns the URL to download it from.
export default async function exportMessages(job) {
  const { userId } = job.data;

  const messages = await Message.findAll({
    where: { [Op.or]: [{ senderId: userId }, { receiverId: userId }] },
    attributes: ['id', 'type', 'senderId', 'receiverId', 'groupId', 'content', 'attachmentPath', 'createdAt'],
    order: [['createdAt', 'ASC']],
  });

  await fs.mkdir(EXPORT_DIR, { recursive: true });

  // The random part stops anyone guessing another user's download URL.
  const fileName = `messages-${userId}-${Date.now()}-${crypto.randomUUID()}.json`;
  await fs.writeFile(path.join(EXPORT_DIR, fileName), JSON.stringify(messages, null, 2));

  return { count: messages.length, file: `/uploads/exports/${fileName}` };
}
