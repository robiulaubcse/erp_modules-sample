import path from 'path';
import fs from 'fs';
import { initializeApp, getApps, getApp, App } from 'firebase-admin/app';
import { getAuth, Auth, DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

// Configuration resolution with fallback to firebase-applet-config.json
let defaultProjectId = "gen-lang-client-0341117622";
let defaultDatabaseId = "ai-studio-5e3e61f7-3e60-4682-b3ae-b89b237e93e6";

try {
  const configPath = path.resolve(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    const raw = JSON.parse(fs.readFileSync(configPath, "utf-8"));
    if (raw.projectId) defaultProjectId = raw.projectId;
    if (raw.firestoreDatabaseId) defaultDatabaseId = raw.firestoreDatabaseId;
  }
} catch {
  // Ignore fallback file read failure
}

export const FIREBASE_PROJECT_ID = 
  process.env.FIREBASE_PROJECT_ID || 
  process.env.VITE_FIREBASE_PROJECT_ID || 
  defaultProjectId;

export const FIRESTORE_DATABASE_ID = 
  process.env.FIRESTORE_DATABASE_ID || 
  process.env.VITE_FIRESTORE_DATABASE_ID || 
  defaultDatabaseId;

// Initialize Firebase Admin SDK for token verification (no IAM required)
let adminApp: App;
try {
  adminApp = getApps().length
    ? getApp()
    : initializeApp({ projectId: FIREBASE_PROJECT_ID });
} catch (err) {
  console.error("[Firebase Admin] Initialization failed:", err);
  throw err;
}

export const adminAuth: Auth = getAuth(adminApp);

// Exported database binding targeting the named database ID (config metadata only; no server-side reads/writes on Starter Tier)
export const adminDb: Firestore = (FIRESTORE_DATABASE_ID && FIRESTORE_DATABASE_ID !== "(default)")
  ? getFirestore(adminApp, FIRESTORE_DATABASE_ID)
  : getFirestore(adminApp);

export function extractBearerToken(authHeader?: string): string | undefined {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return undefined;
  }
  const token = authHeader.slice("Bearer ".length).trim();
  return token || undefined;
}

/**
 * Verify Firebase ID Token from Authorization header (requires no IAM)
 */
export async function verifyAuthToken(authHeader?: string): Promise<DecodedIdToken> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Missing or invalid Authorization header. Expected 'Bearer <token>'.");
  }

  const idToken = extractBearerToken(authHeader);
  if (!idToken) {
    throw new Error("Authorization Bearer token is empty.");
  }

  return await adminAuth.verifyIdToken(idToken);
}

/**
 * Check caller's Firestore user document roles via Firestore REST API using
 * the caller's own Firebase ID token (enforces firestore.rules without IAM).
 */
async function checkUserDocAdminRoleViaRest(uid: string, idToken: string): Promise<boolean> {
  try {
    const dbId = FIRESTORE_DATABASE_ID || "(default)";
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      FIREBASE_PROJECT_ID
    )}/databases/${encodeURIComponent(dbId)}/documents/users/${encodeURIComponent(uid)}`;

    const resp = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${idToken}` }
    });

    if (!resp.ok) {
      return false;
    }

    const docJson: any = await resp.json().catch(() => null);
    const values = docJson?.fields?.roles?.arrayValue?.values;
    if (!Array.isArray(values)) return false;

    return values.some((entry: any) => entry?.stringValue === "ADMIN");
  } catch (err) {
    console.warn("[Admin Auth] Failed to verify Firestore user document roles via REST:", err);
    return false;
  }
}

/**
 * Robust Admin Authorization check
 * Priority:
 * 1. Custom Claims: decodedToken.admin === true or role === 'ADMIN'
 * 2. Environment variable: ADMIN_UIDS list matching decodedToken.uid
 * 3. Master owner email check
 * 4. Firestore Document via caller ID token (REST API obeying firestore.rules)
 */
export async function verifyAdminAuthorization(
  decodedToken: DecodedIdToken,
  idToken?: string
): Promise<{ isAuthorized: boolean; reason?: string }> {
  // 1. Check custom claims
  if (
    decodedToken.admin === true || 
    decodedToken.role === 'ADMIN' || 
    (Array.isArray(decodedToken.roles) && decodedToken.roles.includes('ADMIN'))
  ) {
    return { isAuthorized: true };
  }

  // 2. Check environment variable ADMIN_UIDS
  const adminUids = (process.env.ADMIN_UIDS || "")
    .split(",")
    .map(u => u.trim())
    .filter(Boolean);

  if (adminUids.includes(decodedToken.uid)) {
    return { isAuthorized: true };
  }

  // 3. Owner fallback during migration transition
  const email = decodedToken.email?.toLowerCase();
  if (email === 'frshafi.tex@gmail.com') {
    return { isAuthorized: true };
  }

  // 4. Check Firestore users/{uid} document using caller's ID token via REST (obeys firestore.rules, no IAM needed)
  if (idToken) {
    const isDocAdmin = await checkUserDocAdminRoleViaRest(decodedToken.uid, idToken);
    if (isDocAdmin) {
      return { isAuthorized: true };
    }
  }

  return { isAuthorized: false, reason: "Caller does not possess ADMIN role, custom claim, or authorized UID." };
}

// In-memory rate limiter per user UID (max 10 requests / minute)
const userRateLimitMap = new Map<string, { count: number; resetTime: number }>();

export function checkUserRateLimit(uid: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxRequests = 10;

  const record = userRateLimitMap.get(uid);
  if (!record || now > record.resetTime) {
    userRateLimitMap.set(uid, { count: 1, resetTime: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (record.count >= maxRequests) {
    const retryAfter = Math.ceil((record.resetTime - now) / 1000);
    return { allowed: false, retryAfterSeconds: retryAfter };
  }

  record.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}
