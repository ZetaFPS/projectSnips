import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { DEV_USERS } from "../prisma/dev-users.js";

export { DEV_USERS };

let app: FastifyInstance | null = null;
export async function getApp() {
  app ??= await buildApp({ logger: false, rateLimit: false });
  return app;
}

export type Client = ReturnType<typeof client>;

/** API client authenticated as a user (Bearer token, like the iOS app). */
export function client(app: FastifyInstance, token?: string) {
  const req = async (method: string, url: string, body?: unknown) => {
    const res = await app.inject({
      method: method as "GET",
      url,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(body !== undefined ? { payload: body as object } : {}),
    });
    let json: any = null;
    try { json = res.json(); } catch { /* binary */ }
    return { status: res.statusCode, body: json, raw: res };
  };
  return {
    get: (url: string) => req("GET", url),
    post: (url: string, body?: unknown) => req("POST", url, body ?? {}),
    patch: (url: string, body: unknown) => req("PATCH", url, body),
    put: (url: string, body: unknown) => req("PUT", url, body),
    del: (url: string) => req("DELETE", url),
  };
}

export async function login(app: FastifyInstance, identifier: string, password: string) {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { identifier, password } });
  if (res.statusCode !== 200) throw new Error(`login failed for ${identifier}: ${res.body}`);
  return client(app, res.json().token);
}
