// Port of ShareCards.swift: receipt cards rendered to images. Plain text gets skimmed in a group
// chat; a receipt image gets looked at. Rendered at 3× so figures survive recompression.

import type { BillSplit, ParticipantBill } from "../shared/billCalculator";
import { formatPaise } from "../shared/money";
import { displayVenue, initials, occurredLabel, type BillSession } from "../shared/model";
import { colorFor } from "./components/ui";

interface Line { label: string; amount: number; strong?: boolean; avatar?: { name: string; colorIndex: number }; muted?: boolean }

const INK = "#1D1714", FADED = "#7B726C", HAIR = "#E8E1D9", PAPER = "#FDFBF8", CANVAS = "#F5F4F2";
const MONO = "'IBM Plex Mono', ui-monospace, Menlo, monospace";
const SANS = "'IBM Plex Sans', -apple-system, system-ui, sans-serif";

async function render(session: BillSession, lines: Line[], footer: string): Promise<Blob> {
  await Promise.all([document.fonts?.load?.(`600 16px ${MONO}`), document.fonts?.load?.(`600 16px ${SANS}`)].map((p) => p?.catch(() => {})));
  const scale = 3, width = 430, pad = 30, row = 30, tooth = 14;
  const height = 130 + lines.length * row + 70;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale; canvas.height = height * scale;
  const g = canvas.getContext("2d")!;
  g.scale(scale, scale);
  g.fillStyle = CANVAS; g.fillRect(0, 0, width, height);

  // Paper with a torn foot.
  const left = 14, right = width - 14, bottom = height - 14;
  g.fillStyle = PAPER;
  g.beginPath();
  g.moveTo(left, 14); g.lineTo(right, 14); g.lineTo(right, bottom - tooth / 2);
  for (let x = right; x > left; x -= tooth) { g.lineTo(Math.max(left, x - tooth / 2), bottom); g.lineTo(Math.max(left, x - tooth), bottom - tooth / 2); }
  g.closePath(); g.fill();

  g.textAlign = "center"; g.fillStyle = INK; g.font = `700 14px ${SANS}`;
  g.letterSpacing = "2px";
  g.fillText(displayVenue(session).toUpperCase().slice(0, 34), width / 2, 54);
  g.letterSpacing = "0px";
  g.fillStyle = FADED; g.font = `400 11px ${SANS}`;
  g.fillText(occurredLabel(session), width / 2, 73);

  const perforation = (y: number) => { g.strokeStyle = HAIR; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(pad, y); g.lineTo(width - pad, y); g.stroke(); g.setLineDash([]); };
  perforation(92);

  let y = 124;
  for (const line of lines) {
    if (line.strong) {
      g.strokeStyle = HAIR; g.beginPath(); g.moveTo(pad, y - 22); g.lineTo(width - pad, y - 22); g.moveTo(pad, y - 19); g.lineTo(width - pad, y - 19); g.stroke();
      y += 4;
    }
    let x = pad;
    if (line.avatar) {
      g.fillStyle = colorFor(line.avatar.colorIndex);
      g.beginPath(); g.arc(x + 11, y - 5, 11, 0, Math.PI * 2); g.fill();
      g.fillStyle = PAPER; g.font = `600 9px ${SANS}`; g.textAlign = "center";
      g.fillText(initials(line.avatar.name), x + 11, y - 2);
      x += 30;
    }
    const amount = formatPaise(line.amount);
    g.font = `${line.strong ? 700 : 400} ${line.strong ? 16 : 14}px ${MONO}`;
    g.textAlign = "right"; g.fillStyle = line.muted ? FADED : INK;
    g.fillText(amount, width - pad, y);
    const amountWidth = g.measureText(amount).width;
    g.font = `${line.strong ? 700 : 400} 14px ${SANS}`; g.textAlign = "left";
    let label = line.label;
    while (label.length > 3 && g.measureText(label).width > width - pad - x - amountWidth - 24) label = label.slice(0, -2) + "…";
    g.fillText(label, x, y);
    g.fillStyle = HAIR;
    for (let dot = x + g.measureText(label).width + 6; dot < width - pad - amountWidth - 6; dot += 6) g.fillRect(dot, y - 3, 2, 2);
    y += row;
  }

  g.textAlign = "center"; g.fillStyle = FADED; g.font = `400 11px ${SANS}`;
  g.fillText(footer, width / 2, y + 12);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't draw the card."))), "image/png"));
}

/** One image for the group: everyone and what they owe. */
export function overviewCard(session: BillSession, split: BillSplit): Promise<Blob> {
  const lines: Line[] = split.participants.map((b) => ({ label: b.name, amount: b.total, avatar: { name: b.name, colorIndex: b.colorIndex } }));
  if (split.unassigned) lines.push({ label: "Unassigned", amount: split.unassigned.total, muted: true });
  lines.push({ label: "GRAND TOTAL", amount: split.grandTotal, strong: true });
  return render(session, lines, "Split with Ethrayi");
}

/** One image per person: their items and what they owe. */
export function personCard(session: BillSession, bill: ParticipantBill): Promise<Blob> {
  const lines: Line[] = [...bill.itemLines, ...bill.chargeLines].map((l) => ({ label: l.title, amount: l.amount, muted: l.role === "included" }));
  lines.push({ label: `${bill.name.toUpperCase()} PAYS`, amount: bill.total, strong: true });
  return render(session, lines, "Split with Ethrayi");
}

/** Hands images to the share sheet, or downloads them where sharing files isn't supported. */
export async function shareImages(blobs: { blob: Blob; name: string }[]): Promise<void> {
  const files = blobs.map((b) => new File([b.blob], b.name, { type: "image/png" }));
  if (navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return; } catch (e) { if ((e as Error).name === "AbortError") return; }
  }
  for (const file of files) {
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
}

export async function shareText(text: string): Promise<"shared" | "copied" | "failed"> {
  try {
    if (navigator.share) { await navigator.share({ text }); return "shared"; }
  } catch (e) { if ((e as Error).name === "AbortError") return "failed"; }
  try { await navigator.clipboard.writeText(text); return "copied"; } catch { return "failed"; }
}
