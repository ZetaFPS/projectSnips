export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, code?: string) => new HttpError(400, msg, code);
export const unauthorized = (msg = "Not signed in") => new HttpError(401, msg, "UNAUTHENTICATED");
export const forbidden = (msg = "Not allowed") => new HttpError(403, msg, "FORBIDDEN");
// 404 (not 403) for records outside the caller's org, so IDs can't be probed.
export const notFound = (what = "Record") => new HttpError(404, `${what} not found`, "NOT_FOUND");
export const conflict = (msg: string, code?: string) => new HttpError(409, msg, code);
