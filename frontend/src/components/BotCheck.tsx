import { useCallback, useEffect, useRef, useState } from "react";
import { siteConfig } from "../api";
import { Alert } from "./ui/alert";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

type Options = {
  sitekey: string; action: string; theme: "light" | "dark"; size: "flexible" | "compact"; "response-field": boolean;
  callback: (token: string) => void; "expired-callback": () => void; "timeout-callback": () => void;
  "error-callback": () => boolean; "unsupported-callback": () => void;
};
type Turnstile = { render: (box: HTMLElement, options: Options) => string | undefined; reset: (id: string) => void; remove: (id: string) => void };
declare global { interface Window { turnstile?: Turnstile } }

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<Turnstile> | undefined;

/** Loads Cloudflare's script the first time a page needs it, and never on other pages. A failed attempt can be repeated. */
function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => { clearTimeout(timer); loading = undefined; script.remove(); reject(new Error("The security check could not be loaded")); };
    const timer = setTimeout(fail, 15_000);
    script.src = SCRIPT;
    script.async = true;
    script.onerror = fail;
    script.onload = () => { if (!window.turnstile) return fail(); clearTimeout(timer); resolve(window.turnstile); };
    document.head.append(script);
  });
  return loading;
}

type State = "loading" | "waiting" | "passed" | "expired" | "failed" | "unsupported" | "off";
const TEXT: Partial<Record<State, string>> = {
  loading: "Loading the security check…",
  waiting: "Checking that you are a person. This may take a moment.",
  passed: "Security check passed.",
  expired: "The security check expired. Checking again…",
};

/**
 * Cloudflare Turnstile for one form. Send `token` with the form only while `ready`, and call `renew` after every
 * attempt, because a token works once. The server decides; this only collects the token.
 */
export function useBotCheck(action: "register" | "password_reset") {
  const [state, setState] = useState<State>("loading");
  const [token, setToken] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const widget = useRef<string>();

  useEffect(() => {
    if (!box) return;
    const stop = new AbortController();
    const become = (next: State, value?: string) => { if (!stop.signal.aborted) { setToken(value); setState(next); } };
    void (async () => {
      try {
        const { turnstileSiteKey } = await siteConfig(stop.signal);
        if (!turnstileSiteKey) return become("off");
        const turnstile = await loadTurnstile();
        if (stop.signal.aborted) return;
        widget.current = turnstile.render(box, {
          sitekey: turnstileSiteKey, action, "response-field": false,
          theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
          // The wide form needs 300 pixels, which the narrowest phones don't have.
          size: box.clientWidth >= 300 ? "flexible" : "compact",
          callback: (value) => become("passed", value),
          // Turnstile starts a new challenge by itself after these two.
          "expired-callback": () => become("expired"),
          "timeout-callback": () => become("expired"),
          "error-callback": () => { become("failed"); return true; },
          "unsupported-callback": () => become("unsupported"),
        });
        // A quick pass may have come first.
        setState((now) => (now === "loading" ? "waiting" : now));
      } catch {
        become("failed");
      }
    })();
    return () => {
      stop.abort();
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = undefined;
    };
  }, [action, attempt, box]);

  const restart = useCallback(() => { setToken(undefined); setState("loading"); setAttempt((n) => n + 1); }, []);
  const renew = useCallback(() => {
    if (!widget.current || !window.turnstile) return;
    setToken(undefined);
    setState("waiting");
    window.turnstile.reset(widget.current);
  }, []);

  const element = state === "off" ? null : (
    <div role="group" aria-label="Security check">
      {/* Stays in the page while it is empty, because the widget is put into it. */}
      <div ref={setBox} className={state === "failed" || state === "unsupported" ? "hidden" : undefined} />
      <p role="status" className={state === "loading" ? "flex items-center gap-2 text-sm text-muted-foreground" : state === "expired" ? "mt-1.5 text-sm text-muted-foreground" : "sr-only"}>
        {state === "loading" && <Spinner />}{TEXT[state]}
      </p>
      {state === "failed" && (
        <Alert kind="danger">
          <p>The security check didn&apos;t work. Check your connection, and allow challenges.cloudflare.com if you block scripts. What you typed is still here.</p>
          <Button size="sm" variant="secondary" className="mt-3" onClick={restart}>Try the check again</Button>
        </Alert>
      )}
      {state === "unsupported" && <Alert kind="danger">This browser can&apos;t run the security check. Please update it or use another one.</Alert>}
    </div>
  );
  return { ready: state === "off" || (state === "passed" && !!token), token, renew, widget: element };
}
