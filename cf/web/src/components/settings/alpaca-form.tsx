import { useRef, useState, type FormEvent } from "react";
import { KeyInput, type Notice } from "@/components/settings/section";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { refreshAfterKeyChange, storeKey } from "@/lib/actions";
import { errorMessages, isUnclear } from "@/lib/api";

/**
 * Saves the paper key, then the secret. The server stores one value per request, so the first
 * can be saved when the second fails. Each value is cleared as soon as it is stored.
 */
export function AlpacaKeyForm({
  hasKey,
  hasSecret,
  connected,
  onResult,
}: {
  hasKey: boolean;
  hasSecret: boolean;
  /** An Alpaca sign-in is saved, so the keys are optional. */
  connected: boolean;
  onResult: (notice: Notice | null) => void;
}) {
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [missing, setMissing] = useState({ key: false, secret: false });
  const [pending, setPending] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);
  const secretInput = useRef<HTMLInputElement>(null);
  const replacing = hasKey && hasSecret;

  async function save(event: FormEvent) {
    event.preventDefault();
    onResult(null);
    const newKey = key.trim();
    const newSecret = secret.trim();
    // A blank field keeps what is saved, as long as the other one is filled in.
    const blank = {
      key: !newKey && (!hasKey || !newSecret),
      secret: !newSecret && (!hasSecret || !newKey),
    };
    setMissing(blank);
    if (blank.key) return keyInput.current?.focus();
    if (blank.secret) return secretInput.current?.focus();

    setPending(true);
    let keySaved = false;
    let result: Notice;
    try {
      if (newKey) {
        await storeKey("alpaca", "api_key", newKey);
        keySaved = true;
        setKey("");
      }
      if (newSecret) {
        await storeKey("alpaca", "secret_key", newSecret);
        setSecret("");
      }
      result = {
        tone: "success",
        title: `${newKey && newSecret ? "Paper keys" : newKey ? "Paper API key" : "Paper secret"} saved`,
        text: "Press Verify to check them with Alpaca.",
      };
    } catch (error) {
      const failed = newKey && !keySaved ? "paper API key" : "paper secret";
      const unsent = newKey && !keySaved && newSecret ? "The paper secret was not sent." : "";
      const reasons = errorMessages(error);
      if (isUnclear(error)) {
        result = {
          tone: "warning",
          title: "No clear answer from the server",
          reasons,
          text: `The ${failed} may not have been saved. Save it again. ${unsent}`,
        };
      } else if (keySaved) {
        result = {
          tone: "danger",
          title: "Only the paper API key was saved",
          reasons,
          text: "The paper secret was not saved. Save it again: the two only work as a pair.",
        };
      } else {
        result = { tone: "danger", title: `The ${failed} could not be saved`, reasons, text: unsent };
      }
    }
    await refreshAfterKeyChange();
    onResult(result);
    setPending(false);
  }

  const empty = !hasKey && !hasSecret;
  return (
    <form noValidate onSubmit={save} className={empty && !connected ? undefined : "mt-6"}>
      {replacing ? (
        <Intro title="Replace keys" text="A field you leave blank keeps its saved value." />
      ) : empty && connected ? (
        <Intro title="Add paper keys" text="Not needed while your Alpaca sign-in is saved." />
      ) : empty ? (
        <Intro text="Create a key and secret in the Alpaca dashboard with your paper account selected." />
      ) : null}
      <div className="space-y-4">
        <Field label="Paper API key" error={missing.key && "Enter your paper API key."}>
          {(control) => (
            <KeyInput
              {...control}
              ref={keyInput}
              type="password"
              data-testid="alpaca-key"
              name="alpaca-paper-id"
              value={key}
              readOnly={pending}
              onChange={(event) => {
                setKey(event.target.value);
                setMissing((now) => ({ ...now, key: false }));
              }}
            />
          )}
        </Field>
        <Field label="Paper secret" error={missing.secret && "Enter your paper secret."}>
          {(control) => (
            <KeyInput
              {...control}
              ref={secretInput}
              type="password"
              data-testid="alpaca-secret"
              name="alpaca-paper-value"
              value={secret}
              readOnly={pending}
              onChange={(event) => {
                setSecret(event.target.value);
                setMissing((now) => ({ ...now, secret: false }));
              }}
            />
          )}
        </Field>
      </div>
      <Button
        type="submit"
        data-testid="alpaca-store"
        variant={(replacing || connected) && !key && !secret ? "outline" : "primary"}
        pending={pending}
        className="mt-4 w-full sm:w-auto"
      >
        Save paper keys
      </Button>
    </form>
  );
}

function Intro({ title, text }: { title?: string; text: string }) {
  return (
    <div className="mb-4 space-y-0.5">
      {title && <h3 className="text-body font-medium">{title}</h3>}
      <p className="text-secondary text-pretty text-muted-foreground">{text}</p>
    </div>
  );
}
