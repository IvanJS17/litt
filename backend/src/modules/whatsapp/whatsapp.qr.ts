import qrcode from "qrcode-generator";

/**
 * The pairing code as an SVG, drawn here so the browser needs no QR library and
 * never receives the code as text. The text is never logged.
 */
export function qrSvg(text: string): string {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  return code.createSvgTag({ cellSize: 6, margin: 4, scalable: true });
}
