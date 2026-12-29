// THE STATE OF THE PERSON'S ACCOUNT, beside their picture: reserved (counterfactual), deployed, or named, in the same
// three colours and shapes as at their Home. A reserved account is known from the sign-in itself; the other two are asked
// of this reader's workspace once per sign-in. Until it answers nothing is shown, rather than a guess.
import { useEffect, useState } from "preact/hooks";
import { accountStateOf } from "../../api";
import { useI18n } from "../../i18n";
import type { ReaderSession } from "../../session";

type Account = NonNullable<Awaited<ReturnType<typeof accountStateOf>>>;

export function AccountShield({ session }: { session: ReaderSession | null }) {
  const { t } = useI18n();
  const [asked, setAsked] = useState<{ token: string; is: Account | null }>();
  const token =
    session && !session.reserved && session.via !== "dev-stub"
      ? session.token
      : null;
  useEffect(() => {
    if (!token) return;
    let here = true;
    void accountStateOf(token).then((is) => {
      if (here) setAsked({ token, is });
    });
    return () => {
      here = false;
    };
  }, [token]);
  const account: Account | null | undefined = session?.reserved
    ? { state: "counterfactual" }
    : token && asked?.token === token
      ? asked.is
      : null;
  if (!account) return null;
  const { state, name } = account;
  const words =
    state === "counterfactual"
      ? t("account-state-reserved", {
          defaultValue:
            "Account: not deployed yet. Your address is reserved, and your marks are kept at your Home.",
        })
      : state === "named"
        ? t("account-state-named", {
            name: name ?? "",
            defaultValue: "Account: deployed and named {{name}}.",
          })
        : name === null
          ? t("account-state-unnamed", {
              defaultValue: "Account: deployed. It has no public name.",
            })
          : t("account-state-deployed", {
              defaultValue: "Account: deployed.",
            });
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
