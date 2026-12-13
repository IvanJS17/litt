import qrcode from "qrcode-generator";

/** A text as a QR code in an SVG data URI, drawn here so the browser needs no QR library. The text is never logged. */
export function qrSvgDataUri(text: string): string {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const svg = code.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}
