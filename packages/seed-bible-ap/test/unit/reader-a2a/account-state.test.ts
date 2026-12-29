// The shield beside the profile picture: what this workspace says of the signed-in person's own account, and that a name
// is only ever said when the registry holds one.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("agents", () => import("../../helpers/fakeAgentsSdk"));

import { encodeAbiParameters } from "viem";
import app from "../../../apps/reader-a2a/src/index";
import { fakeHomeJwks } from "../../helpers/fakeHomeJwks";
import { installFakeNetwork } from "../../helpers/fakeNetwork";

const ANNA = `0x${"ab".repeat(20)}`;
const home = fakeHomeJwks();
let registry: string | null;
let asked: string[];
beforeEach(() => {
  asked = [];
  registry = "";
  installFakeNetwork({
    "www.faithnet.me": home.app,
    "a2a.faithnet.io": async (r) => {
      const q = (await r.json()) as { id: number; params: [{ data: string }] };
      asked.push(q.params[0].data);
      return registry === null
        ? Response.json({
            jsonrpc: "2.0",
            id: q.id,
            error: { code: 1, message: "down" },
          })
        : Response.json({
            jsonrpc: "2.0",
            id: q.id,
            result: encodeAbiParameters([{ type: "string" }], [registry]),
          });
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const ask = async (claims: Record<string, unknown> | null) => {
  const token = claims && (await home.issueIdToken({ sub: ANNA, ...claims }));
  const res = await app.fetch(
    new Request("https://reader.test/api/account-state", {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
    {} as never,
    { waitUntil: () => undefined, passThroughOnException: () => {} } as never
  );
  return [res.status, await res.json()];
};

it("named, deployed, reserved, and nobody", async () => {
  registry = "anna.me";
  expect(await ask({})).toEqual([
    200,
    { ok: true, state: "named", name: "anna.me" },
  ]);
  expect(asked[0]).toContain(ANNA.slice(2));
  registry = "";
  // a profile name that looks like one is not a public name
  expect(await ask({ agentName: "other.me", name: "Anna Lee" })).toEqual([
    200,
    { ok: true, state: "deployed", name: null },
  ]);
  asked = [];
  registry = "anna.me";
  expect(await ask({ accountState: "reserved" })).toEqual([
    200,
    { ok: true, state: "counterfactual", name: null },
  ]);
  expect(asked).toEqual([]);
  expect((await ask(null))[0]).toBe(401);
});
it("says nothing about a name when the chain does not answer", async () => {
  registry = null;
  expect(await ask({})).toEqual([200, { ok: true, state: "deployed" }]);
}, 15_000);
