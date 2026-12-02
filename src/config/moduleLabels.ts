import type { ModuleKey } from '@/config/modules';

/** Short names for the modules, for places that list what a plan includes. (The Modules screen gets its own from the server.) */
export const MODULE_LABELS: Record<ModuleKey, string> = {
  utilities: 'Utilities & meters',
  'auto-debit': 'Auto-debit',
  reminders: 'Late fees & reminders',
  maintenance: 'Maintenance',
  payouts: 'Technician payouts',
  inspections: 'Inspections',
  expenses: 'Expenses & vendors',
  levies: 'Service charges & levies',
  leasing: 'Leasing & leads',
  documents: 'Documents',
  communications: 'Communications',
  planner: 'Planner',
  reports: 'Reports & analytics',
};
