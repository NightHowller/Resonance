import { cookies } from "next/headers";
import { createHash, randomBytes } from "node:crypto";
import { getServerSession } from "next-auth";
import type { User } from "@prisma/client";
import { authOptions } from "./auth";
import { prisma } from "./db";

/**
 * Identity resolution.
 *
 * 1. If a next-auth session exists → that user.
 * 2. Otherwise → the local GUEST profile: a cookie holding a random token;
 *    the user row is keyed by its SHA-256 hash. Created lazily on first use —
 *    no login wall, listening works immediately.
 */

export const GUEST_COOKIE = "resonance_guest";

export function hashGuestToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Ensure a guest cookie exists (call from server components/routes that need identity). */
export async function ensureGuestCookie(): Promise<string> {
  const store = await cookies();
  let token = store.get(GUEST_COOKIE)?.value;
  if (!token) {
    token = randomBytes(24).toString("hex");
    store.set(GUEST_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 365 * 24 * 3600,
      path: "/",
    });
  }
  return token;
}

export async function getCurrentUser(): Promise<User> {
  // 1) session user
  const session = await getServerSession(authOptions);
  const sessionUserId = (session?.user as { id?: string } | undefined)?.id;
  if (sessionUserId) {
    const user = await prisma.user.findUnique({ where: { id: sessionUserId } });
    if (user) return user;
  }

  // 2) guest cookie
  const store = await cookies();
  const token = store.get(GUEST_COOKIE)?.value;
  if (token) {
    const hash = hashGuestToken(token);
    const guest = await prisma.user.findUnique({ where: { guestTokenHash: hash } });
    if (guest) return guest;
  }

  // 3) create the guest profile on first touch
  const newToken = token ?? randomBytes(24).toString("hex");
  const hash = hashGuestToken(newToken);
  const guest = await prisma.user.create({
    data: {
      isGuest: true,
      guestTokenHash: hash,
      name: "Guest",
    },
  });
  await prisma.profile.create({
    data: { userId: guest.id, displayName: "Guest", isPublic: false },
  });
  if (!token) {
    // Page renders may refuse cookie writes ("Server Action or Route Handler
    // only") — middleware.ts mints the cookie on the next request; don't 500.
    try {
      store.set(GUEST_COOKIE, newToken, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 365 * 24 * 3600,
        path: "/",
      });
    } catch {
      /* cookie will be set by middleware on the following request */
    }
  }
  return guest;
}

/** Like getCurrentUser but returns null when there is no identity yet (read-only pages). */
export async function getOptionalUser(): Promise<User | null> {
  const session = await getServerSession(authOptions);
  const sessionUserId = (session?.user as { id?: string } | undefined)?.id;
  if (sessionUserId) {
    const user = await prisma.user.findUnique({ where: { id: sessionUserId } });
    if (user) return user;
  }
  const store = await cookies();
  const token = store.get(GUEST_COOKIE)?.value;
  if (!token) return null;
  const guest = await prisma.user.findUnique({ where: { guestTokenHash: hashGuestToken(token) } });
  return guest;
}

export function requireAdmin(user: User | null): void {
  if (!user || user.role !== "ADMIN") {
    const err = new Error("Admin access required") as Error & { status?: number };
    err.status = 403;
    throw err;
  }
}