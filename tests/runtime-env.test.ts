import { afterEach, describe, expect, it, vi } from "vitest";
import { isLocalDevOrigin, PUBLIC_APP_URL } from "../src/lib/runtime-env";

describe("本机/局域网地址判断", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("localhost、环回、局域网网段与 .local 判定为本机地址", () => {
    for (const hostname of ["localhost", "127.0.0.1", "::1", "192.168.1.23", "10.0.0.5", "172.16.0.9", "172.31.255.1", "macbook.local"]) {
      vi.stubGlobal("window", { location: { hostname } });
      expect(isLocalDevOrigin(), hostname).toBe(true);
    }
  });

  it("公网域名与公网 IP 不算本机地址", () => {
    for (const hostname of ["www.itsuhang.cloud", "itsuhang.github.io", "172.32.0.1", "8.8.8.8", "localhost.example.com"]) {
      vi.stubGlobal("window", { location: { hostname } });
      expect(isLocalDevOrigin(), hostname).toBe(false);
    }
  });

  it("没有 window 环境时返回 false，正式地址常量正确", () => {
    vi.stubGlobal("window", undefined);
    expect(isLocalDevOrigin()).toBe(false);
    expect(PUBLIC_APP_URL).toBe("https://www.itsuhang.cloud");
  });
});
