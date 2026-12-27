import type { BrowserContext, Page } from "@playwright/test";

const ADDRESS = "https://challenges.cloudflare.com/turnstile/v0/api.js*";

/**
 * Takes the place of Cloudflare's script, so that no test connects to Cloudflare. It draws a box of the size that was asked
 * for and passes at once. Tests control it through window.botTest.
 */
function widget() {
  const w = window as any;
  const test = (w.botTest = { hold: !!w.botHold, rendered: 0, options: null as any, pass: () => {} });
  w.turnstile = {
    render(box: HTMLElement, options: any) {
      test.rendered++;
      test.options = options;
      const frame = document.createElement("div");
      frame.textContent = `Stand-in for Turnstile (${options.theme}, ${options.size})`;
      frame.style.cssText = options.size === "compact" ? "width:150px;height:140px" : "width:100%;min-width:300px;height:65px";
      box.append(frame);
      test.pass = () => options.callback(`ok|${options.action}|${location.hostname}|${crypto.randomUUID()}`);
      if (!test.hold) setTimeout(test.pass, 20);
      return "widget";
    },
    reset() { if (!test.hold) setTimeout(test.pass, 20); },
    remove() { test.options = null; document.querySelector("[aria-label='Security check'] > div")?.replaceChildren(); },
  };
}

export const fakeTurnstile = (target: BrowserContext | Page) =>
  target.route(ADDRESS, (route) => route.fulfill({ contentType: "text/javascript", body: `(${widget})()` }));
export const blockTurnstile = async (page: Page) => { await page.route(ADDRESS, (route) => route.abort()); return () => page.unroute(ADDRESS); };
