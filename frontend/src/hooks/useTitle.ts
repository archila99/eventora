import { useEffect } from "react";

/** Names the browser tab. Screen readers announce it after a page change. */
export function useTitle(title?: string) {
  useEffect(() => { document.title = title ? `${title} · Eventora` : "Eventora · Discover your next experience"; }, [title]);
}
