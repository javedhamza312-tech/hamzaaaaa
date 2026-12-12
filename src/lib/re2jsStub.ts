/**
 * Stands in for the "re2js" package (see vite.config.ts). Firestore only calls it for the regular-expression
 * functions of its pipeline queries. If such a query is ever added, remove the alias.
 */
export const RE2JS = {
  compile(_pattern: string): { matches(value: string): boolean; test(value: string): boolean } {
    throw new Error('Regular-expression database queries are switched off in this build (vite.config.ts).');
  },
};
