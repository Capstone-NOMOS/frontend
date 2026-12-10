import { describe, expect, it } from "vitest";
import { safeVerificationUri } from "./githubDevice";

describe("safeVerificationUri", () => {
  it("GitHub 주소는 그대로 둔다", () => {
    expect(safeVerificationUri("https://github.com/login/device")).toBe("https://github.com/login/device");
  });

  it.each(["javascript:alert(1)", "https://github.com.evil.com/login", "http://github.com/login/device", ""])(
    "GitHub가 아니면 기본 주소로 바꾼다: %s",
    (uri) => {
      expect(safeVerificationUri(uri)).toBe("https://github.com/login/device");
    },
  );
});
