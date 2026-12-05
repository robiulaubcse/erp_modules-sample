import type { VercelRequest, VercelResponse } from '@vercel/node';
import { verifyAuthToken, checkUserRateLimit } from '../lib/firebase-admin.js';
import { generatePlannerSuggestion } from '../lib/planner-service.js';

export default async function handler(req: VercelRequest | any, res: VercelResponse | any) {
  // Only accept POST
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method Not Allowed', message: 'Only POST requests are supported.' });
  }

  try {
    // 1. Verify Authorization header & Firebase ID token
    const authHeader = req.headers.authorization;
    let decodedToken;
    try {
      decodedToken = await verifyAuthToken(authHeader);
    } catch (authErr: any) {
      return res.status(401).json({
        error: "Unauthorized",
        message: authErr?.message || "Invalid or missing Firebase ID token."
      });
    }

    // 2. Per-user in-memory rate limiting (max 10 requests / minute)
    const userUid = decodedToken.uid;
    const rateLimitStatus = checkUserRateLimit(userUid);
    if (!rateLimitStatus.allowed) {
      res.setHeader("Retry-After", String(rateLimitStatus.retryAfterSeconds));
      return res.status(429).json({
        error: "Too Many Requests",
        message: `Rate limit exceeded. Maximum 10 requests per minute allowed per user. Please retry in ${rateLimitStatus.retryAfterSeconds} seconds.`,
        retryAfterSeconds: rateLimitStatus.retryAfterSeconds
      });
    }

    // 3. Validate request payload
    const body = req.body || {};
    const { order, availableRolls } = body;
    if (!order || !availableRolls || !Array.isArray(availableRolls)) {
      return res.status(400).json({
        error: "Bad Request",
        message: "Missing required order or availableRolls array data."
      });
    }

    // 4. Generate suggestion via Gemini AI or mathematical optimization fallback
    const suggestion = await generatePlannerSuggestion(body);

    return res.status(200).json(suggestion);
  } catch (err: any) {
    console.error("[API planner suggest] Error:", err);
    return res.status(500).json({
      error: "Internal Server Error",
      message: err?.message || String(err)
    });
  }
}
