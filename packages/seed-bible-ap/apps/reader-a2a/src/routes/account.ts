// THE STATE OF THE SIGNED-IN PERSON'S OWN ACCOUNT, for the shield beside their picture: reserved, deployed or named.
// Their Home's token says whether it is deployed. It does not say whether a name in it is a public one, so the name is
// read where names live: the town's registry, one read, asked for nobody but the person themself.
import { AgentNamingClient } from "@agenticprimitives/agent-naming";
import type { Address } from "viem";
import { estateById, TOWN } from "../../../../estate/faithnet";
import type { Reader } from "../session";

export type AccountState = {
  state: "counterfactual" | "deployed" | "named";
  /** Their public name; null when they have none; absent when this reader cannot tell. */
  name?: string | null;
};
const names = new Map<string, AgentNamingClient>();

export async function accountState(person: Reader): Promise<AccountState> {
  if (person.reserved) return { state: "counterfactual", name: null };
  const estate = estateById(person.estate)!;
  // Another town keeps its names in its own registry; only what its Home put in the token is known here.
  if (estate.chainId !== TOWN.chainId)
    return person.publicName
      ? { state: "named", name: person.publicName }
      : { state: "deployed" };
  let client = names.get(estate.id);
  if (!client) {
    client = new AgentNamingClient({
      rpcUrl: TOWN.rpcUrl,
      chainId: TOWN.chainId,
      registry: TOWN.contracts.agentNameRegistry as Address,
      universalResolver: TOWN.contracts.agentNameUniversalResolver as Address,
    });
    names.set(estate.id, client);
  }
  try {
    const name = await client.reverseResolve(person.agent as Address);
    return name ? { state: "named", name } : { state: "deployed", name: null };
  } catch {
    return { state: "deployed" }; // the chain did not answer: nothing is said about a name
  }
}
