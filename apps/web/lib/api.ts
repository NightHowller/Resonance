import { NextResponse } from "next/server";
import { ZodError, type ZodTypeAny } from "zod";
import type { Result, ApiError } from "@resonance/shared";
import { rateLimited, validationError, internal, notFound } from "@resonance/shared";
import { rateLimit } from "./rate-limit";
import { getOptionalUser } from "./session";

/**
 * Route handler wrapper: rate limit → identity → zod validation → handler.
 * Every API returns a typed Result envelope with consistent HTTP statuses.
 */

export type RouteContext<P = Record<string, string>> = {
  params: Promise<P> | P;
  user: import("@prisma/client").User | null;
  ip: string;
};

export function statusForResult<T>(result: Result<T, ApiError>): number {
  if (result.ok) return 200;
  switch (result.error.code) {
    case "BAD_REQUEST":
    case "VALIDATION":
      return 400;
    case "UNAUTHORIZED":
      return 401;
    case "FORBIDDEN":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "RATE_LIMITED":
      return 429;
    default:
      return 500;
  }
}

export function json(result: Result<unknown, ApiError>, init?: { status?: number }): NextResponse {
  return NextResponse.json(result, { status: init?.status ?? statusForResult(result) });
}

/**
 * Parsed-output type of a zod schema. Going through `S["_output"]` (rather
 * than matching `ZodType<TBody>`) keeps fields with `.default()` required —
 * ZodType's Output/Input positions otherwise collapse to the input shape.
 */
export type SchemaOutput<S> = S extends ZodTypeAny ? S["_output"] : unknown;

export type Handler<TBody = unknown, TParams = Record<string, string>> = (
  body: TBody,
  ctx: RouteContext<TParams>,
) => Promise<Result<unknown, ApiError>>;

export function apiRoute<TParams = Record<string, string>, TSchema extends ZodTypeAny | null = null>(
  schema: TSchema,
  handler: Handler<SchemaOutput<TSchema>, TParams>,
  opts: { rateLimitKey?: string; limit?: number } = {},
) {
  return async function (req: Request, routeCtx: { params: Promise<TParams> }): Promise<NextResponse> {
    try {
      const ip =
        req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        req.headers.get("x-real-ip") ||
        "local";
      const user = await getOptionalUser();
      const limitKey = opts.rateLimitKey ?? (user ? `u:${user.id}` : `ip:${ip}`);
      const rl = await rateLimit(limitKey, opts.limit);
      if (!rl.ok) {
        return json(rateLimited(rl.retryAfterSec), { status: 429 });
      }

      let body = {} as SchemaOutput<TSchema>;
      if (schema) {
        let raw: unknown;
        const contentType = req.headers.get("content-type") ?? "";
        if (contentType.includes("application/json")) {
          raw = await req.json().catch(() => null);
        } else if (req.method !== "GET" && req.method !== "HEAD") {
          const form = await req.formData().catch(() => null);
          raw = form ? Object.fromEntries(form.entries()) : null;
        }
        if (raw === null || raw === undefined) {
          // GET requests may carry query params instead
          if (req.method === "GET") {
            const url = new URL(req.url);
            raw = Object.fromEntries(url.searchParams.entries());
          } else {
            return json(validationError({ body: "missing or unparsable request body" }));
          }
        }
        const parsed = schema.safeParse(raw);
        if (!parsed.success) {
          return json(validationError(parsed.error.issues));
        }
        body = parsed.data as SchemaOutput<TSchema>;
      }

      const params = routeCtx ? ((await routeCtx.params) as TParams) : ({} as TParams);
      const result = await handler(body, { params, user, ip });
      return json(result);
    } catch (e) {
      if ((e as { status?: number }).status === 403) {
        return json({ ok: false, error: { code: "FORBIDDEN", message: (e as Error).message } });
      }
      if ((e as { status?: number }).status === 404) {
        return json(notFound());
      }
      console.error("[api] unhandled:", e);
      return json(internal((e as Error)?.message), { status: 500 });
    }
  };
}

/** GET-only convenience wrapper. */
export function getRoute<TParams = Record<string, string>>(
  handler: (ctx: RouteContext<TParams>) => Promise<Result<unknown>>,
) {
  return apiRoute<TParams, null>(null, (_body, ctx) => handler(ctx));
}
