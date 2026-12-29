export enum LogType {
  CLOCK_IN = 'CLOCK_IN',
  CLOCK_OUT = 'CLOCK_OUT',
  HOURLY_LEAVE_START = 'HOURLY_LEAVE_START',
  HOURLY_LEAVE_END = 'HOURLY_LEAVE_END'
}

export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type LeaveType = 'DAILY_LEAVE' | 'HOURLY_PASS' | 'REMOTE_WORK' | 'CORRECT_LOG';

export interface LeaveRequest {
  id: string;
  employee_id: string;
  employee_name?: string;
  employees?: { name: string, national_id: string };
  type: LeaveType;
  amount: number; // For daily leave: days. For remote/hourly: stored as decimal hours or special format.
  remote_hours?: number;
  remote_minutes?: number;
  shamsi_date: string;
  description: string;
  status: RequestStatus;
  timestamp: number;
  rejection_reason?: string;
}

export interface AttendanceLog {
  id: string;
  employee_id: string;
  timestamp: number;
  type: LogType;
  shamsi_date: string;
  time: string;
  is_manual?: boolean;
  // Fix: Added employees property for joined queries where employee name is fetched alongside the log
  employees?: { name: string; national_id?: string };
}

export interface DirectMessage {
  id: string;
  employee_id: string;
  sender: 'ADMIN' | 'EMPLOYEE';
  message: string;
  shamsi_date: string;
  time: string;
  timestamp: number;
  is_read?: boolean;
  employees?: { name: string; national_id?: string };
}

export interface EmployeeData {
  id: string;
  name: string;
  nationalId: string;
  national_id?: string;
  password: string;
  logs: AttendanceLog[];
  isAdmin?: boolean;
  is_active?: boolean;
}

// Fixed: Exported CalculationResult interface to be used by utility functions
export interface CalculationResult {
  totalWorkMinutes: number;
  totalPassMinutes: number;
  totalRemoteMinutes: number;
  totalDailyLeaveDays: number;
  adjustedDutyMinutes: number;
  overtimeMinutes: number;
  deficitMinutes: number;
  formattedTotalWork: string;
  formattedOvertime: string;
  formattedDeficit: string;
}

export interface MonthPerformanceStats {
  year: number;
  month: number;
  monthName: string;
  startDate: string;
  endDate: string;
  totalWorkMinutes: number;
  totalPhysicalMinutes: number;
  totalRemoteMinutes: number;
  totalPassMinutes: number;
  dailyLeaveDays: number;
  formattedWork: string;
  formattedPhysicalWork: string;
  formattedRemote: string;
  formattedPass: string;
  hasActivity: boolean;
}

export type ScoreType = 'POSITIVE' | 'NEGATIVE';

export interface EmployeeScore {
  id: string;
  employee_id: string;
  employee_name?: string;
  national_id?: string;
  type: ScoreType;
  points: number;
  category: string;
  description: string;
  shamsi_date: string;
  time?: string;
  registered_by?: string;
  timestamp: number;
}

export interface EmployeeMonthScoresSummary {
  year: number;
  month: number;
  monthName: string;
  positivePoints: number;
  negativePoints: number;
  netPoints: number;
  positiveCount: number;
  negativeCount: number;
  totalCount: number;
  scores: EmployeeScore[];
  evaluationLabel: string;
}