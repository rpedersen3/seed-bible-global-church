// A PERSON WHOSE ACCOUNT IS NOT DEPLOYED (agenticprimitives spec 471). They have no agent to ask and no account that
// could sign a delegation, so their Home keeps this reader's records in the reader's one folder there, under a
// separate 7-day permission they can stop at any time. This class answers the same `library.*` steps `PersonAgent`
// does, for that one folder, by asking their Home's private gate; every other step says what is missing.
//
// Nothing here is cached: stopping the permission takes effect at the next request.
import { accountDigest } from "@agenticprimitives/verifiable-credentials/account";
import { sign as signRaw } from "viem/accounts";
import type { Hex } from "viem";
import {
  MANIFEST_NAME,
  SEED_FOLDER,
  type LibraryList,
  type LibraryRead,
  type LibrarySaved,
} from "../../../../lib/library-client";
import { READER_CLIENT_ID } from "../../../../estate/faithnet";
import { WireRefusal } from "../wires";
import {
  PersonAgent,
  type PersonAgentEnv,
  type PersonAgentOutcome,
  type PlanStep,
} from "./person-agent";

export interface ReservedAccess {
  ref: string;
  /** Seconds since the epoch. */
  expires: number;
}
export type RecordCommand =
  | { op: "read"; name: string }
  | { op: "list" }
  | { op: "save"; name: string; revision: number; text: string };
export interface RecordReply {
  ok?: boolean;
  error?: string;
  record?: { name: string; revision: number; text?: string } | null;
  records?: Array<{ name: string; revision: number }>;
}
/** The Home the gate answers for. A permission is for one Home on one chain. */
export interface ReservedHome {
  home: string;
  chainId: number;
}

export const SET_UP_FIRST =
  "Set up your account at your Home to use this. Your reading, highlights and notes work without it.";
export class RecordMoved extends WireRefusal {
  constructor() {
    super(409, "this changed on another device just now — try again");
  }
}
const WORDS: Record<string, [number, string]> = {
  // "permission to ask your agent" is what the page looks for to offer signing in again (state sessionTrouble).
  not_allowed: [
    409,
    "your Home no longer gives this reader permission to ask your agent for your marks — sign in again to allow it",
  ],
  deployed: [
    409,
    "your account is set up now: this reader needs its permission to ask your agent — sign in again",
  ],
  full: [409, "your Home holds as many of this reader's records as it can"],
  busy: [429, "too many changes at once — they are sent again shortly"],
  invalid_request: [413, "this is too long for your Home to keep"],
};

/** The name of a document inside this reader's folder at the Home, or null when it is not in that folder. */
export function recordName(folder: unknown, name: unknown): string | null {
  const f = String(folder ?? "");
  if (f !== SEED_FOLDER && !f.startsWith(`${SEED_FOLDER}/`)) return null;
  return [...f.split("/").slice(1), String(name ?? "")].join("/");
}
const missing = (name: string) =>
  new WireRefusal(409, `no document named "${name}"`);

export class ReservedAgent extends PersonAgent {
  private readonly revisions = new Map<string, number>();

  constructor(
    env: PersonAgentEnv,
    reader: string,
    private readonly access: ReservedAccess,
    private readonly at: ReservedHome,
    fetchImpl?: typeof fetch
  ) {
    super(env, reader, null, fetchImpl);
    this.shelf = `reserved:${this.shelf}`;
  }

  async records(command: RecordCommand): Promise<RecordReply> {
    const request = {
      iss: this.at.home,
      chainId: this.at.chainId,
      owner: this.reader.toLowerCase(),
      client_id: READER_CLIENT_ID,
      ref: this.access.ref,
      at: Math.floor(Date.now() / 1000),
      command,
    };
    const signature = await signRaw({
      hash: accountDigest({
        domain: "ap-reserved-app-request-v1",
        request,
      }) as Hex,
      privateKey: this.key,
      to: "hex",
    });
    const res = await this.fetch(`${this.origin}/app-access/records`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...request, signature }),
    }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as RecordReply | null;
    if (res?.ok && out?.ok) return out;
    if (out?.error === "conflict") throw new RecordMoved();
    const [status, words] = WORDS[String(out?.error)] ?? [
      503,
      "your Home could not be reached just now",
    ];
    throw new WireRefusal(status, words);
  }

  override async run<T>(
    steps: PlanStep[],
    _message?: string,
    opts: { addressee?: string } = {}
  ): Promise<PersonAgentOutcome<T>> {
    const step = steps[0];
    if (
      steps.length !== 1 ||
      !step ||
      (opts.addressee && opts.addressee.toLowerCase() !== this.reader)
    )
      throw new WireRefusal(409, SET_UP_FIRST);
    const done = (result: unknown) => ({ runRef: null, result: result as T });
    const a = step.args;
    if (step.toolId === "library.files.list")
      return done(await this.list(String(a["folder"] ?? "")));
    const name = recordName(a["folder"], a["name"]);
    if (name && step.toolId === "library.file.read")
      return done(await this.read(name));
    if (
      name &&
      step.toolId === "library.file.save" &&
      typeof a["text"] === "string" &&
      a["accessPolicy"] !== "public"
    )
      return done(await this.save(name, a["text"]));
    throw new WireRefusal(409, SET_UP_FIRST);
  }

  /** A collection's manifest is only the list of its buckets, and the Home can always say that itself. */
  private async manifest(collection: string): Promise<LibraryRead> {
    const { records = [] } = await this.records({ op: "list" });
    const buckets: Record<string, unknown> = {};
    for (const r of records) {
      const parts = r.name.split("/");
      if (parts[0] !== collection) continue;
      const file = parts.at(-1)!;
      const stem = file.replace(/\.jsonld$/, "");
      buckets[parts.length === 3 ? `${parts[1]}.${stem}` : stem] = {
        bucket: file,
        version: r.revision,
      };
    }
    return {
      read: true,
      text: JSON.stringify({ collection, buckets }),
    } as LibraryRead;
  }

  private async read(name: string): Promise<LibraryRead> {
    if (name.endsWith(`/${MANIFEST_NAME}`))
      return this.manifest(name.slice(0, -MANIFEST_NAME.length - 1));
    const { record } = await this.records({ op: "read", name });
    this.revisions.set(name, record?.revision ?? 0);
    if (!record) throw missing(name);
    return {
      read: true,
      text: record.text ?? "",
      file: { id: name, version: record.revision },
    } as LibraryRead;
  }

  private async save(name: string, text: string): Promise<LibrarySaved> {
    if (name.endsWith(`/${MANIFEST_NAME}`))
      return {
        saved: true,
        file: { id: name, version: 1 },
      } as LibrarySaved;
    let revision = this.revisions.get(name);
    if (revision === undefined) {
      const { record } = await this.records({ op: "read", name });
      revision = record?.revision ?? 0;
    }
    this.revisions.delete(name);
    const { record } = await this.records({
      op: "save",
      name,
      revision,
      text,
    });
    if (!record) throw new WireRefusal(502, "your Home did not keep this");
    this.revisions.set(name, record.revision);
    return {
      saved: true,
      file: { id: name, version: record.revision },
    } as LibrarySaved;
  }

  private async list(folder: string): Promise<LibraryList> {
    const prefix = recordName(folder, "");
    if (prefix === null) throw new WireRefusal(409, SET_UP_FIRST);
    const { records = [] } = await this.records({ op: "list" });
    const files = records
      .filter(
        (r) =>
          r.name.startsWith(prefix) &&
          !r.name.slice(prefix.length).includes("/")
      )
      .map((r) => ({
        id: r.name,
        name: r.name.slice(prefix.length),
        folder,
        version: r.revision,
        contentType: "application/ld+json",
      }));
    return { files, count: files.length };
  }
}
