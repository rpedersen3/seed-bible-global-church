// CARRY-OVER — a person used this reader before their account was deployed (clients/reserved-agent.ts), and has set the
// account up since. What the reader kept at their Home then is read under their new, revocable permission and written
// into their own Library by their own agent, a document at a time. A row remembers what is done; it goes when all is.
import type { Collection } from "../../../../lib/library-client";
import {
  readStep,
  saveJsonLdStep,
  SEED_FOLDER,
  type LibraryRead,
} from "../../../../lib/library-client";
import { WireRefusal } from "../wires";
import { carryRow, clearCarry, saveCarry } from "../wires";
import type { RecordReply } from "../clients/reserved-agent";
import { agentFor, alone, mergeBucket, type VaultEnv } from "./vault";

const COLLECTIONS: ReadonlySet<string> = new Set([
  "highlights",
  "annotations",
  "bookmarks",
  "saves",
  "progress",
  "history",
] satisfies Collection[]);
/** A Worker keeps going for about half a minute after its reply; the next visit goes on from there. */
const WORK_MS = 25_000;

export async function carryOver(env: VaultEnv, reader: string): Promise<void> {
  if (!(await carryRow(env, reader))) return;
  // One request at a time moves a person's records; another that comes by leaves it to the first.
  await alone(env, reader, "lock:carry", () => carry(env, reader), {
    wait: false,
    ms: 60_000,
  });
}

async function carry(env: VaultEnv, reader: string): Promise<void> {
  const row = await carryRow(env, reader);
  if (!row) return;
  const started = Date.now();
  const done = new Set(row.done);
  const agent = await agentFor(env, reader);
  const { records = [] } = await agent.kept<RecordReply>({ op: "list" });
  let left = false;
  for (const { name } of records) {
    if (done.has(name)) continue;
    if (Date.now() - started > WORK_MS) return;
    try {
      const { record } = await agent.kept<RecordReply>({ op: "read", name });
      if (record?.text) await carryOne(env, reader, name, record.text);
    } catch (e) {
      // Still at their Home, and tried again at the next visit. One document never holds up the others.
      console.warn(
        `[carry] one record waits: ${e instanceof WireRefusal ? e.status : "error"}`
      );
      left = true;
      continue;
    }
    done.add(name);
    await saveCarry(env, reader, { done: [...done] });
  }
  if (!left) await clearCarry(env, reader);
}

async function carryOne(
  env: VaultEnv,
  reader: string,
  name: string,
  text: string
) {
  const parts = name.split("/");
  const file = parts.pop()!;
  const collection = parts[0] ?? "";
  if (COLLECTIONS.has(collection)) {
    const chapter = parts[1]
      ? `${parts[1]}.${file.replace(/\.jsonld$/, "")}`
      : undefined;
    await mergeBucket(
      env,
      reader,
      collection as Collection,
      chapter,
      JSON.parse(text),
      `carry-${name}`
    );
    return;
  }
  // A whole document (a playlist, a plan, their reader profile): theirs in the Library stands if there is one.
  const agent = await agentFor(env, reader);
  const folder = [SEED_FOLDER, ...parts].join("/");
  const there = await agent
    .run<LibraryRead>([readStep(folder, file)], `find ${folder}/${file}`)
    .then((o) => o.result.read)
    .catch((e: unknown) => {
      if (e instanceof WireRefusal && /no document named/i.test(e.message))
        return false;
      throw e;
    });
  if (!there)
    await agent.run([saveJsonLdStep(folder, file, text)], `keep my ${file}`);
}
