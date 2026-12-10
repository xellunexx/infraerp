// The contract's end as one rule for every screen that shows it. Plain TypeScript, no React: node tests load it.

/** The contract's end as the contract screen shows it („СРОК НА ДОГОВОРА“ = contractView.final_deadline): the engine's end
 *  for a working-day contract (empty while unknown, never a stale typed date); for calendar days the end computed from the
 *  advance and the day terms, else the typed dates (second review 10.12.2026, C11: the card had dropped the computed end). */
export const contractEnd = (d: any): string | null => d.final_deadline ?? (d.days_unit === 'working' ? null : d.install_deadline || d.delivery_deadline || null);
