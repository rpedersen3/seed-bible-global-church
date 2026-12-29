// A PERSON WHOSE ACCOUNT IS NOT DEPLOYED (agenticprimitives specs 471 and 472). They are asked for exactly as anyone
// is: one `library.*` step at their own agent (`/harness/ask`), which keeps it in their own vault as an ordinary Library
// document. So their marks are where they will be, and as they will be, when the account is deployed: nothing moves.
//
// What differs is the permission. A deployed account signs a delegation; this one cannot yet, so this workspace signs
// each ask with its own key under the 7-day permission the person gave at their Home, which their vault checks on
// every request and they can stop at any time. It covers this reader's one folder and nothing else.
//
// Nothing here is cached: stopping the permission takes effect at the next request.
import { requestBodyHash } from "@agenticprimitives/a2a/standard";
import { accountDigest } from "@agenticprimitives/verifiable-credentials/account";
import { sign as signRaw } from "viem/accounts";
import type { Hex } from "viem";
import { SEED_FOLDER } from "../../../../lib/library-client";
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
/** The Home the permission is from. A permission is for one Home on one chain. */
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
  not_available_before_deployment: [409, SET_UP_FIRST],
  full: [409, "your Home holds as many of this reader's records as it can"],
  busy: [429, "too many changes at once — they are sent again shortly"],
  invalid_request: [413, "this is too long for your Home to keep"],
  unavailable: [503, "your Home could not be reached just now"],
};
const STEPS = new Set([
  "library.file.read",
  "library.files.list",
  "library.file.save",
]);
const inFolder = (folder: unknown) =>
  folder === SEED_FOLDER || String(folder).startsWith(`${SEED_FOLDER}/`);

export class ReservedAgent extends PersonAgent {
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

  /** This exact body, under the permission the person gave: signed by this workspace's own key. */
  protected override async authorization(raw: string): Promise<string> {
    const ask = {
      iss: this.at.home,
      chainId: this.at.chainId,
      owner: this.reader.toLowerCase(),
      client_id: READER_CLIENT_ID,
      ref: this.access.ref,
      at: Math.floor(Date.now() / 1000),
      bodyHash: requestBodyHash(raw).toLowerCase(),
    };
    const signature = await signRaw({
      hash: accountDigest({ domain: "ap-reserved-app-ask-v1", ask }) as Hex,
      privateKey: this.key,
      to: "hex",
    });
    const token = btoa(JSON.stringify({ ...ask, signature }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    return `AP-App-Access ${token}`;
  }

  override async run<T>(
    steps: PlanStep[],
    message = "",
    opts: { addressee?: string } = {}
  ): Promise<PersonAgentOutcome<T>> {
    const step = steps[0];
    // Their agent refuses these too. Said here so nothing is sent that cannot be answered.
    if (
      steps.length !== 1 ||
      !step ||
      !STEPS.has(step.toolId) ||
      !inFolder(step.args["folder"]) ||
      step.args["accessPolicy"] === "public" ||
      (opts.addressee && opts.addressee.toLowerCase() !== this.reader)
    )
      throw new WireRefusal(409, SET_UP_FIRST);
    try {
      return await super.run<T>(steps, message);
    } catch (e) {
      if (!(e instanceof WireRefusal)) throw e;
      if (e.message === "conflict") throw new RecordMoved();
      const said = WORDS[e.message];
      // Anything else is their agent's own answer about the document (none by that name, for one).
      throw said ? new WireRefusal(...said) : e;
    }
  }
}
