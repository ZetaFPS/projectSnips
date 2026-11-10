// Talking to the Snips API: auth token, JSON calls, file downloads, live updates.
export const API = String(window.SNIPS_API_URL || "").replace(/\/$/, "");

// Session token (Bearer). Falls back to memory if browser storage is blocked.
export const tokenStore = (() => {
  let mem = null;
  return {
    get: () => { try { return localStorage.getItem("snips_token") ?? mem; } catch { return mem; } },
    set: (t) => { mem = t; try { t ? localStorage.setItem("snips_token", t) : localStorage.removeItem("snips_token"); } catch { /* ignore */ } },
  };
})();

const FIELD_NAMES = {
  name: "Name", contactName: "Contact name", contactPhone: "Contact phone", email: "Email", password: "Password",
  identifier: "Email or phone", amountCents: "Amount", description: "Description", date: "Date",
};

export async function send(path, opts = {}) {
  const token = tokenStore.get();
  const isForm = opts.body instanceof FormData;
  let res;
  try {
    res = await fetch(API + path, {
      method: opts.method ?? "GET",
      headers: {
        "x-requested-with": "snips",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(opts.body && !isForm ? { "content-type": "application/json" } : {}),
      },
      body: opts.body && !isForm ? JSON.stringify(opts.body) : opts.body,
    });
  } catch {
    throw new Error("Can't reach the Snips server. Check your internet connection and try again.");
  }
  if (!res.ok) {
    const data = res.headers.get("content-type")?.includes("json") ? await res.json().catch(() => null) : null;
    if (res.status === 401 && token && path !== "/api/auth/login") {
      tokenStore.set(null);
      location.hash = "#/login";
    }
    let msg = data?.error ?? data?.message ?? `Something went wrong (${res.status}).`;
    if (data?.issues?.length) {
      msg = data.issues
        .map((i) => {
          const field = i.path.split(".").pop();
          return `${FIELD_NAMES[field] ?? field}: ${i.message.replace(/^String /, "")}`;
        })
        .join("\n");
    }
    const err = new Error(msg);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  return res;
}

export async function api(path, opts) {
  const res = await send(path, opts);
  return res.headers.get("content-type")?.includes("json") ? res.json() : null;
}
export const post = (path, body) => api(path, { method: "POST", body: body ?? {} });
export const patch = (path, body) => api(path, { method: "PATCH", body });
export const put = (path, body) => api(path, { method: "PUT", body });
export const del = (path) => api(path, { method: "DELETE" });

/** Fetch a protected file (PDF, Excel…) and save it. */
export async function download(path) {
  const res = await send(path);
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? path.split("/").pop().split("?")[0];
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Live updates (Server-Sent Events) using a single-use ticket. */
export function connectLive(onMessage) {
  let stopped = false;
  let es = null;
  const open = async () => {
    if (stopped) return;
    try {
      const { ticket } = await post("/api/stream/ticket");
      es = new EventSource(`${API}/api/stream?ticket=${encodeURIComponent(ticket)}`);
      es.onmessage = (e) => { try { onMessage(JSON.parse(e.data)); } catch { /* ignore */ } };
      es.onerror = () => { es.close(); setTimeout(open, 3000); };
    } catch {
      setTimeout(open, 15_000);
    }
  };
  open();
  return () => { stopped = true; es?.close(); };
}
