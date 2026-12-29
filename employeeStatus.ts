import { supabase } from './supabaseClient';
import { EmployeeData } from './types';

export const INACTIVE_EMP_STORAGE_KEY = 'bahar_inactive_employee_ids_v1';

export const SUPABASE_EMPLOYEE_ACTIVE_SQL = `ALTER TABLE public.employees
ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;`;

export const getLocalInactiveEmployeeIds = (): string[] => {
  try {
    const raw = localStorage.getItem(INACTIVE_EMP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String);
    }
  } catch (e) {
    console.warn('Error reading local inactive employee ids:', e);
  }
  return [];
};

export const setLocalInactiveEmployeeIds = (ids: string[]) => {
  try {
    const unique = Array.from(new Set(ids.map(String)));
    localStorage.setItem(INACTIVE_EMP_STORAGE_KEY, JSON.stringify(unique));
  } catch (e) {
    console.warn('Error saving local inactive employee ids:', e);
  }
};

export const normalizeEmployeeActiveFlag = (emp: { id: string; is_active?: boolean | null }): boolean => {
  if (emp.is_active === false) return false;
  if (emp.is_active === true) return true;
  // Fallback when column does not yet exist in Supabase
  return !getLocalInactiveEmployeeIds().includes(String(emp.id));
};

export const checkEmployeesIsActiveColumn = async (): Promise<{ exists: boolean; error?: string }> => {
  try {
    const { error } = await supabase.from('employees').select('is_active').limit(1);
    if (error) {
      return { exists: false, error: error.message };
    }
    return { exists: true };
  } catch (err: any) {
    return { exists: false, error: err?.message || 'خطا در بررسی ستون وضعیت کارمند' };
  }
};

export const setEmployeeActiveStatus = async (
  employeeId: string,
  isActive: boolean
): Promise<{ savedToSupabase: boolean; missingColumn: boolean; error?: string }> => {
  // Always update local fallback immediately for instant UI responsiveness
  const currentLocal = getLocalInactiveEmployeeIds();
  if (isActive) {
    setLocalInactiveEmployeeIds(currentLocal.filter(id => id !== String(employeeId)));
  } else {
    setLocalInactiveEmployeeIds([...currentLocal, String(employeeId)]);
  }

  try {
    const { error } = await supabase
      .from('employees')
      .update({ is_active: isActive })
      .eq('id', employeeId);

    if (!error) {
      // Column exists and updated in Supabase; clear local fallback for this id so DB is single source of truth
      if (isActive) {
        setLocalInactiveEmployeeIds(getLocalInactiveEmployeeIds().filter(id => id !== String(employeeId)));
      }
      return { savedToSupabase: true, missingColumn: false };
    }

    const msg = (error.message || '').toLowerCase();
    const isMissingCol =
      msg.includes('is_active') ||
      msg.includes('column') ||
      error.code === '42703' ||
      error.code === 'PGRST204';

    return { savedToSupabase: false, missingColumn: isMissingCol, error: error.message };
  } catch (err: any) {
    return { savedToSupabase: false, missingColumn: false, error: err?.message || 'خطای شبکه' };
  }
};

export const syncLocalInactiveToSupabase = async (): Promise<{ syncedCount: number; error?: string }> => {
  const localIds = getLocalInactiveEmployeeIds();
  if (localIds.length === 0) return { syncedCount: 0 };

  try {
    const { error } = await supabase
      .from('employees')
      .update({ is_active: false })
      .in('id', localIds);

    if (error) {
      return { syncedCount: 0, error: error.message };
    }

    setLocalInactiveEmployeeIds([]);
    return { syncedCount: localIds.length };
  } catch (err: any) {
    return { syncedCount: 0, error: err?.message || 'خطای همگام‌سازی' };
  }
};

export const filterActiveEmployees = <T extends EmployeeData | { id: string; is_active?: boolean | null }>(
  list: T[]
): T[] => {
  return list.filter(emp => normalizeEmployeeActiveFlag(emp));
};
