import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import GitHubProvider from "next-auth/providers/github";
import { compare } from "bcryptjs";
import { prisma } from "./db";

/**
 * next-auth v4 (App Router compatible).
 *
 * Accounts are OPTIONAL — the app is fully usable as a local guest profile
 * (see lib/session.ts). Credentials login always works offline; Google/GitHub
 * OAuth appear only when their env vars are configured.
 */

export const authOptions: NextAuthOptions = {
  adapter: undefined, // JWT sessions; accounts linked manually below
  session: { strategy: "jwt", maxAge: 30 * 24 * 3600 },
  secret: process.env.AUTH_SECRET ?? "resonance-dev-secret",
  pages: { signIn: "/auth/signin" },
  providers: [
    CredentialsProvider({
      name: "Email and password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials.password) return null;
        const user = await prisma.user.findUnique({
          where: { email: credentials.email.toLowerCase() },
        });
        if (!user?.passwordHash) return null;
        const valid = await compare(credentials.password, user.passwordHash);
        if (!valid) return null;
        return { id: user.id, email: user.email, name: user.name, image: user.image };
      },
    }),
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? [GoogleProvider({ clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET })]
      : []),
    ...(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
      ? [GitHubProvider({ clientId: process.env.GITHUB_CLIENT_ID, clientSecret: process.env.GITHUB_CLIENT_SECRET })]
      : []),
  ],
  callbacks: {
    async jwt({ token, user, account }) {
      if (user) {
        token.id = user.id;
        // link OAuth account to our User row (create if missing)
        if (account && user.email) {
          const existing = await prisma.user.findUnique({ where: { email: user.email } });
          if (existing) {
            token.id = existing.id;
            await prisma.account.upsert({
              where: {
                provider_providerAccountId: {
                  provider: account.provider,
                  providerAccountId: account.providerAccountId,
                },
              },
              update: { access_token: account.access_token ?? undefined, refresh_token: account.refresh_token ?? undefined },
              create: {
                userId: existing.id,
                type: account.type,
                provider: account.provider,
                providerAccountId: account.providerAccountId,
                access_token: account.access_token ?? null,
                refresh_token: account.refresh_token ?? null,
                expires_at: account.expires_at ?? null,
              },
            });
          }
        }
        const dbUser = await prisma.user.findUnique({ where: { id: token.id as string }, select: { role: true } });
        token.role = dbUser?.role ?? "USER";
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as { id?: string }).id = token.id as string;
        (session.user as { role?: string }).role = (token.role as string) ?? "USER";
      }
      return session;
    },
  },
  events: {
    async signIn({ user }) {
      // make sure a User row exists for OAuth sign-ins
      if (user.email) {
        const existing = await prisma.user.findUnique({ where: { email: user.email } });
        if (!existing) {
          await prisma.user.create({
            data: { email: user.email, name: user.name ?? null, image: user.image ?? null },
          });
        }
      }
    },
  },
};