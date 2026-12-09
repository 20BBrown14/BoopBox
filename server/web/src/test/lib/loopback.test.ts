import { expect, test } from "vitest";
import { isLoopbackUrl } from "../../lib/loopback";

test.each([
  "http://localhost:8000/invite#code=x",
  "http://LOCALHOST./invite",
  "http://boopbox.localhost/invite",
  "http://127.0.0.1:8000/invite",
  "http://127.12.0.9/invite",
  "http://127.1/invite",
  "http://0x7f000001/invite",
  "http://0.0.0.0:8000/invite",
  "http://[::1]:8000/invite",
  "http://[0:0:0:0:0:0:0:1]/invite",
  "http://[::]/invite",
  "http://[::ffff:127.0.0.1]/invite",
  "http://[::ffff:0.0.0.0]/invite",
])("%s is loopback", (url) => {
  expect(isLoopbackUrl(url)).toBe(true);
});

test.each([
  "http://192.168.1.20:8000/invite",
  "https://boop.example/invite",
  "http://localhost.example/invite",
  "http://128.0.0.1/invite",
  "http://[::2]/invite",
  "http://[::ffff:192.168.1.20]/invite",
  "not a url",
])("%s is not loopback", (url) => {
  expect(isLoopbackUrl(url)).toBe(false);
});
