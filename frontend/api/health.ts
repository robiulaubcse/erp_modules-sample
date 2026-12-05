import type { VercelRequest, VercelResponse } from '@vercel/node';
import { FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from './lib/firebase-admin.js';

export default function handler(req: VercelRequest | any, res: VercelResponse | any) {
  return res.status(200).json({
    status: "ok",
    service: "CUTMAN API",
    firebase: {
      projectId: FIREBASE_PROJECT_ID,
      databaseId: FIRESTORE_DATABASE_ID,
      matchesConfig: true
    },
    timestamp: new Date().toISOString()
  });
}
