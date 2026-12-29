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
import { agentFor, mergeBucket, type VaultEnv } from "./vault";

const COLLECTIONS: ReadonlySet<string> = new Set([
  "highlights",
  "annotations",
  "bookmarks",
  "saves",
  "progress",
  "history",
] satisfies Collection[]);
/** Another request may be carrying the same person's records. It is left alone for this long. */
const CLAIM_MS = 60_000;
/** A Worker keeps going for about half a minute after its reply; the next visit goes on from there. */
const WORK_MS = 25_000;

export async function carryOver(env: VaultEnv, reader: string): Promise<void> {
  const row = await carryRow(env, reader);
  const started = Date.now();
  if (!row || started - row.at < CLAIM_MS) return;
  const done = new Set(row.done);
  const keep = (at: number) => saveCarry(env, reader, { at, done: [...done] });
  await keep(started);
  const agent = await agentFor(env, reader);
  let left = false;
  try {
    const { records = [] } = await agent.kept<RecordReply>({ op: "list" });
    for (const { name } of records) {
      if (done.has(name)) continue;
      if (Date.now() - started > WORK_MS) {
        left = true;
        break;
      }
      const { record } = await agent.kept<RecordReply>({ op: "read", name });
      if (record?.text) {
        try {
          await carryOne(env, reader, name, record.text);
        } catch (e) {
          // Still at their Home, and tried again at the next visit. One document never holds up the others.
          console.warn(
            `[carry] one record waits: ${e instanceof WireRefusal ? e.status : "error"}`
          );
          left = true;
          continue;
        }
      }
      done.add(name);
      await keep(started);
    }
  } catch (e) {
    await keep(0);
    throw e;
  }
  if (left) await keep(0);
  else await clearCarry(env, reader);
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
