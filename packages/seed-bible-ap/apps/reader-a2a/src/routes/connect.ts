// /api/connect — the reader hands this workspace their ask-as-me wire after sign-in (kept per person), or takes it
// back. Authenticated by the reader's Home id_token; the wire itself must be theirs and name this workspace's key.
import { Hono, type Context } from "hono";
import { estateById } from "../../../../estate/faithnet";
import { ReservedAgent } from "../clients/reserved-agent";
import { carryOver } from "../skills/carry";
import { bearerOf, envFor, personFromToken, type SessionEnv } from "../session";
import type { VaultEnv } from "../skills/vault";
import {
  carryRow,
  dropWire,
  keepReserved,
  keepWire,
  wireFor,
  WireRefusal,
  type DelegationWire,
  type WireEnv,
} from "../wires";

export type ConnectEnv = SessionEnv & VaultEnv;

export const connectRoutes = new Hono<{ Bindings: ConnectEnv }>();

connectRoutes.post("/api/connect", async (c) => {
  const reader = await personFromToken(c.env, bearerOf(c.req.raw));
  if (!reader) return c.json({ ok: false, error: "no reader session" }, 401);
  if (reader.via === "dev-stub")
    return c.json(
      { ok: false, error: "a dev reader has no Home, so no wire" },
      400
    );
  const body = (await c.req.json().catch(() => ({}))) as {
    delegation?: DelegationWire;
    reserved?: { ref: string; expires: number };
  };
  const env = envFor(c.env, reader);
  // The Home decides which of the two a person has, in the token it signed; the page only carries it.
  if (reader.reserved) {
    const r = body.reserved;
    if (
      !/^0x[0-9a-f]{64}$/.test(r?.ref ?? "") ||
      !Number.isSafeInteger(r?.expires)
    )
      return c.json({ ok: false, error: "reserved permission required" }, 400);
    const kept = { ref: r!.ref, expires: r!.expires };
    try {
      // Kept only once the Home has honoured it for this person.
      await new ReservedAgent(
        env,
        reader.agent,
        kept,
        estateById(reader.estate)!
      ).records({ op: "list" });
      await keepReserved(env, reader.agent, kept);
    } catch (e) {
      if (e instanceof WireRefusal)
        return c.json({ ok: false, error: e.message }, e.status as 400);
      throw e;
    }
    return c.json({
      ok: true,
      reader: reader.agent,
      wire: false,
      reserved: true,
    });
  }
  if (!body.delegation)
    return c.json({ ok: false, error: "delegation required" }, 400);
  try {
    await keepWire(env, reader.agent, body.delegation);
    await moveOn(c, env, reader.agent);
  } catch (e) {
    if (e instanceof WireRefusal)
      return c.json({ ok: false, error: e.message }, e.status as 400);
    throw e;
  }
  return c.json({ ok: true, reader: reader.agent, wire: true });
});

/** Goes on with the carry-over in the background of this request. */
async function moveOn(c: Context, env: VaultEnv, reader: string) {
  const carried = carryOver(env, reader).catch((e: unknown) =>
    console.warn(
      `[carry] waits for the next visit: ${e instanceof WireRefusal ? `${e.status} ${e.message}` : "error"}`
    )
  );
  try {
    c.executionCtx.waitUntil(carried);
  } catch {
    await carried; // no execution context (a test)
  }
}

/** Are marks from before their account was deployed still moving into their Library? Asking also goes on with it. */
connectRoutes.get("/api/connect/moving", async (c) => {
  const reader = await personFromToken(c.env, bearerOf(c.req.raw));
  if (!reader) return c.json({ ok: false, error: "no reader session" }, 401);
  const env = envFor(c.env, reader);
  const moving =
    !reader.reserved &&
    (await hasWire(env, reader.agent)) &&
    (await carryRow(env, reader.agent)) !== null;
  if (moving) await moveOn(c, env, reader.agent);
  return c.json({ ok: true, moving });
});

connectRoutes.delete("/api/connect", async (c) => {
  const reader = await personFromToken(c.env, bearerOf(c.req.raw));
  if (!reader) return c.json({ ok: false, error: "no reader session" }, 401);
  await dropWire(envFor(c.env, reader), reader.agent);
  return c.json({ ok: true, wire: false });
});

/** Whether this workspace holds a wire for the reader — for `/me` and the page's "Library connected" state. */
export async function hasWire(env: WireEnv, reader: string): Promise<boolean> {
  if (!env.DB) return false;
  return (await wireFor(env, reader)) !== null;
}
