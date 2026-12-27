#!/usr/bin/env node
/**
 * Gera o ícone-fonte principal (assets/icon-source.png, 1024x1024) e o ícone da
 * system tray (src-tauri/icons/tray-icon.png, 64x64) a partir do emblema pastel
 * de 3 blocos do overlay (.brand-dot), e executa `tauri icon` para gerar todos
 * os formatos nativos (.icns, .ico, .png).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { deflateSync } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const sourceIcon = resolve(root, "assets/icon-source.png");
const trayIconPath = resolve(root, "src-tauri/icons/tray-icon.png");
const trayOnly = process.argv.includes("--tray-only");

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function roundedBoxSdf(x, y, cx, cy, half, radius) {
  const qx = Math.abs(x - cx) - (half - radius);
  const qy = Math.abs(y - cy) - (half - radius);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return out + inside - radius;
}

// Vetores unitários das 3 linhas de divisa do conic-gradient (210°, 330°, 90° em CSS)
const RAY_DIRS = [210, 330, 90].map((deg) => {
  const rad = (deg * Math.PI) / 180;
  return { x: Math.sin(rad), y: -Math.cos(rad) };
});

function nearConicBoundary(dx, dy, margin) {
  if (dx * dx + dy * dy <= margin * margin * 4) return true;
  for (const dir of RAY_DIRS) {
    const dot = dx * dir.x + dy * dir.y;
    if (dot >= -margin) {
      const perp = Math.abs(dx * dir.y - dy * dir.x);
      if (perp <= margin) return true;
    }
  }
  return false;
}

function sampleBrandEmblem(x, y, cfg) {
  const { cx, cy, half, radius, insetWidth, insetAlpha, shadowDy, shadowBlur, shadowMax, shadowAlpha } = cfg;
  const sdf = roundedBoxSdf(x, y, cx, cy, half, radius);

  if (sdf <= 0) {
    const dx = x - cx;
    const dy = y - cy;
    const angle = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    const rel = (angle - 210 + 360) % 360;

    let r;
    let g;
    let b;
    if (rel < 120) {
      // #f9b5bd
      r = 249;
      g = 181;
      b = 189;
    } else if (rel < 240) {
      // #f5deb3
      r = 245;
      g = 222;
      b = 179;
    } else {
      // #bae0d2
      r = 186;
      g = 224;
      b = 210;
    }

    if (sdf >= -insetWidth) {
      r = r * (1 - insetAlpha) + 255 * insetAlpha;
      g = g * (1 - insetAlpha) + 255 * insetAlpha;
      b = b * (1 - insetAlpha) + 255 * insetAlpha;
    }

    return [r, g, b, 1];
  }

  const shadowSdf = roundedBoxSdf(x, y, cx, cy + shadowDy, half, radius);
  if (shadowSdf < shadowMax) {
    const d = Math.max(shadowSdf, 0);
    const sa = shadowAlpha * Math.exp(-0.5 * (d / shadowBlur) * (d / shadowBlur));
    return [80 * sa, 62 * sa, 50 * sa, sa];
  }

  return [0, 0, 0, 0];
}

/**
 * Renderiza o emblema `.brand-dot` do overlay em RGBA PNG com anti-aliasing 8x8 adaptativo:
 * conic-gradient(from 210deg, #f9b5bd 0 120deg, #f5deb3 120 240deg, #bae0d2 240 360deg)
 * + borda interna translúcida branca + sombra suave quente.
 */
function renderBrandEmblemPng(outputPath, { size, boxSize, cy, shadowDy, shadowBlur, shadowMax, shadowAlpha }) {
  const cfg = {
    cx: size / 2.0,
    cy,
    half: boxSize / 2.0,
    radius: boxSize * (5.0 / 18.0),
    insetWidth: boxSize * (1.5 / 18.0),
    insetAlpha: 0.65,
    shadowDy,
    shadowBlur,
    shadowMax,
    shadowAlpha,
  };

  const samples = 8;
  const rgba = Buffer.alloc(size * size * 4);

  for (let py = 0; py < size; py++) {
    const yCenter = py + 0.5;
    for (let px = 0; px < size; px++) {
      const xCenter = px + 0.5;
      const sdfCenter = roundedBoxSdf(xCenter, yCenter, cfg.cx, cfg.cy, cfg.half, cfg.radius);
      const needsAA =
        Math.abs(sdfCenter) < 2.0 ||
        Math.abs(sdfCenter + cfg.insetWidth) < 2.0 ||
        (sdfCenter < 2.0 && nearConicBoundary(xCenter - cfg.cx, yCenter - cfg.cy, 2.0));

      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;
      let n = 1;

      if (needsAA) {
        n = samples * samples;
        for (let sy = 0; sy < samples; sy++) {
          const y = py + (sy + 0.5) / samples;
          for (let sx = 0; sx < samples; sx++) {
            const x = px + (sx + 0.5) / samples;
            const [r, g, b, a] = sampleBrandEmblem(x, y, cfg);
            accR += r;
            accG += g;
            accB += b;
            accA += a;
          }
        }
      } else {
        const [r, g, b, a] = sampleBrandEmblem(xCenter, yCenter, cfg);
        accR = r;
        accG = g;
        accB = b;
        accA = a;
      }

      const a = accA / n;
      const idx = (py * size + px) * 4;
      if (a > 0) {
        rgba[idx] = Math.min(255, Math.round(accR / accA));
        rgba[idx + 1] = Math.min(255, Math.round(accG / accA));
        rgba[idx + 2] = Math.min(255, Math.round(accB / accA));
        rgba[idx + 3] = Math.min(255, Math.round(a * 255));
      }
    }
  }

  mkdirSync(resolve(outputPath, ".."), { recursive: true });
  writeFileSync(outputPath, encodeRgbaPng(size, size, rgba));
}

if (!trayOnly) {
  renderBrandEmblemPng(sourceIcon, {
    size: 1024,
    boxSize: 824,
    cy: 504,
    shadowDy: 18,
    shadowBlur: 24,
    shadowMax: 84,
    shadowAlpha: 0.2,
  });
  console.log(`Ícone-fonte principal gerado em ${sourceIcon}.`);

  console.log(`Gerando ícones do Daylog a partir de ${sourceIcon}...`);
  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["tauri", "icon", sourceIcon],
    {
      cwd: root,
      stdio: "inherit",
      shell: process.platform === "win32",
    }
  );
  console.log("Ícones gerados com sucesso em src-tauri/icons/.");
}

renderBrandEmblemPng(trayIconPath, {
  size: 64,
  boxSize: 50,
  cy: 31.2,
  shadowDy: 1.5,
  shadowBlur: 1.8,
  shadowMax: 5.5,
  shadowAlpha: 0.2,
});
console.log(`Ícone da tray gerado em ${trayIconPath}.`);
