import { isIPv6 } from "net";
import type { Request } from "express";

/**
 * Identifies a client for limits. One IPv6 customer usually controls a whole /64 network, so
 * counting single addresses would let them start again at will.
 */
export function clientAddress(req: Pick<Request, "ip">): string {
  return addressGroup(req.ip ?? "unknown");
}

export function addressGroup(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!isIPv6(ip)) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const last = tail ? tail.split(":") : [];
    while (groups.length + last.length < 8) groups.push("0");
    groups.push(...last);
  }
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}
