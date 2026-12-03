import type { PlaylistEntry } from "../types";
import { foldForMatch, stripFeaturing } from "./ytMatch";

/**
 * Import decisions remembered across *every* import session, not just the
 * one they were made in.
 *
 * Session decisions (`ytSessions.ts`) only come back when the same list is
 * opened again. But the owner's playlists overlap — the same club tracks
 * turn up in a wedding list, a "for club" list and a typed list — and the
 * rows that need a click are exactly the ones where the library holds
 * several copies (radio edit, extended, a remix) or spells the title its own
 * way ("SNM" for "S&M"). The matcher can't know which copy is wanted; the
 * owner's earlier click does. Replaying the saved "For club" match log
 * showed every remaining manual row was of that kind.
 *
 * Each decision is stored under two keys:
 *
 * - `v:<videoId>` — the exact YouTube video (or typed line, whose id is a
 *   hash of the text). Always trustworthy.
 * - `s:<artist>|<title>` — the song, folded the matcher's way, so a
 *   *different upload* of the same song benefits too. Only built from real
 *   YouTube Music artist metadata — never from a bare title ("Animal" is
 *   several songs) and never from a guessed artist.
 *
 * A video-id answer beats a song answer when the two disagree.
 */

export interface LearnedRow {
  key: string;
  path: string;
  kind: "pick" | "deny";
}

export interface LearnedChange {
  keys: string[];
  kind: "pick" | "deny" | "forget";
  paths?: string[];
}

export function learnedKeysFor(entry: PlaylistEntry): string[] {
  const keys = [`v:${entry.videoId}`];
  const artist = entry.artists?.[0]?.trim() || entry.artist?.trim();
  if (artist) {
    const title = foldForMatch(stripFeaturing(entry.title) || entry.title);
    const a = foldForMatch(artist);
    if (a && title) keys.push(`s:${a}|${title}`);
  }
  return keys;
}

export interface LearnedIndex {
  pick: Map<string, string>;
  deny: Map<string, Set<string>>;
}

export function indexLearned(rows: LearnedRow[]): LearnedIndex {
  const pick = new Map<string, string>();
  const deny = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.kind === "pick") pick.set(r.key, r.path);
    else {
      const set = deny.get(r.key) ?? new Set<string>();
      set.add(r.path);
      deny.set(r.key, set);
    }
  }
  return { pick, deny };
}

export interface LearnedForEntry {
  /** The file chosen for this song before, or null. */
  pick: string | null;
  /** Files rejected for this song before. */
  deny: Set<string>;
}

const NONE: LearnedForEntry = { pick: null, deny: new Set() };

export function learnedFor(index: LearnedIndex | null, entry: PlaylistEntry): LearnedForEntry {
  if (!index || (!index.pick.size && !index.deny.size)) return NONE;
  const keys = learnedKeysFor(entry);
  const deny = new Set<string>();
  for (const k of keys) for (const p of index.deny.get(k) ?? []) deny.add(p);
  let pick: string | null = null;
  for (const k of keys) {
    const p = index.pick.get(k);
    // The first key (the video id) is the more specific answer.
    if (p && !deny.has(p)) {
      pick = p;
      break;
    }
  }
  return pick || deny.size ? { pick, deny } : NONE;
}

/** Applies changes locally, the same way `apply_learned` does in the
 * database, so the screen doesn't wait on a round trip. */
export function applyLearnedChanges(index: LearnedIndex, changes: LearnedChange[]): LearnedIndex {
  const pick = new Map(index.pick);
  const deny = new Map([...index.deny].map(([k, v]) => [k, new Set(v)]));
  for (const c of changes) {
    for (const key of c.keys) {
      if (c.kind === "forget") {
        pick.delete(key);
        deny.delete(key);
      } else if (c.kind === "pick") {
        for (const p of c.paths ?? []) {
          pick.set(key, p);
          deny.get(key)?.delete(p);
        }
      } else {
        for (const p of c.paths ?? []) {
          const set = deny.get(key) ?? new Set<string>();
          set.add(p);
          deny.set(key, set);
          if (pick.get(key) === p) pick.delete(key);
        }
      }
    }
  }
  return { pick, deny };
}
