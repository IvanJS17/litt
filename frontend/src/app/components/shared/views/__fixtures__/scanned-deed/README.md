# Synthetic scanned deed (fixture)

Invented Spanish notarial text (no real person, firm or property). Four pages with a
left margin note (pages 1 and 3), a stamp-like box (page 1) and a two-column table
(page 2).

- `deed.source.html`: the source. Printed to PDF with headless Chromium, each page
  rendered at 200 dpi (`pdftoppm -r 200 -gray`) and rebuilt as a PDF of images only
  (Pillow), so `scanned-deed.pdf` has **no text layer**.
- `reading.json`: what LandingAI Parse (`dpt-3-pro-20261111`, `atomic_grounding: true`,
  standard tier) returned for that PDF, read once with `parsePdfWithLandingAi`
  (`backend/src/lib/ocr/landingai.ts`) and stored with `boundOcrWords`
  (`backend/src/lib/ocr/pages.ts`): `words` is the stored shape, `[{page, words: [[x0, y0, x1, y1, text], ...]}]`
  with boxes as fractions of the page, in the order LandingAI returned them
  (that is not always reading order: a margin note arrives in the middle of the paragraph beside it,
  and the stamp comes as one garbled entry). 2.7 credits for the four pages.
