import React, { useMemo } from 'react';
import { Download } from 'lucide-react';

interface QrMatrixProps {
  value: string;
  label: string;
  size?: number;
  allowDownload?: boolean;
}

/**
 * Generates a deterministic 21x21 QR-style visual matrix for stall & packaging sticker previews.
 */
function buildMatrix(seed: string): boolean[][] {
  const n = 21;
  const grid: boolean[][] = Array.from({ length: n }, () => Array(n).fill(false));

  const placeFinder = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const isCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[r0 + r][c0 + c] = isBorder || isCenter;
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const inTopLeft = r < 8 && c < 8;
      const inTopRight = r < 8 && c >= n - 8;
      const inBottomLeft = r >= n - 8 && c < 8;
      if (inTopLeft || inTopRight || inBottomLeft) continue;

      if (r === 6 || c === 6) {
        grid[r][c] = (r + c) % 2 === 0;
        continue;
      }

      hash = Math.imul(hash ^ (r * 31 + c * 17), 16777619);
      grid[r][c] = ((hash >>> 0) % 10) < 5;
    }
  }

  return grid;
}

export const QrMatrix: React.FC<QrMatrixProps> = ({
  value,
  label,
  size = 148,
  allowDownload = false,
}) => {
  const matrix = useMemo(() => buildMatrix(value), [value]);
  const n = matrix.length;
  const cell = size / n;

  const handleDownload = () => {
    const rects = matrix
      .flatMap((row, r) =>
        row.map((on, c) =>
          on
            ? `<rect x="${(c * 10 + 20).toFixed(0)}" y="${(r * 10 + 20).toFixed(0)}" width="10" height="10" fill="#090C0A"/>`
            : ''
        )
      )
      .filter(Boolean)
      .join('');

    const svgContent = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 295" width="500" height="590">
  <rect width="250" height="295" fill="#FFFFFF"/>
  <rect x="0" y="0" width="250" height="8" fill="#127027"/>
  <rect x="0" y="8" width="250" height="4" fill="#F2BC1B"/>
  ${rects}
  <text x="125" y="254" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="700" fill="#090C0A">${label.replace(/[<>&"]/g, '')}</text>
  <text x="125" y="274" text-anchor="middle" font-family="monospace" font-size="9" fill="#127027">UNITED PEOPLE · VHEMBE DIGITAL</text>
</svg>`;

    const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-qr.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col items-start gap-3">
      <div className="bg-white p-3 rounded-lg border border-[#DFE5DF] inline-block">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={`Storefront QR code for ${label}`}
          className="block"
        >
          <rect width={size} height={size} fill="#FFFFFF" />
          {matrix.map((row, r) =>
            row.map((active, c) =>
              active ? (
                <rect
                  key={`${r}-${c}`}
                  x={c * cell}
                  y={r * cell}
                  width={cell + 0.15}
                  height={cell + 0.15}
                  fill="#090C0A"
                />
              ) : null
            )
          )}
        </svg>
      </div>
      {allowDownload && (
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#111612] bg-white border border-[#DFE5DF] rounded-lg hover:bg-[#F7F8F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#127027]" />
          Download Stall QR Sticker
        </button>
      )}
    </div>
  );
};
