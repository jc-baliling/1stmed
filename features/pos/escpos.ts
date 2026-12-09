const esc = 0x1b;
const gs = 0x1d;

export type PrintLine = { text: string; align?: "left" | "center"; bold?: boolean };

export function wrapReceiptLine(text: string, width: number) {
  const wrapped: string[] = [];
  for (const paragraph of text.split(/\r?\n/u)) {
    let remaining = paragraph.trimEnd();
    while (remaining.length > width) {
      const space = remaining.lastIndexOf(" ", width);
      const split = space > 0 ? space : width;
      wrapped.push(remaining.slice(0, split));
      remaining = remaining.slice(split).trimStart();
    }
    wrapped.push(remaining);
  }
  return wrapped;
}

export function encodeEscpos(lines: PrintLine[], paper: 58 | 80, drawer = false) {
  const width = paper === 58 ? 32 : 48;
  const output = [esc, 0x40];
  if (drawer) output.push(esc, 0x70, 0x00, 25, 250);
  for (const line of lines) {
    output.push(esc, 0x61, line.align === "center" ? 1 : 0, esc, 0x45, line.bold ? 1 : 0);
    const printable = line.text
      .replace(/₱/gu, "PHP ")
      .normalize("NFKD")
      .replace(/\p{Mark}/gu, "")
      .replace(/[^\x20-\x7e\n\r]/gu, "?");
    for (const row of wrapReceiptLine(printable, width)) {
      for (const character of row) output.push(character.charCodeAt(0));
      output.push(0x0a);
    }
  }
  output.push(0x0a, 0x0a, 0x0a, gs, 0x56, 0x00);
  return Uint8Array.from(output);
}
