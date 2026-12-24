/**
 * A short label such as "Chrome on Windows", so that people can recognise their own sessions.
 * The full User-Agent header can identify a person, so it is never stored.
 */
export function deviceName(userAgent: string | undefined): string {
  const ua = userAgent ?? "";
  const pick = (options: Array<[RegExp, string]>) => options.find(([pattern]) => pattern.test(ua))?.[1];
  // The order matters: most browsers also claim to be Chrome or Safari, and iPhones to be Macs.
  const browser = pick([[/Edg(e|A|iOS)?\//, "Edge"], [/OPR\/|Opera/, "Opera"], [/SamsungBrowser\//, "Samsung Internet"],
    [/Firefox\/|FxiOS\//, "Firefox"], [/Chrome\/|CriOS\//, "Chrome"], [/Safari\//, "Safari"]]) ?? "Unknown browser";
  const system = pick([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS X|Macintosh/, "Mac"], [/CrOS/, "ChromeOS"], [/Linux/, "Linux"]]);
  return system ? `${browser} on ${system}` : browser;
}
