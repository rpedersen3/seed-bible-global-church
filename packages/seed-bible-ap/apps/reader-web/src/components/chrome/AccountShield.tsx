// THE STATE OF THE PERSON'S ACCOUNT, beside their picture: reserved (counterfactual), deployed, or named. The same three
// colours and shapes as at their Home, read from the token their Home signed at sign-in, so a change made at the Home
// since then shows at the next sign-in.
import { useI18n } from "../../i18n";
import type { ReaderSession } from "../../session";

export type AccountState = "counterfactual" | "deployed" | "named";

export function accountStateOf(
  s: Pick<ReaderSession, "token" | "reserved" | "via">
): AccountState | null {
  if (s.via === "dev-stub") return null; // a dev reader has no Home and no account
  if (s.reserved) return "counterfactual";
  try {
    const part = s.token.split(".")[1] ?? "";
    const c = JSON.parse(
      atob(part.replace(/-/g, "+").replace(/_/g, "/"))
    ) as Record<string, unknown>;
    if (c["account_state"] !== undefined) return "counterfactual";
    // `agent_name` is the public name, or the profile name for someone with none: only the first ends in a name root.
    return /^[a-z0-9][a-z0-9.-]*\.(me|agent)$/i.test(
      String(c["agent_name"] ?? "")
    )
      ? "named"
      : "deployed";
  } catch {
    return null;
  }
}

export function AccountShield({ session }: { session: ReaderSession | null }) {
  const { t } = useI18n();
  const state = session && accountStateOf(session);
  if (!state) return null;
  const words = {
    counterfactual: t("account-state-reserved", {
      defaultValue:
        "Account: not deployed yet. Your address is reserved, and your marks are kept at your Home.",
    }),
    deployed: t("account-state-deployed", {
      defaultValue: "Account: deployed. It has no public name.",
    }),
    named: t("account-state-named", {
      defaultValue: "Account: deployed and named.",
    }),
  }[state];
  return (
    <span
      className={`sb-account-shield sb-account-shield-${state}`}
      data-state={state}
      role="img"
      aria-label={words}
      title={words}
    >
      <svg
        width={20}
        height={20}
        viewBox="0 0 24 24"
        aria-hidden="true"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
      >
        <path
          className="sb-account-shield-body"
          d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"
        />
        {state === "named" && (
          <path className="sb-account-shield-mark" d="m8.5 12 2.5 2.5 4.5-5" />
        )}
      </svg>
    </span>
  );
}
