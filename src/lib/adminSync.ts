/**
 * Firestore helpers for the minimal member directory sync and
 * Admin-managed siteContent (`practice`, `learning`, `faith`,
 * `motivational`, `general`).
 *
 * Directory privacy (blueprint F32/F19): the synced summary is
 * identity-only (name/email/provider/joined). Activity metadata —
 * journal/episode/faith-note counts and last-active time — is NOT
 * collected. The document still carries inert `stats` zeros and a
 * `lastActiveAt` equal to the join time purely so it stays valid
 * under the previously published Firestore rules (which required
 * those keys); the new rules accept the minimal shape too, and no
 * reader may display the placeholders.
 */
import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  where,
  setDoc,
} from 'firebase/firestore';
import { db } from './firestore';
import {
  ADMIN_EMAIL,
  MODERATOR_DEFAULT_TTL_DAYS,
  MODERATOR_SCOPE_CONTENT,
  isAuthorizedAdmin,
  isModeratorGrantActive,
  isRulesPermissionError,
  isValidModeratorEmail,
  moderatorHasScope,
  normalizeEmail,
  sanitizeHttpUrl,
  type AdminRole,
} from './admin';
import type {
  AdminUserDirectoryEntry,
  AdminUserStats,
  ModeratorEntry,
  SiteContentItem,
  SiteContentSection,
} from '../types';

const SYNC_COOLDOWN_MS = 180_000;
const recentSyncMap = new Map<string, number>();

const ZERO_STATS: AdminUserStats = {
  episodes: 0,
  thoughtRecords: 0,
  practiceSessions: 0,
  moodLogs: 0,
  sleepLogs: 0,
  faithNotes: 0,
  reflections: 0,
};

/**
 * Record/refresh this signed-in user's minimal directory summary under
 * `adminUsers/{uid}` (strictly owner-written per `firestore.rules`;
 * readable only by the user themselves or the owner admin — never by
 * moderators). No activity counts are read or written: re-syncing
 * overwrites any legacy counts from older app versions with zeros.
 */
export async function syncOwnDirectorySummary(
  user: User,
  force = false,
): Promise<void> {
  if (!user?.uid) return;
  const now = Date.now();
  const last = recentSyncMap.get(user.uid) ?? 0;
  if (!force && now - last < SYNC_COOLDOWN_MS) return;
  recentSyncMap.set(user.uid, now);

  try {
    const ref = doc(db, 'adminUsers', user.uid);
    let createdAt =
      Date.parse(user.metadata?.creationTime ?? '') || now;
    try {
      const existing = await getDoc(ref);
      if (existing.exists()) {
        const data = existing.data() as Partial<AdminUserDirectoryEntry>;
        if (typeof data.createdAt === 'number' && data.createdAt > 0) {
          createdAt = data.createdAt;
        }
      }
    } catch {
      /* ignore pre-read failure and attempt write */
    }

    const provider =
      user.providerData?.[0]?.providerId || 'password';

    const entry: AdminUserDirectoryEntry = {
      uid: user.uid,
      displayName: (user.displayName || '').trim().slice(0, 120) || 'Member',
      email: (user.email || '').trim().slice(0, 200),
      provider: provider.slice(0, 40),
      createdAt,
      // Inert legacy placeholders (see header): join time, not
      // activity; zero counts, never real ones.
      lastActiveAt: createdAt,
      stats: { ...ZERO_STATS },
    };

    await setDoc(ref, entry);
  } catch {
    /* keep silent offline or when permissions do not allow write */
  }
}

/**
 * Member directory, newest members first. Admin-only under the rules.
 * Legacy documents written by older app versions may still hold real
 * activity counts/last-active in Firestore until that member next
 * signs in and re-syncs; they are stripped here so no UI can show
 * them in the meantime.
 */
export async function listAdminUsers(): Promise<AdminUserDirectoryEntry[]> {
  const snap = await getDocs(
    query(collection(db, 'adminUsers'), orderBy('createdAt', 'desc')),
  );
  return snap.docs.map((d) => {
    const raw = d.data() as Partial<AdminUserDirectoryEntry>;
    const createdAt = typeof raw.createdAt === 'number' ? raw.createdAt : 0;
    return {
      uid: raw.uid || d.id,
      displayName: raw.displayName || 'Member',
      email: raw.email || '',
      provider: raw.provider || 'password',
      createdAt,
      lastActiveAt: createdAt,
      stats: { ...ZERO_STATS },
    };
  });
}

export async function deleteAdminUserSummary(uid: string): Promise<void> {
  await deleteDoc(doc(db, 'adminUsers', uid));
}

export interface SiteContentDraft {
  id?: string;
  section: SiteContentSection;
  title: string;
  subtitle?: string;
  body: string;
  titleBn?: string;
  subtitleBn?: string;
  bodyBn?: string;
  faithPath?: SiteContentItem['faithPath'] | '';
  reference?: string;
  sourceUrl?: string;
  published: boolean;
  createdAt?: number;
}

export async function listSiteContent(
  publishedOnly = false,
): Promise<SiteContentItem[]> {
  const snap = await getDocs(
    publishedOnly
      ? query(collection(db, 'siteContent'), where('published', '==', true))
      : collection(db, 'siteContent'),
  );
  const items = snap.docs.map((d) => {
    const raw = d.data() as Omit<SiteContentItem, 'id'>;
    return {
      id: d.id,
      section: raw.section,
      title: raw.title,
      subtitle: raw.subtitle ?? '',
      body: raw.body,
      titleBn: raw.titleBn ?? '',
      subtitleBn: raw.subtitleBn ?? '',
      bodyBn: raw.bodyBn ?? '',
      faithPath: raw.faithPath,
      reference: raw.reference ?? '',
      sourceUrl: raw.sourceUrl ?? '',
      published: Boolean(raw.published),
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
      updatedBy: raw.updatedBy ?? '',
    };
  });
  const filtered = publishedOnly ? items.filter((item) => item.published) : items;
  return filtered.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveSiteContentItem(
  adminUid: string,
  draft: SiteContentDraft,
): Promise<SiteContentItem> {
  const title = draft.title.trim().slice(0, 160);
  const body = draft.body.trim().slice(0, 5000);
  if (!title) throw new Error('Please enter a title.');
  if (!body) throw new Error('Please write the note content.');

  const rawUrl = (draft.sourceUrl ?? '').trim();
  const safeUrl = sanitizeHttpUrl(rawUrl);
  if (rawUrl && !safeUrl) {
    throw new Error('Source URL must start with https:// or http://');
  }

  const now = Date.now();
  const id =
    draft.id ||
    `${draft.section}-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const payload: Record<string, unknown> = {
    section: draft.section,
    title,
    subtitle: (draft.subtitle ?? '').trim().slice(0, 200),
    body,
    reference: (draft.reference ?? '').trim().slice(0, 200),
    sourceUrl: safeUrl.slice(0, 500),
    published: Boolean(draft.published),
    createdAt: draft.createdAt && draft.createdAt > 0 ? draft.createdAt : now,
    updatedAt: now,
    updatedBy: adminUid,
  };
  // Optional BN/faith fields are only sent when set, so ordinary saves
  // still pass Firestore rules that predate them. Saving BN text or a
  // faith path needs the updated firestore.rules published.
  const titleBn = (draft.titleBn ?? '').trim().slice(0, 160);
  const subtitleBn = (draft.subtitleBn ?? '').trim().slice(0, 200);
  const bodyBn = (draft.bodyBn ?? '').trim().slice(0, 5000);
  if (titleBn) payload.titleBn = titleBn;
  if (subtitleBn) payload.subtitleBn = subtitleBn;
  if (bodyBn) payload.bodyBn = bodyBn;
  if (draft.faithPath) payload.faithPath = draft.faithPath;

  await setDoc(doc(db, 'siteContent', id), payload);
  return { id, ...payload } as SiteContentItem;
}

export async function deleteSiteContentItem(id: string): Promise<void> {
  await deleteDoc(doc(db, 'siteContent', id));
}

/**
 * Moderators live at `moderators/{normalizedEmail}`. Only the owner
 * admin may list/appoint/remove them (`firestore.rules` enforces this;
 * the client checks here just give the UI clean, mappable errors).
 * A moderator proves who they are with a verified email on their auth
 * token matching the document id — no uid needs to be known up front.
 */

function toModeratorEntry(
  id: string,
  raw: Partial<ModeratorEntry> & { expiresAt?: unknown },
): ModeratorEntry {
  // Stored as a Firestore Timestamp so rules can compare it against
  // request.time directly; tolerate a plain epoch-ms number too.
  const rawExpiry = raw.expiresAt as
    | { toMillis?: () => number }
    | number
    | undefined;
  const expiresAt =
    typeof rawExpiry === 'number'
      ? rawExpiry
      : typeof rawExpiry?.toMillis === 'function'
        ? rawExpiry.toMillis()
        : 0;
  return {
    email: typeof raw.email === 'string' && raw.email ? raw.email : id,
    uid: typeof raw.uid === 'string' ? raw.uid : '',
    displayName: typeof raw.displayName === 'string' ? raw.displayName : '',
    appointedBy: typeof raw.appointedBy === 'string' ? raw.appointedBy : '',
    appointedAt: typeof raw.appointedAt === 'number' ? raw.appointedAt : 0,
    expiresAt,
    scopes: Array.isArray(raw.scopes)
      ? raw.scopes.filter((s): s is string => typeof s === 'string')
      : [],
  };
}

/** All appointed moderators, most recently appointed first. Admin-only. */
export async function listModerators(): Promise<ModeratorEntry[]> {
  const snap = await getDocs(collection(db, 'moderators'));
  return snap.docs
    .map((d) => toModeratorEntry(d.id, d.data() as Partial<ModeratorEntry>))
    .sort((a, b) => b.appointedAt - a.appointedAt);
}

/**
 * Appoint a moderator by email. `opts.uid`/`opts.displayName` are
 * optional snapshots (e.g. copied from the user directory) and default
 * to empty strings. Throws `Error('invalid-email')` for a malformed
 * address, `Error('owner-cannot-be-moderator')` for the owner admin's
 * own email, and `Error('already-moderator')` when a moderator doc for
 * the normalized email already exists.
 */
export async function appointModerator(
  email: string,
  appointedByUid: string,
  opts?: {
    uid?: string;
    displayName?: string;
    /** Grant lifetime in days (default 90). Must be finite and > 0. */
    ttlDays?: number;
    /** Granted scopes (default `['content']`, the only scope today). */
    scopes?: string[];
  },
): Promise<ModeratorEntry> {
  const normalized = normalizeEmail(email);
  if (!isValidModeratorEmail(normalized)) {
    throw new Error('invalid-email');
  }
  if (normalized === ADMIN_EMAIL) {
    throw new Error('owner-cannot-be-moderator');
  }
  const appointedBy = appointedByUid.trim();
  if (!appointedBy) {
    throw new Error('invalid-appointed-by');
  }
  const ref = doc(db, 'moderators', normalized);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    throw new Error('already-moderator');
  }
  const ttlDays = opts?.ttlDays ?? MODERATOR_DEFAULT_TTL_DAYS;
  if (!Number.isFinite(ttlDays) || ttlDays <= 0) {
    throw new Error('invalid-ttl');
  }
  const scopes = (opts?.scopes?.length ? opts.scopes : [MODERATOR_SCOPE_CONTENT])
    .filter((s) => s === MODERATOR_SCOPE_CONTENT)
    .slice(0, 4);
  if (scopes.length === 0) throw new Error('invalid-scope');
  const now = Date.now();
  const entry: ModeratorEntry = {
    email: normalized,
    uid: (opts?.uid ?? '').trim().slice(0, 128),
    displayName: (opts?.displayName ?? '').trim().slice(0, 120),
    appointedBy,
    appointedAt: now,
    expiresAt: now + ttlDays * 86_400_000,
    scopes,
  };
  // expiresAt is stored as a Timestamp so firestore.rules can compare
  // it with request.time; the returned entry keeps epoch ms. No legacy
  // no-expiry fallback: if the published rules reject this shape, the
  // appointment fails loudly (rules-not-published banner) instead of
  // silently creating a grant that never expires.
  await setDoc(ref, {
    ...entry,
    expiresAt: Timestamp.fromMillis(entry.expiresAt),
  });
  return entry;
}

/** Remove a moderator by email (case/whitespace-insensitive). Admin-only. */
export async function removeModerator(email: string): Promise<void> {
  const normalized = normalizeEmail(email);
  if (!isValidModeratorEmail(normalized)) {
    throw new Error('invalid-email');
  }
  await deleteDoc(doc(db, 'moderators', normalized));
}

/**
 * Whether this signed-in user is an appointed moderator. False unless
 * they have a verified email; otherwise reads their own
 * `moderators/{normalizedEmail}` doc (readable by its owner under the
 * rules) and reports whether it exists.
 *
 * Permission-denied errors are rethrown (not swallowed as `false`) so
 * the UI can distinguish "not a moderator" from "moderator rules not
 * published yet" — under the old rules every `moderators/` read is
 * denied. Any other error (offline, transient) resolves to `false`.
 */
export async function checkOwnModeratorStatus(
  user: Pick<User, 'email' | 'emailVerified'> | null | undefined,
): Promise<boolean> {
  if (!user || user.emailVerified !== true || !user.email) return false;
  const normalized = normalizeEmail(user.email);
  if (!normalized) return false;
  try {
    const snap = await getDoc(doc(db, 'moderators', normalized));
    if (!snap.exists()) return false;
    const entry = toModeratorEntry(
      normalized,
      (snap.data() ?? {}) as Partial<ModeratorEntry>,
    );
    // Expired or out-of-scope grants confer nothing (rules enforce
    // the same, so a stale client cannot act on them either).
    return isModeratorGrantActive(entry) && moderatorHasScope(entry);
  } catch (err) {
    if (isRulesPermissionError(err)) throw err;
    return false;
  }
}

/**
 * Resolve the effective admin-console role for a signed-in user. The
 * owner admin resolves locally with no network call. Everyone else is
 * checked against `moderators/{email}`; a permission-denied error from
 * that check propagates (see `checkOwnModeratorStatus`) so the UI can
 * surface unpublished rules instead of silently treating the user as
 * having no role.
 */
export async function resolveAdminRole(
  user:
    Pick<User, 'email' | 'emailVerified' | 'providerData'> | null | undefined,
): Promise<AdminRole> {
  if (isAuthorizedAdmin(user)) return 'admin';
  return (await checkOwnModeratorStatus(user)) ? 'moderator' : 'none';
}
