// THE NAME, PHOTO AND LINE OF A PERSON WHOSE ACCOUNT IS NOT DEPLOYED (agenticprimitives specs 471, 472). A Home profile
// is shared under a grant only a deployed account can give, so until then what they type here is kept as this reader's
// own document, in its one folder of their Library, under the permission they already gave. It is an ordinary Library
// document and stays where it is when the account is deployed. It is never read as their Home profile.
import {
  saveJsonLdStep,
  SEED_FOLDER,
  type LibraryRead,
} from "../../../../lib/library-client";
import { WireRefusal } from "../wires";
import type { ReservedAgent } from "../clients/reserved-agent";

export const RESERVED_PROFILE = "home-profile.jsonld";
/** The Home keeps 32 KB in one record: this leaves room for the name and the line. */
export const RESERVED_PHOTO_MAX = 28_000;

export interface ReaderPerson {
  firstName: string;
  lastName: string;
  about: string;
  photo: string | null;
}
const PHOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const text_ = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const AT = { folder: SEED_FOLDER, name: RESERVED_PROFILE };
const absent = (e: unknown) =>
  e instanceof WireRefusal && /no document named/i.test(e.message);

async function read(agent: ReservedAgent): Promise<ReaderPerson> {
  // A photo is longer than one read of a Library document: the rest is asked for from where the last one ended.
  let text = "";
  for (let more = true; more; ) {
    const { result: r } = await agent
      .run<LibraryRead>(
        [
          {
            toolId: "library.file.read",
            args: { ...AT, ...(text && { offset: text.length }) },
          },
        ],
        "read my name and photo"
      )
      .catch((e: unknown) => {
        if (absent(e)) return { result: { read: false } as LibraryRead };
        throw e;
      });
    if (!r.read) break;
    text += r.text ?? "";
    more = r.truncated === true && !!r.text;
  }
  const d = JSON.parse(text || "{}") as Record<string, unknown>;
  return {
    firstName: text_(d["givenName"]),
    lastName: text_(d["familyName"]),
    about: text_(d["description"]),
    photo: PHOTO.test(text_(d["image"])) ? text_(d["image"]) : null,
  };
}
export const readReservedProfile = read;

/** Changes only what was named. */
export async function saveReservedProfile(
  agent: ReservedAgent,
  change: unknown
): Promise<ReaderPerson> {
  const c = (change ?? {}) as Record<string, unknown>;
  const next: Partial<ReaderPerson> = {};
  for (const [k, max] of [
    ["firstName", 80],
    ["lastName", 80],
    ["about", 300],
  ] as const) {
    if (c[k] === undefined) continue;
    if (typeof c[k] !== "string")
      throw new WireRefusal(400, `${k} must be text`);
    next[k] = c[k].trim().slice(0, max);
  }
  if (c["photo"] === null) next.photo = null;
  else if (c["photo"] !== undefined) {
    if (typeof c["photo"] !== "string" || !PHOTO.test(c["photo"]))
      throw new WireRefusal(400, "photo must be a JPEG, PNG or WebP image");
    if (c["photo"].length > RESERVED_PHOTO_MAX)
      throw new WireRefusal(413, "this photo is too large — try another one");
    next.photo = c["photo"];
  }
  if (!Object.keys(next).length)
    throw new WireRefusal(400, "nothing to change");
  const person = await read(agent);
  const saved = { ...person, ...next };
  await agent.run(
    [
      saveJsonLdStep(
        AT.folder,
        AT.name,
        JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Person",
          ...(saved.firstName && { givenName: saved.firstName }),
          ...(saved.lastName && { familyName: saved.lastName }),
          ...(saved.about && { description: saved.about }),
          ...(saved.photo && { image: saved.photo }),
        })
      ),
    ],
    "keep my name and photo"
  );
  return saved;
}
