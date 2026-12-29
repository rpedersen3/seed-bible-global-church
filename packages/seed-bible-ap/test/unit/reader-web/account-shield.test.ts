import { expect, it } from "vitest";
import { accountStateOf } from "../../../apps/reader-web/src/components/chrome/AccountShield";

const token = (claims: object) =>
  `h.${btoa(JSON.stringify(claims)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.s`;
const of = (claims: object, over = {}) =>
  accountStateOf({ token: token(claims), via: "home", ...over });

it("says reserved, deployed or named from the token the Home signed", () => {
  expect(of({ account_state: "reserved" })).toBe("counterfactual");
  expect(of({}, { reserved: true })).toBe("counterfactual");
  // a name can never make an account that is not deployed look named
  expect(of({ agent_name: "ann.me", account_state: "reserved" })).toBe(
    "counterfactual"
  );
  expect(of({ agent_name: "ann.me" })).toBe("named");
  expect(of({})).toBe("deployed");
  // a profile name is not a public name
  for (const agent_name of ["Ann Lee", "ann.lee", "J. Me"])
    expect(of({ agent_name })).toBe("deployed");
});
it("shows nothing for a dev reader or a token it cannot read", () => {
  expect(of({}, { via: "dev-stub" })).toBeNull();
  expect(accountStateOf({ token: "x", via: "home" })).toBeNull();
});
