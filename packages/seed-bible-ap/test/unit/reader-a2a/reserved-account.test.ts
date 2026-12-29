// A PERSON WHOSE ACCOUNT IS NOT DEPLOYED (agenticprimitives spec 471), at this workspace's own door: what they keep and
// read back, what stops at once, what needs an account, and that nothing is lost when they set one up.
import {
  parseSessionAuthorization,
  requestBodyHash,
} from "@agenticprimitives/a2a/standard";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("agents", () => import("../../helpers/fakeAgentsSdk"));

import { Hono } from "hono";
import { accountDigest } from "@agenticprimitives/verifiable-credentials/account";
import { recoverAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
const VECTOR =
  "0xdbf6f5fd9ca00f8ec8321a4fd0fe06db85260418cd880e78baac2e364fb36881";
import app from "../../../apps/reader-a2a/src/index";
import { invokersFor } from "../../../apps/reader-a2a/src/host";
import { OWN_TOOLS, TOOLS } from "../../../apps/reader-a2a/src/skills";
import { carryOver } from "../../../apps/reader-a2a/src/skills/carry";
import { SET_UP_FIRST } from "../../../apps/reader-a2a/src/clients/reserved-agent";
import {
  agentFor,
  mergeBucket,
  putMark,
  readBucket,
  readManifest,
  type VaultEnv,
} from "../../../apps/reader-a2a/src/skills/vault";
import {
  envFor,
  personFromToken,
  readerFromToken,
} from "../../../apps/reader-a2a/src/session";
import { carryRow, reservedFor } from "../../../apps/reader-a2a/src/wires";
import { estateById, READER_CLIENT_ID } from "../../../estate/faithnet";
import { fakeHomeJwks } from "../../helpers/fakeHomeJwks";
import { fakeLibrary } from "../../helpers/fakeLibrary";
import { fakePersonAgent } from "../../helpers/fakePersonAgent";
import { installFakeNetwork } from "../../helpers/fakeNetwork";
import {
  fakeWireDb,
  syntheticAskAsMeWire,
  TEST_ASK_KEY,
  TEST_READER_KEY,
} from "../../helpers/wires";

const ANNA = privateKeyToAccount(TEST_READER_KEY).address.toLowerCase();
const APP = privateKeyToAccount(TEST_ASK_KEY).address.toLowerCase();
const FAITHNET = estateById("faithnet")!;
const REF = `0x${"45".repeat(32)}`;
const home = fakeHomeJwks();
const soon = () => Math.floor(Date.now() / 1000) + 7 * 86400;
const reservedToken = () =>
  home.issueIdToken({ sub: ANNA, accountState: "reserved" });

/** The Home's private gate as this workspace meets it: checks who signed, keeps versions, and can be told to stop. */
function gate(at = FAITHNET) {
  const kept = new Map<string, { revision: number; text: string }>();
  const state = {
    refuse: "",
    deployed: false,
    unreadable: "",
    beforeSave: () => {},
  };
  const calls: string[] = [];
  const answer = (command: {
    op: string;
    name: string;
    revision: number;
    text: string;
  }) => {
    calls.push(command.op);
    if (command.op === "list")
      return {
        records: [...kept].map(([name, r]) => ({ name, revision: r.revision })),
      };
    if (command.op === "save") {
      state.beforeSave();
      if ((kept.get(command.name)?.revision ?? 0) !== command.revision)
        return null;
      kept.set(command.name, {
        revision: command.revision + 1,
        text: command.text,
      });
    }
    const r = kept.get(command.name);
    return { record: r ? { name: command.name, ...r } : null };
  };
  const no = (error: string, status = 409) =>
    Response.json({ ok: false, error }, { status });
  const routes = new Hono();
  routes.post("/app-access/records", async (c) => {
    const { signature, ...request } = (await c.req.json()) as Record<
      string,
      unknown
    >;
    const signer = await recoverAddress({
      hash: accountDigest({
        domain: "ap-reserved-app-request-v1",
        request,
      }) as Hex,
      signature: signature as Hex,
    });
    if (
      signer.toLowerCase() !== APP ||
      request["ref"] !== REF ||
      request["owner"] !== ANNA ||
      request["client_id"] !== READER_CLIENT_ID ||
      request["iss"] !== at.home ||
      request["chainId"] !== at.chainId
    )
      return no("not_allowed", 403);
    if (state.refuse) return no(state.refuse, 403);
    if (state.deployed) return no("deployed");
    const out = answer(request["command"] as Parameters<typeof answer>[0]);
    return out ? c.json({ ok: true, ...out }) : no("conflict");
  });
  routes.post("/app-access/carry", async (c) => {
    if (
      !/^A2A-Session /.test(c.req.header("authorization") ?? "") ||
      !state.deployed
    )
      return no("unavailable", 503);
    // As the real one does: the assertion is for this method, over this exact body.
    const raw = await c.req.text();
    const said = parseSessionAuthorization(c.req.header("authorization")!);
    const body = JSON.parse(raw) as {
      method?: string;
      command: { name?: string };
    };
    if (
      !said ||
      said.method !== body.method ||
      said.bodyHash !== requestBodyHash(raw)
    )
      return no("the app delegation did not verify", 401);
    const command = body.command;
    if (command.name && command.name === state.unreadable)
      return no("unavailable", 503);
    return c.json({
      ok: true,
      ...answer(command as never),
    });
  });
  return { kept, state, calls, routes };
}

let g: ReturnType<typeof gate>;
let library: ReturnType<typeof fakeLibrary>;
let env: VaultEnv & Record<string, unknown>;
beforeEach(() => {
  for (const m of ["log", "warn"] as const)
    vi.spyOn(console, m).mockImplementation(() => {});
  g = gate();
  library = fakeLibrary();
  const runtime = new Hono();
  runtime.route("/", g.routes);
  runtime.route("/", fakePersonAgent({ library }).app);
  installFakeNetwork({
    "www.faithnet.me": home.app,
    "a2a.faithnet.io": runtime,
  });
  env = {
    READER_ASK_PRIVATE_KEY: TEST_ASK_KEY,
    A2A_URL: "https://a2a.faithnet.io",
    DB: fakeWireDb(),
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const at = (path: string, token: string, body?: unknown) =>
  app.fetch(
    new Request(`https://reader.test${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env as never,
    { waitUntil: () => undefined, passThroughOnException: () => {} } as never
  );
const connect = async (over: Record<string, unknown> = {}) =>
  at("/api/connect", await reservedToken(), {
    reserved: { ref: REF, expires: soon() },
    ...over,
  });
let n = 0;
const mark = (verse: string, over: Record<string, unknown> = {}) => ({
  "@id": `urn:seed:h-${++n}`,
  "@type": "seed:Highlight",
  heldBy: ANNA,
  aboutPassage: verse,
  highlightColor: "seed:highlightcolor-yellow",
  createdAt: "2026-12-29T10:00:00.000Z",
  updatedAt: "2026-12-29T10:00:00.000Z",
  opId: `op-${n}`,
  ...over,
});
const graph = async (chapter: string) =>
  (await readBucket(await agentFor(env, ANNA), "highlights", chapter)).bucket[
    "@graph"
  ];

it.each(["ap1", "ap3"] as const)(
  "keeps the marks of a person of %s at their own Home, and asks Faithnet nothing",
  async (id) => {
    const estate = estateById(id)!;
    const theirs = fakeHomeJwks(estate.home);
    const own = gate(estate);
    const faithnet = vi.fn(() => new Response(null, { status: 500 }));
    const nothing = new Hono().all("*", faithnet);
    installFakeNetwork({
      [estate.homeHost]: theirs.app,
      [new URL(estate.a2a).hostname]: own.routes,
      "www.faithnet.me": nothing,
      "a2a.faithnet.io": nothing,
    });
    env["ESTATE_IDS"] = "faithnet,ap1,ap3";
    const token = await theirs.issueIdToken({
      sub: ANNA,
      accountState: "reserved",
      chainId: estate.chainId,
    });
    const res = await at("/api/connect", token, {
      reserved: { ref: REF, expires: soon() },
    });
    expect(await res.json()).toMatchObject({ ok: true, reserved: true });
    expect(own.calls).toEqual(["list"]);
    const agent = await agentFor(envFor(env as never, { estate: id }), ANNA);
    await agent.run(
      [
        {
          toolId: "library.file.save",
          args: {
            folder: "seed-bible/highlights",
            name: "PHP.3.jsonld",
            text: "{}",
          },
        },
      ] as never,
      ""
    );
    expect([...own.kept.keys()]).toEqual(["highlights/PHP.3.jsonld"]);
    expect(faithnet).not.toHaveBeenCalled();
  }
);

it("signs exactly what the Home's gate checks (value computed by ap-home's own code)", () => {
  expect(
    accountDigest({
      domain: "ap-reserved-app-request-v1",
      request: {
        iss: "https://www.faithnet.me",
        chainId: 34348,
        owner: `0x${"ab".repeat(20)}`,
        client_id: "seed-bible-reader",
        ref: REF,
        at: 1800000000,
        command: {
          op: "save",
          name: "highlights/JHN/3.jsonld",
          revision: 2,
          text: 'é "x"',
        },
      },
    })
  ).toBe(VECTOR);
});

describe("before the account is deployed", () => {
  it("keeps marks at their Home and gives them back on another device", async () => {
    const res = await connect();
    expect([res.status, await res.json()]).toEqual([
      200,
      { ok: true, reader: ANNA, wire: false, reserved: true },
    ]);
    expect(await (await at("/me", await reservedToken())).json()).toMatchObject(
      {
        wire: false,
        reserved: true,
      }
    );
    expect(await graph("JHN.3")).toEqual([]);
    const first = mark("JHN.3.16");
    expect(await putMark(env, ANNA, "highlights", first)).toMatchObject({
      changed: true,
      count: 1,
    });
    // sent twice by a device that did not hear the answer
    expect(await putMark(env, ANNA, "highlights", first)).toMatchObject({
      changed: false,
      count: 1,
    });
    await putMark(env, ANNA, "highlights", mark("PSA.23.1"));
    await putMark(
      env,
      ANNA,
      "bookmarks",
      mark("JHN.3.1", { "@type": "seed:Bookmark", bookmarkName: "Here" })
    );
    expect((await graph("JHN.3")).map((i) => i["@id"])).toEqual([first["@id"]]);
    const agent = await agentFor(env, ANNA);
    expect(
      Object.keys(
        (await readManifest(agent, "highlights")).manifest.buckets
      ).sort()
    ).toEqual(["JHN.3", "PSA.23"]);
    expect(
      Object.keys((await readManifest(agent, "bookmarks")).manifest.buckets)
    ).toEqual(["bookmarks"]);
    expect([...g.kept.keys()].sort()).toEqual([
      "bookmarks/bookmarks.jsonld",
      "highlights/JHN/3.jsonld",
      "highlights/PSA/23.jsonld",
    ]);
  });

  it("two devices at once lose nothing", async () => {
    await connect();
    await putMark(env, ANNA, "highlights", mark("JHN.3.16"));
    let once = true;
    const other = mark("JHN.3.17");
    g.state.beforeSave = () => {
      if (!once) return;
      once = false;
      const k = "highlights/JHN/3.jsonld";
      const r = g.kept.get(k)!;
      const doc = JSON.parse(r.text);
      doc["@graph"].push(other);
      g.kept.set(k, { revision: r.revision + 1, text: JSON.stringify(doc) });
    };
    await putMark(env, ANNA, "highlights", mark("JHN.3.18"));
    expect((await graph("JHN.3")).map((i) => i.aboutPassage)).toEqual([
      "JHN.3.16",
      "JHN.3.17",
      "JHN.3.18",
    ]);
  });

  it("stopping it at the Home stops the next read, with nothing served from memory", async () => {
    await connect();
    await putMark(env, ANNA, "highlights", mark("JHN.3.16"));
    await graph("JHN.3");
    g.state.refuse = "not_allowed";
    await expect(graph("JHN.3")).rejects.toThrow(
      /permission to ask your agent/
    );
  });

  it("keeps no permission the Home does not honour, that is not theirs, or that has run out", async () => {
    g.state.refuse = "not_allowed";
    expect((await connect()).status).toBe(409);
    expect(await reservedFor(env, ANNA)).toBeNull();
    g.state.refuse = "";
    expect(
      (
        await connect({
          reserved: { ref: `0x${"46".repeat(32)}`, expires: soon() },
        })
      ).status
    ).toBe(409);
    expect((await connect({ reserved: { ref: "x", expires: 1 } })).status).toBe(
      400
    );
    // a delegation cannot be handed over with a token for an account that is not deployed, nor the reverse
    const wire = await syntheticAskAsMeWire({ reader: ANNA, askKey: APP });
    expect(
      (await connect({ reserved: undefined, delegation: wire })).status
    ).toBe(400);
    const full = await home.issueIdToken({ sub: ANNA });
    expect(
      (
        await at("/api/connect", full, {
          reserved: { ref: REF, expires: soon() },
        })
      ).status
    ).toBe(400);
    await connect({
      reserved: { ref: REF, expires: Math.floor(Date.now() / 1000) - 1 },
    });
    expect(await reservedFor(env, ANNA)).toBeNull();
  });

  it("what needs an account says so, and nobody takes them for a town member", async () => {
    await connect();
    const t = await reservedToken();
    expect(await readerFromToken({}, t)).toBeNull();
    // any other state the Home may name later is not a full account either
    expect(
      await readerFromToken(
        {},
        await home.issueIdToken({ sub: ANNA, accountState: "new" })
      )
    ).toBeNull();
    const person = (await personFromToken({}, t))!;
    const tools = invokersFor(
      { env, hello: async () => ({ greeting: "", workspace: "" }) } as never,
      { agent: ANNA, credential: { kind: "bearer" } } as never,
      person
    );
    for (const id of TOOLS.map((x) => x.id).filter((x) => !OWN_TOOLS.has(x)))
      await expect(tools[id]!({} as never, {}, {} as never)).rejects.toThrow(
        SET_UP_FIRST
      );
    const res = await at("/api/findable", t);
    expect([res.status, await res.json()]).toMatchObject([
      403,
      { code: "account_setup" },
    ]);
    const agent = await agentFor(env, ANNA);
    for (const step of [
      { toolId: "person.friend.list", args: {} },
      { toolId: "library.file.read", args: { folder: "letters", name: "a" } },
      {
        toolId: "library.file.read",
        args: { folder: "seed-bible-2", name: "a" },
      },
      {
        toolId: "library.file.save",
        args: {
          folder: "seed-bible/plans",
          name: "a.jsonld",
          text: "{}",
          accessPolicy: "public",
        },
      },
    ])
      await expect(agent.run([step], "try")).rejects.toThrow(SET_UP_FIRST);
  });
});

describe("after they set up the account", () => {
  it("moves everything into their Library, keeps newer marks, and does it once", async () => {
    await connect();
    const kept = mark("JHN.3.16");
    await putMark(env, ANNA, "highlights", kept);
    await putMark(env, ANNA, "highlights", mark("PSA.23.1"));
    await putMark(
      env,
      ANNA,
      "bookmarks",
      mark("JHN.3.1", { "@type": "seed:Bookmark", bookmarkName: "Here" })
    );
    g.kept.set("plans/p1.jsonld", { revision: 1, text: '{"title":"Mine"}' });
    g.state.deployed = true;
    await expect(graph("JHN.3")).rejects.toThrow(/account is set up now/);

    const wire = await syntheticAskAsMeWire({ reader: ANNA, askKey: APP });
    // It stops part way: the first record is refused, the rest go on.
    const text = g.kept.get("highlights/PSA/23.jsonld")!;
    g.kept.set("highlights/PSA/23.jsonld", { revision: 1, text: "not json" });
    const full = await home.issueIdToken({ sub: ANNA });
    expect((await at("/api/connect", full, { delegation: wire })).status).toBe(
      200
    );
    await vi.waitFor(async () =>
      expect((await carryRow(env, ANNA))!.done).toContain("plans/p1.jsonld")
    );
    expect((await carryRow(env, ANNA))!.done).not.toContain(
      "highlights/PSA/23.jsonld"
    );
    // A mark made in the new Library meanwhile stays.
    await mergeBucket(
      env,
      ANNA,
      "highlights",
      "JHN.3",
      { "@graph": [mark("JHN.3.20")], collection: "highlights" },
      "m1"
    );
    g.kept.set("highlights/PSA/23.jsonld", text);
    // The page asks whether it is still going on; asking goes on with it.
    const moving = async (token: string) => {
      const waits: Promise<unknown>[] = [];
      const res = await app.fetch(
        new Request("https://reader.test/api/connect/moving", {
          headers: { authorization: `Bearer ${token}` },
        }),
        env as never,
        {
          waitUntil: (p: Promise<unknown>) => void waits.push(p),
          passThroughOnException: () => {},
        } as never
      );
      await Promise.all(waits);
      return res.json();
    };
    expect(await moving(full)).toEqual({ ok: true, moving: true });
    expect(await moving(full)).toEqual({ ok: true, moving: false });
    expect(await carryRow(env, ANNA)).toBeNull();
    expect((await graph("JHN.3")).map((i) => i.aboutPassage).sort()).toEqual([
      "JHN.3.16",
      "JHN.3.20",
    ]);
    expect(await graph("PSA.23")).toHaveLength(1);
    const agent = await agentFor(env, ANNA);
    expect(
      (await readBucket(agent, "bookmarks")).bucket["@graph"]
    ).toHaveLength(1);
    const plan = await agent.run<{ text: string }>(
      [
        {
          toolId: "library.file.read",
          args: { folder: "seed-bible/plans", name: "p1.jsonld" },
        },
      ],
      "read"
    );
    expect(plan.result.text).toBe('{"title":"Mine"}');
    const before = g.calls.length;
    await carryOver(env, ANNA);
    expect(g.calls.length).toBe(before);
  });

  it("a mark made while the old ones are moving, and the moving itself, both stay; an unreadable one holds up nothing", async () => {
    await connect();
    const bookmark = () =>
      mark("JHN.3.1", { "@type": "seed:Bookmark", bookmarkName: "Here" });
    await putMark(env, ANNA, "bookmarks", bookmark());
    for (const c of ["GEN.1.1", "JHN.3.16", "PSA.23.1", "ROM.8.1"])
      await putMark(env, ANNA, "highlights", mark(c));
    g.state.deployed = true;
    g.state.unreadable = "highlights/GEN/1.jsonld";
    const { keepWire } = await import("../../../apps/reader-a2a/src/wires");
    const wire = await syntheticAskAsMeWire({ reader: ANNA, askKey: APP });
    await keepWire(env, ANNA, wire);
    await Promise.all([
      carryOver(env, ANNA),
      carryOver(env, ANNA),
      putMark(env, ANNA, "bookmarks", bookmark()),
      putMark(env, ANNA, "highlights", mark("JHN.3.17")),
      putMark(env, ANNA, "highlights", mark("ACT.2.1")),
    ]);
    const agent = await agentFor(env, ANNA);
    expect(
      (await readBucket(agent, "bookmarks")).bucket["@graph"]
    ).toHaveLength(2);
    expect(await graph("JHN.3")).toHaveLength(2);
    expect(
      Object.keys(
        (await readManifest(agent, "highlights")).manifest.buckets
      ).sort()
    ).toEqual(["ACT.2", "JHN.3", "PSA.23", "ROM.8"]);
    expect(await carryRow(env, ANNA)).not.toBeNull();
    g.state.unreadable = "";
    await carryOver(env, ANNA);
    expect(await graph("GEN.1")).toHaveLength(1);
    expect(await carryRow(env, ANNA)).toBeNull();
  });

  it("someone who never used it before that has nothing to move and asks nothing", async () => {
    const wire = await syntheticAskAsMeWire({ reader: ANNA, askKey: APP });
    await at("/api/connect", await home.issueIdToken({ sub: ANNA }), {
      delegation: wire,
    });
    expect(g.calls).toEqual([]);
  });
});

it("keeps the name and photo they choose, changes only what was named, and stops with the permission", async () => {
  await connect();
  const token = await reservedToken();
  const photo = "data:image/jpeg;base64,AAAA";
  const none = { firstName: "", lastName: "", about: "", photo: null };
  const get = async () => (await at("/api/home-profile", token)).json();
  const save = (body: unknown) => at("/api/home-profile/propose", token, body);
  expect(await get()).toMatchObject({ ok: true, ...none });
  expect(
    (await save({ firstName: " Anna ", lastName: "Berg", photo })).status
  ).toBe(200);
  expect(await (await save({ about: "I read." })).json()).toMatchObject({
    saved: true,
    firstName: "Anna",
    photo,
  });
  expect(await get()).toMatchObject({
    firstName: "Anna",
    lastName: "Berg",
    about: "I read.",
    photo,
  });
  expect([...g.kept.keys()]).toEqual(["home-profile.jsonld"]);
  expect((await save({ photo: "https://x.example/a.png" })).status).toBe(400);
  expect(
    (await save({ photo: `data:image/png;base64,${"A".repeat(30_000)}` }))
      .status
  ).toBe(413);
  g.state.beforeSave = () =>
    void g.kept.set("home-profile.jsonld", { revision: 9, text: "{}" });
  expect((await save({ firstName: "Other" })).status).toBe(409);
  g.state.refuse = "not_allowed";
  expect(await get()).toMatchObject({ ok: false, code: "no_grant" });
});
