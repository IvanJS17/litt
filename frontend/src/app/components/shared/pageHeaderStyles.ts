// Kept apart from PageHeader.tsx so a page can take the title's style
// without depending on the header component itself.

/**
 * The display style of a page's title, shared by a plain title (an `<h1>`
 * passed as the header's children) and the breadcrumbs, so the two are the
 * same size on every page. One step below the display headings used for
 * empty states: a page title sits beside the header's controls, and at their
 * size it crowded them.
 */
export const PAGE_HEADER_TITLE_CLASS =
    // A phone (no sidebar, no controls beside it to crowd) gets the large
    // title of its platform; the row's buttons sit above it there.
    "font-serif text-xl font-medium max-md:text-[1.75rem] max-md:leading-[1.15]";

/**
 * The height and padding of the row a page's title sits in, which is what
 * puts the title on the same line as the sidebar's logo text. Beside the
 * sidebar (md and up) that row is 40px tall and starts 19px down (the
 * sidebar's 12px offset, its 1px border and its 6px inset), so its middle is
 * 39px down. The 44px of content here starts 17px down to put its middle
 * there too. (Measured in a browser; the classes are what hold it there.)
 */
export const PAGE_HEADER_ROW_CLASS =
    "min-h-[76px] pb-5 pt-3 md:pb-[15px] md:pt-[17px]";
