// `URL` normalizes hosts: IPv4 to dotted decimal, IPv6 to compressed lowercase
// hex in brackets, so `127.1` and `[::ffff:127.0.0.1]` arrive here as
// `127.0.0.1` and `[::ffff:7f00:1]`.
const LOOPBACK_IPV4 = /^(127\.\d+\.\d+\.\d+|0\.0\.0\.0)$/;
const LOOPBACK_IPV6 =
  /^(::1|::|::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}|::ffff:0:0)$/;

/** Whether a link only works on the machine that opens it. */
export function isLoopbackUrl(url: string): boolean {
  let hostname;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return false;
  }
  const host = hostname.replace(/\.$/, "");
  if (host.startsWith("[")) return LOOPBACK_IPV6.test(host.slice(1, -1));
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    LOOPBACK_IPV4.test(host)
  );
}
