/**
 * Typed Result objects used by every API route handler.
 * Never throw across the route boundary — return a Result.
 */

export type Ok<T> = { ok: true; data: T };
export type Err<E> = { ok: false; error: E };
export type Result<T, E = ApiError> = Ok<T> | Err<E>;

export type ApiError = {
  code:
    | "BAD_REQUEST"
    | "UNAUTHORIZED"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "CONFLICT"
    | "RATE_LIMITED"
    | "VALIDATION"
    | "INTERNAL";
  message: string;
  details?: unknown;
};

export const ok = <T>(data: T): Ok<T> => ({ ok: true, data });

export const err = <E>(error: E): Err<E> => ({ ok: false, error });

export const badRequest = (message: string, details?: unknown): Err<ApiError> =>
  err({ code: "BAD_REQUEST", message, details });

export const validationError = (details: unknown): Err<ApiError> =>
  err({ code: "VALIDATION", message: "Invalid request", details });

export const notFound = (what = "Resource"): Err<ApiError> =>
  err({ code: "NOT_FOUND", message: `${what} not found` });

export const unauthorized = (): Err<ApiError> =>
  err({ code: "UNAUTHORIZED", message: "Sign in to continue" });

export const rateLimited = (retryAfterSec: number): Err<ApiError> =>
  err({ code: "RATE_LIMITED", message: `Too many requests. Retry in ${retryAfterSec}s.` });

export const internal = (message = "Internal server error"): Err<ApiError> =>
  err({ code: "INTERNAL", message });

/** Convert a ZodError into a Result error. */
export const zodError = (e: { issues: Array<{ path: (string | number)[]; message: string }> }): Err<ApiError> =>
  err({
    code: "VALIDATION",
    message: "Invalid request",
    details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  });