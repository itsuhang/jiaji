import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const iconsDir = join(root, "public", "icons");
mkdirSync(iconsDir, { recursive: true });

/**
 * 家记 logo：暖陶色底 + 一张纸色对话气泡 + 气泡里的声波。
 * scale 控制图形在画布里的占比（maskable 需要把内容收进安全区）。
 */
function logoSvg({ scale = 1, rounded = false, size = 512 } = {}) {
  const radius = rounded ? 112 : 0;
  const inner = `
    <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
      <path d="M176 128 H336 Q388 128 388 180 V296 Q388 348 336 348 H236 L176 404 V348 H176 Q124 348 124 296 V180 Q124 128 176 128 Z"
        fill="#FBF3E6" filter="url(#soft)"/>
      <g fill="#A4472A">
        <rect x="160" y="214" width="22" height="52" rx="11"/>
        <rect x="200" y="186" width="22" height="108" rx="11"/>
        <rect x="240" y="158" width="22" height="164" rx="11"/>
        <rect x="280" y="192" width="22" height="96" rx="11"/>
        <rect x="320" y="218" width="22" height="44" rx="11"/>
      </g>
    </g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#B5532F"/>
      <stop offset="1" stop-color="#8A3519"/>
    </linearGradient>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#4A1B0C" flood-opacity="0.28"/>
    </filter>
  </defs>
  <rect x="0" y="0" width="512" height="512" rx="${radius}" fill="url(#bg)"/>
  ${inner}
</svg>`;
}

function render(svg, size, outPath) {
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: size } });
  const png = resvg.render().asPng();
  writeFileSync(outPath, png);
  console.log("wrote", outPath, `${png.length} bytes`);
}

render(logoSvg({ scale: 0.86, rounded: false }), 512, join(iconsDir, "icon-512.png"));
render(logoSvg({ scale: 0.86, rounded: false }), 192, join(iconsDir, "icon-192.png"));
render(logoSvg({ scale: 0.66, rounded: false }), 512, join(iconsDir, "icon-maskable-512.png"));
render(logoSvg({ scale: 0.8, rounded: false }), 180, join(iconsDir, "apple-touch-icon.png"));

writeFileSync(join(root, "public", "favicon.svg"), logoSvg({ scale: 0.86, rounded: true, size: 64 }));
console.log("wrote favicon.svg");
