// One vocabulary for the kinds of documents (Добавка към „Договорът в екрана“, 10.12.2026, т.10). The codes are the server's
// (server/routes_brigade.js DOC_CATEGORIES); every screen labels them from here, so one code never reads as two things.
// Plain TypeScript, no React: node tests load it.

export const DOC_KIND_LABEL: Record<string, string> = {
  contract: 'Договор', appendix: 'Приложение / КС', act: 'ППП / акт', readiness_letter: 'Писмо за готовност', annex: 'Анекс',
  document: 'Документ', photo: 'Снимка', other: 'Друго', catalog: 'Каталог',
};
/** The kinds a Section А upload offers (the two-sided signed documents), in the order of the list. */
export const SECTION_A_KINDS = ['contract', 'appendix', 'act', 'readiness_letter', 'annex'];
export const SECTION_A_OPTION: Record<string, string> = { act: 'Приемо-предавателен протокол (ППП)' };
export const docKindLabel = (k: string | null | undefined) => (k && DOC_KIND_LABEL[k]) || 'Документ';
