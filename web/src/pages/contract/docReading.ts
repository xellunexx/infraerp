// What a Section А file was read for, as the contract screen lists it. Plain TypeScript, no React: node tests load it.

/** The facts of the version the file is read from: an annex's terms from the version the server applies them from
 *  (`annex_version`, routes_brigade.js annexVersion — a signed scan saved as the next version reads nothing and must not hide
 *  the reading before it; adversarial check of bae2781), every other fact from the current version. */
export const readingRows = (facts: any[] | null | undefined, doc: any): any[] =>
  (facts || []).filter((f: any) => f.version == null
    || f.version === (f.fact === 'annex_terms' ? doc.annex_version ?? doc.current_version : doc.current_version));
