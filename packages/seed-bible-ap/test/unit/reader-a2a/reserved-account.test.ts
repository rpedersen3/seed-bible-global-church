// A PERSON WHOSE ACCOUNT IS NOT DEPLOYED (agenticprimitives specs 471 and 472), at this workspace's own door: what they
// keep and read back, what stops at once, what needs an account, and that setting one up moves nothing: their marks are
// ordinary documents in their own Library from the first one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("agents", () => import("../../helpers/fakeAgentsSdk"));

import { Hono } from "hono";
import { accountDigest } from "@agenticprimitives/verifiable-credentials/account";
import { privateKeyToAccount } from "viem/accounts";
const VECTOR =
  "0x9ae1ce9e0bd794a739bfb085393a4ad56af8df2be45faa6f9a0142834e86af8f";
import app from "../../../apps/reader-a2a/src/index";
import { invokersFor } from "../../../apps/reader-a2a/src/host";
import { OWN_TOOLS, TOOLS } from "../../../apps/reader-a2a/src/skills";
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
import { reservedFor } from "../../../apps/reader-a2a/src/wires";
import { estateById, READER_CLIENT_ID } from "../../../estate/faithnet";
import { fakeHomeJwks } from "../../helpers/fakeHomeJwks";
import { fakeLibrary } from "../../helpers/fakeLibrary";
import { fakePersonAgent, type AppAsk } from "../../helpers/fakePersonAgent";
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

/** What the person's vault says of this reader's permission. They can stop it; it is for one Home on one chain. */
const vault = (at = FAITHNET) => {
  const state = { refuse: "" };
  const undeployed = (ask: AppAsk, signer: string) =>
    signer !== APP ||
    ask.ref !== REF ||
    ask.owner !== ANNA ||
    ask.client_id !== READER_CLIENT_ID ||
    ask.iss !== at.home ||
    ask.chainId !== at.chainId
      ? "not_allowed"
      : state.refuse || null;
  return { state, undeployed };
};

let g: ReturnType<typeof vault>;
let library: ReturnType<typeof fakeLibrary>;
let agentDoor: ReturnType<typeof fakePersonAgent>;
let env: VaultEnv & Record<string, unknown>;
beforeEach(() => {
  for (const m of ["log", "warn"] as const)
    vi.spyOn(console, m).mockImplementation(() => {});
  g = vault();
  library = fakeLibrary();
  // One agent and one Library for the person, whatever the state of their account.
  agentDoor = fakePersonAgent({ library, undeployed: g.undeployed });
  installFakeNetwork({
    "www.faithnet.me": home.app,
    "a2a.faithnet.io": agentDoor.app,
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
/** The documents in the person's Library: where each is, and its id and version. */
const shelf = () =>
  library
    .entries(ANNA)
    .filter((e) => !e.isFolder)
    .map((e) => `${e.folder}/${e.name} ${e.id} v${e.version}`)
    .sort();
const paths = () => shelf().map((x) => x.split(" ")[0]!);

it.each(["ap1", "ap3"] as const)(
  "keeps the marks of a person of %s with their own agent, and asks Faithnet nothing",
  async (id) => {
    const estate = estateById(id)!;
    const theirs = fakeHomeJwks(estate.home);
    const own = fakePersonAgent({
      library,
      undeployed: vault(estate).undeployed,
    });
    const faithnet = vi.fn(() => new Response(null, { status: 500 }));
    const nothing = new Hono().all("*", faithnet);
    installFakeNetwork({
      [estate.homeHost]: theirs.app,
      [new URL(estate.a2a).hostname]: own.app,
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
    expect(own.appAsks.map((a) => a.step.toolId)).toEqual([
      "library.files.list",
    ]);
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
    expect(paths()).toEqual(["seed-bible/highlights/PHP.3.jsonld"]);
    expect(faithnet).not.toHaveBeenCalled();
  }
);

it("signs exactly what the person's agent and vault check (value computed by ap-home's own code)", () => {
  expect(
    accountDigest({
      domain: "ap-reserved-app-ask-v1",
      ask: {
        iss: "https://www.faithnet.me",
        chainId: 34348,
        owner: `0x${"ab".repeat(20)}`,
        client_id: "seed-bible-reader",
        ref: REF,
        at: 1800000000,
        bodyHash: `0x${"cd".repeat(32)}`,
      },
    })
  ).toBe(VECTOR);
});

describe("before the account is deployed", () => {
  it("keeps marks in their own Library and gives them back on another device", async () => {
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
    // Ordinary Library documents, where a deployed person's are. Every one was asked for at their own agent.
    expect(paths().filter((p) => !p.endsWith("manifest.jsonld"))).toEqual([
      "seed-bible/bookmarks/bookmarks.jsonld",
      "seed-bible/highlights/JHN/3.jsonld",
      "seed-bible/highlights/PSA/23.jsonld",
    ]);
    expect(agentDoor.asks).toEqual([]);
    expect(agentDoor.appAsks.length).toBeGreaterThan(5);
  });

  it("two devices at once lose nothing", async () => {
    await connect();
    await Promise.all(
      ["JHN.3.16", "JHN.3.17", "JHN.3.18"].map((v) =>
        putMark(env, ANNA, "highlights", mark(v))
      )
    );
    expect((await graph("JHN.3")).map((i) => i.aboutPassage).sort()).toEqual([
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
    await expect(
      putMark(env, ANNA, "highlights", mark("JHN.3.17"))
    ).rejects.toThrow(/permission to ask your agent/);
  });

  it("says what their agent said: busy, full, or another device first", async () => {
    await connect();
    for (const [said, words] of [
      ["busy", /too many changes/],
      ["full", /as many of this reader's records/],
      ["conflict", /another device/],
      ["unavailable", /could not be reached/],
    ] as const) {
      g.state.refuse = said;
      await expect(graph("JHN.3")).rejects.toThrow(words);
    }
  });

  it("keeps no permission their agent does not honour, that is not theirs, or that has run out", async () => {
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
    const before = agentDoor.appAsks.length;
    for (const step of [
      { toolId: "person.friend.list", args: {} },
      { toolId: "library.file.publish", args: { folder: "seed-bible" } },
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
    expect(agentDoor.appAsks.length).toBe(before);
  });
});

describe("after they set up the account", () => {
  it("everything is where it was: the same documents, nothing copied, and the next mark goes into the same one", async () => {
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
    const before = shelf();
    const asked = agentDoor.appAsks.length;

    // The account is deployed. Their vault no longer honours the earlier permission; they sign in and give the ordinary one.
    g.state.refuse = "deployed";
    await expect(graph("JHN.3")).rejects.toThrow(/account is set up now/);
    const wire = await syntheticAskAsMeWire({ reader: ANNA, askKey: APP });
    const full = await home.issueIdToken({ sub: ANNA });
    expect((await at("/api/connect", full, { delegation: wire })).status).toBe(
      200
    );
    expect(await (await at("/me", full)).json()).toMatchObject({ wire: true });

    // Read through the ordinary permission: the very same documents, at the same versions. Nothing was written.
    expect((await graph("JHN.3")).map((i) => i["@id"])).toEqual([kept["@id"]]);
    expect((await graph("PSA.23")).length).toBe(1);
    expect(shelf()).toEqual(before);
    expect(agentDoor.appAsks.length).toBe(asked);
    expect(
      agentDoor.asks.every((a) =>
        a.steps.every((s) => /\.(read|list)$/.test(s.toolId))
      )
    ).toBe(true);

    // And they go on: the next highlight is the next version of the same document.
    await putMark(env, ANNA, "highlights", mark("JHN.3.17"));
    expect((await graph("JHN.3")).map((i) => i.aboutPassage)).toEqual([
      "JHN.3.16",
      "JHN.3.17",
    ]);
    const doc = (rows: string[]) =>
      rows.find((r) => r.startsWith("seed-bible/highlights/JHN/3.jsonld"))!;
    expect(doc(shelf()).split(" ")[1]).toBe(doc(before).split(" ")[1]);
    expect(doc(shelf())).not.toBe(doc(before));
    expect(paths()).toEqual(before.map((x) => x.split(" ")[0]));
  });

  it("someone who never used it before that asks nothing extra", async () => {
    const wire = await syntheticAskAsMeWire({ reader: ANNA, askKey: APP });
    const full = await home.issueIdToken({ sub: ANNA });
    expect((await at("/api/connect", full, { delegation: wire })).status).toBe(
      200
    );
    expect(agentDoor.appAsks).toEqual([]);
    expect(agentDoor.asks).toEqual([]);
  });
});

it("keeps the name and photo they choose, changes only what was named, and stops with the permission", async () => {
  await connect();
  const token = await reservedToken();
  // Longer than one read of a Library document.
  const photo = `data:image/jpeg;base64,${"A".repeat(20_000)}`;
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
  // An ordinary document in this reader's folder of their Library.
  expect(paths()).toEqual(["seed-bible/home-profile.jsonld"]);
  expect((await save({ photo: "https://x.example/a.png" })).status).toBe(400);
  expect(
    (await save({ photo: `data:image/png;base64,${"A".repeat(30_000)}` }))
      .status
  ).toBe(413);
  g.state.refuse = "not_allowed";
  expect(await get()).toMatchObject({ ok: false, code: "no_grant" });
  expect((await save({ firstName: "Other" })).status).toBe(409);
});
