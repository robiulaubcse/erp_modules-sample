import { useEffect, useMemo, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { MASTER_CREDENTIALS, MasterAccount, User } from '../types';

export interface PatternMasterRecord {
  id?: string;
  name: string;
  loginId: string;
  uid?: string | null;
  aliases: string[];
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export const DEFAULT_STYLE_MASTERS: string[] = MASTER_CREDENTIALS.map(m => m.name);

export function isPatternMasterUserProfile(u: Partial<User> | null | undefined): boolean {
  if (!u) return false;
  const roles = u.roles || [];
  if (roles.includes('ADMIN') || roles.includes('PENDING')) return false;
  if (u.rolePreset === 'P_MASTER') return true;
  if (roles.includes('SEWING') && !roles.includes('PLANNER')) return true;

  const disp = (u.displayName || '').trim().toLowerCase();
  const slug = (u.loginSlug || (u.email || '').split('@')[0] || '').trim().toLowerCase();
  return MASTER_CREDENTIALS.some(
    m => m.name.toLowerCase() === disp || m.loginId.toLowerCase() === slug || m.aliases.includes(disp)
  );
}

export function buildPatternMasterDocId(nameOrSlug: string): string {
  const clean = (nameOrSlug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  return clean || 'master';
}

export function buildMasterAliases(name: string, loginId: string): string[] {
  const candidates = [
    loginId.trim().toLowerCase(),
    name.trim().toLowerCase(),
    name.trim().toLowerCase().replace(/\./g, ''),
    name.trim().toLowerCase().replace(/[\s.]+/g, '')
  ].filter(Boolean);
  return Array.from(new Set(candidates)).slice(0, 10);
}

export async function syncPatternMasterToFirestore(userData: Partial<User>): Promise<void> {
  if (!db) return;
  const rawName = (userData.displayName || userData.loginSlug || '').trim();
  const rawSlug = (userData.loginSlug || (userData.email || '').split('@')[0] || rawName).trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  if (!rawName && !rawSlug) return;

  const matchedStatic = MASTER_CREDENTIALS.find(
    m =>
      m.name.toLowerCase() === rawName.toLowerCase() ||
      m.loginId.toLowerCase() === rawSlug ||
      m.aliases.includes(rawName.toLowerCase())
  );

  const canonicalName = matchedStatic ? matchedStatic.name : rawName.toUpperCase();
  const loginId = rawSlug || (matchedStatic ? matchedStatic.loginId : buildPatternMasterDocId(canonicalName));
  const docId = buildPatternMasterDocId(matchedStatic ? matchedStatic.loginId : loginId || canonicalName);
  const nowIso = new Date().toISOString();

  await setDoc(
    doc(db, 'patternMasters', docId),
    {
      name: canonicalName,
      loginId,
      uid: userData.uid || null,
      aliases: buildMasterAliases(canonicalName, loginId),
      active: true,
      updatedAt: nowIso
    },
    { merge: true }
  );
}

export async function removePatternMasterFromFirestore(userData: Partial<User>): Promise<void> {
  if (!db) return;
  const rawName = (userData.displayName || '').trim().toLowerCase();
  const rawSlug = (userData.loginSlug || (userData.email || '').split('@')[0] || '').trim().toLowerCase();

  // Preserve built-in roster entries; only delete custom-added dynamic masters
  const isBuiltIn = MASTER_CREDENTIALS.some(
    m => m.name.toLowerCase() === rawName || m.loginId.toLowerCase() === rawSlug || m.aliases.includes(rawName)
  );
  if (isBuiltIn) return;

  const idsToTry = Array.from(
    new Set([
      rawSlug ? buildPatternMasterDocId(rawSlug) : '',
      rawName ? buildPatternMasterDocId(rawName) : ''
    ].filter(Boolean))
  );

  for (const id of idsToTry) {
    await deleteDoc(doc(db, 'patternMasters', id)).catch(() => {});
  }
}

export function getDynamicMasterCredentials(
  users: User[] = [],
  patternMasterDocs: PatternMasterRecord[] = []
): MasterAccount[] {
  const map = new Map<string, MasterAccount>();
  MASTER_CREDENTIALS.forEach(m => map.set(m.name.toLowerCase(), m));

  patternMasterDocs.forEach(docItem => {
    if (docItem.active === false) return;
    const name = (docItem.name || docItem.loginId || '').trim().toUpperCase();
    if (!name) return;
    const loginId = (docItem.loginId || buildPatternMasterDocId(name)).trim().toLowerCase();
    const existing = map.get(name.toLowerCase());
    if (!existing) {
      map.set(name.toLowerCase(), {
        name,
        loginId,
        aliases: Array.isArray(docItem.aliases) && docItem.aliases.length > 0
          ? docItem.aliases
          : buildMasterAliases(name, loginId)
      });
    }
  });

  users.forEach(u => {
    if (isPatternMasterUserProfile(u)) {
      const name = (u.displayName || u.loginSlug || u.email?.split('@')[0] || '').trim().toUpperCase();
      if (!name) return;
      const loginId = (u.loginSlug || buildPatternMasterDocId(name)).trim().toLowerCase();
      if (!map.has(name.toLowerCase())) {
        map.set(name.toLowerCase(), {
          name,
          loginId,
          aliases: buildMasterAliases(name, loginId)
        });
      }
    }
  });

  return Array.from(map.values());
}

export function getDynamicStyleMasters(
  users: User[] = [],
  patternMasterDocs: PatternMasterRecord[] = []
): string[] {
  const masters = getDynamicMasterCredentials(users, patternMasterDocs);
  const set = new Set<string>(DEFAULT_STYLE_MASTERS);
  masters.forEach(m => set.add(m.name));
  return Array.from(set);
}

export function useDynamicMasters(currentUser?: Partial<User> | null) {
  const [masterDocs, setMasterDocs] = useState<PatternMasterRecord[]>([]);

  const isPending = Boolean(currentUser?.roles?.includes('PENDING'));

  useEffect(() => {
    if (!db || !currentUser?.uid || isPending) {
      setMasterDocs([]);
      return;
    }

    const unsub = onSnapshot(
      collection(db, 'patternMasters'),
      (snap) => {
        setMasterDocs(
          snap.docs.map(d => ({
            id: d.id,
            ...(d.data() as Omit<PatternMasterRecord, 'id'>)
          }))
        );
      },
      (err) => {
        console.warn('Pattern Masters roster listener warning:', err?.message || err);
      }
    );

    return () => unsub();
  }, [currentUser?.uid, isPending]);

  const masterAccounts = useMemo(() => {
    const usersHint =
      currentUser && isPatternMasterUserProfile(currentUser) ? [currentUser as User] : [];
    return getDynamicMasterCredentials(usersHint, masterDocs);
  }, [currentUser, masterDocs]);

  const masterNames = useMemo(
    () => masterAccounts.map(m => m.name),
    [masterAccounts]
  );

  return { masterAccounts, masterNames, masterDocs };
}
