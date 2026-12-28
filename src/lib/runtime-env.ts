/** 正式对外的家记地址（本机/局域网调试时用来提示用户切换） */
export const PUBLIC_APP_URL = "https://www.itsuhang.cloud";

/**
 * 当前是否运行在本机开发地址或局域网地址上（localhost / 127.x / 192.168.x / 10.x / 172.16-31.x / *.local）。
 * 这类地址只在这台电脑或同一局域网内可用，电脑关机或断网后无法访问；数据也只存在这个地址的浏览器里。
 */
export function isLocalDevOrigin(): boolean {
  if (typeof window === "undefined") return false;
  const hostname = window.location.hostname;
  if (!hostname) return false;
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]") return true;
  if (hostname.endsWith(".local")) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(hostname);
  if (!ipv4) return false;
  const first = Number(ipv4[1]);
  const second = Number(ipv4[2]);
  return first === 10 || first === 127 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31);
}
