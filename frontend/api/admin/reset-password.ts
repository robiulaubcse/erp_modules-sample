import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  extractBearerToken,
  verifyAuthToken,
  verifyAdminAuthorization
} from '../lib/firebase-admin.js';

export default async function handler(req: VercelRequest | any, res: VercelResponse | any) {
  // Only accept POST
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed', message: 'Only POST requests are supported.' });
  }

  try {
    // 1. Verify Authorization header & Firebase ID token
    const authHeader = req.headers.authorization;
    const idToken = extractBearerToken(authHeader);
    let decodedToken;
    try {
      decodedToken = await verifyAuthToken(authHeader);
    } catch (authErr: any) {
      return res.status(401).json({
        error: "Unauthorized",
        message: authErr?.message || "Invalid or missing Firebase ID token."
      });
    }

    // 2. Verify Caller has ADMIN authorization
    const adminCheck = await verifyAdminAuthorization(decodedToken, idToken);
    if (!adminCheck.isAuthorized) {
      return res.status(403).json({
        error: "Forbidden",
        message: adminCheck.reason || "Caller must have ADMIN role."
      });
    }

    // 3. Direct server-side password resets require Admin SDK IAM access (unavailable on Starter Tier)
    return res.status(501).json({
      error: "Not Supported on Starter Tier",
      message: "Direct server-side password resets are disabled on this Starter Tier project. Use client-side password reset emails via Firebase Auth instead."
    });
  } catch (err: any) {
    console.error("[API reset-password] Error:", err);
    return res.status(500).json({
      error: "Internal Server Error",
      message: err?.message || String(err)
    });
  }
}
