import { useEffect, useState } from "react";
import { siteConfig } from "../api";

/** The address for questions about personal data: undefined while it loads, null when the server can't say. */
export function usePrivacyContact() {
  const [contact, setContact] = useState<string | null>();
  useEffect(() => {
    const stop = new AbortController();
    siteConfig(stop.signal).then((c) => setContact(c.privacyContact), () => { if (!stop.signal.aborted) setContact(null); });
    return () => stop.abort();
  }, []);
  return contact;
}
