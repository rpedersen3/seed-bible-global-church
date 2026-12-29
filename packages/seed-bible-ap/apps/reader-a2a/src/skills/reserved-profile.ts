// THE NAME, PHOTO AND LINE OF A PERSON WHOSE ACCOUNT IS NOT DEPLOYED (agenticprimitives spec 471). A Home profile is
// shared under a grant only a deployed account can give, so until then what they type here is kept as this reader's own
// record, in its one folder at their Home, under the permission they already gave. It is never read as their Home
// profile, and nothing else of theirs is read or changed.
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
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

async function read(
  agent: ReservedAgent
): Promise<{ person: ReaderPerson; revision: number }> {
  const { record } = await agent.records({
    op: "read",
    name: RESERVED_PROFILE,
  });
  const d = JSON.parse(record?.text ?? "{}") as Record<string, unknown>;
  return {
    person: {
      firstName: text(d["givenName"]),
      lastName: text(d["familyName"]),
      about: text(d["description"]),
      photo: PHOTO.test(text(d["image"])) ? text(d["image"]) : null,
    },
    revision: record?.revision ?? 0,
  };
}
export const readReservedProfile = async (agent: ReservedAgent) =>
  (await read(agent)).person;

/** Changes only what was named. A change made on another device in between is refused by the Home, never overwritten. */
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
  const { person, revision } = await read(agent);
  const saved = { ...person, ...next };
  await agent.records({
    op: "save",
    name: RESERVED_PROFILE,
    revision,
    text: JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Person",
      ...(saved.firstName && { givenName: saved.firstName }),
      ...(saved.lastName && { familyName: saved.lastName }),
      ...(saved.about && { description: saved.about }),
      ...(saved.photo && { image: saved.photo }),
    }),
  });
  return saved;
}
