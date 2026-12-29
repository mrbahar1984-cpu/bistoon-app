import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from './supabaseClient';
import { EmployeeData, LogType, LeaveRequest, LeaveType, AttendanceLog, DirectMessage, EmployeeScore, EmployeeMonthScoresSummary } from './types';
import { getShamsiDate, getShamsiTime, getDayName, toEnglishDigits, isHoliday, jalaliToGregorian } from './jalali';
import { ShamsiDatePicker } from './ShamsiDatePicker';
import { WorkCalendar } from './WorkCalendar';
import { 
  fetchAllScores, 
  getLocalScores, 
  getEmployeeMonthScoresSummary, 
  SCORES_UPDATED_EVENT 
} from './scoringService';
import { normalizeEmployeeActiveFlag } from './employeeStatus';
import { 
  Play, Square, Coffee, Clock, Send, History, 
  LogIn, RefreshCcw, Flower2, CheckCircle, 
  Users, Wifi, WifiOff, MessageCircle, Download,
  ShieldAlert, Home, CalendarDays, FileEdit, TrendingUp, Sparkles, Filter,
  Edit2, AlertTriangle, Check, X, Plus, ChevronRight, ChevronLeft, Calendar,
  ArrowRight, Info, CheckCircle2, ChevronDown, Bell, Trash2,
  Award, ThumbsUp, ThumbsDown, Star, Trophy, ArrowUpRight, ArrowDownRight
} from 'lucide-react';

export interface RequestStatusNotification {
  id: string;
  requestId: string;
  type: LeaveType;
  status: 'APPROVED' | 'REJECTED';
  shamsi_date: string;
  description?: string;
  rejection_reason?: string;
  amount?: number;
  timestamp: number;
}

export const getRequestTypeTitle = (type: LeaveType): string => {
  switch (type) {
    case 'DAILY_LEAVE':
      return 'مرخصی روزانه';
    case 'HOURLY_PASS':
      return 'مرخصی ساعتی (پاس)';
    case 'REMOTE_WORK':
      return 'ثبت دورکاری';
    case 'CORRECT_LOG':
      return 'درخواست اصلاح تردد';
    default:
      return 'درخواست';
  }
};

// تعاریف و توابع کمکی مستقل برای جلوگیری از خطای ایمپورت در صورت قدیمی بودن فایل‌های پروژه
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

const shamsiMonthNames = [
  "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
  "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"
];

const getDaysInShamsiMonth = (year: number, month: number): number => {
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  const isLeap = [1, 5, 9, 13, 17, 22, 26, 30].includes(year % 33);
  return isLeap ? 30 : 29;
};

const parseShamsiDate = (str: string): { year: number; month: number; day: number } | null => {
  if (!str) return null;
  const clean = toEnglishDigits(str).trim();
  const parts = clean.split(/[/-]/).map(p => parseInt(p, 10));
  if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
    const year = parts[0];
    const month = Math.min(12, Math.max(1, parts[1]));
    const maxDays = getDaysInShamsiMonth(year, month);
    const day = Math.min(maxDays, Math.max(1, parts[2]));
    return { year, month, day };
  }
  return null;
};

const formatShamsiDate = (year: number, month: number, day: number): string => {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}/${m}/${d}`;
};

const getCurrentMonthRange = (referenceDateStr?: string) => {
  const today = referenceDateStr ? referenceDateStr : getShamsiDate();
  const parsed = parseShamsiDate(today) || { year: 1403, month: 1, day: 1 };
  const totalDays = getDaysInShamsiMonth(parsed.year, parsed.month);
  const startDate = formatShamsiDate(parsed.year, parsed.month, 1);
  const endDate = formatShamsiDate(parsed.year, parsed.month, totalDays);
  const monthName = shamsiMonthNames[parsed.month - 1] || '';
  return { startDate, endDate, monthName, year: parsed.year, month: parsed.month };
};

const calculateMonthPerformance = (
  logs: AttendanceLog[],
  requests: LeaveRequest[],
  year: number,
  month: number
): MonthPerformanceStats => {
  const toEn = (str: string): string => {
    if (!str) return "";
    const p = [/۰/g, /۱/g, /۲/g, /۳/g, /۴/g, /۵/g, /۶/g, /۷/g, /۸/g, /۹/g];
    let res = String(str);
    for (let i = 0; i < 10; i++) res = res.replace(p[i], i.toString());
    return res;
  };

  const totalDays = getDaysInShamsiMonth(year, month);
  const startDate = `${String(year).padStart(4, '0')}/${String(month).padStart(2, '0')}/01`;
  const endDate = `${String(year).padStart(4, '0')}/${String(month).padStart(2, '0')}/${String(totalDays).padStart(2, '0')}`;
  const startStandard = toEn(startDate);
  const endStandard = toEn(endDate);
  const monthName = shamsiMonthNames[month - 1] || '';

  const timeToMinutes = (timeStr: string) => {
    if (!timeStr) return 0;
    const parts = toEn(timeStr).split(':').map(Number);
    if (parts.length >= 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
    return 0;
  };

  // ۱. حضور فیزیکی
  const empLogs = (logs || []).filter(l => {
    const d = toEn(l.shamsi_date);
    return d >= startStandard && d <= endStandard;
  });

  const logsByDate: Record<string, AttendanceLog[]> = {};
  empLogs.forEach(l => {
    const standardDate = toEn(l.shamsi_date);
    if (!logsByDate[standardDate]) logsByDate[standardDate] = [];
    logsByDate[standardDate].push(l);
  });

  let totalWorkMinutes = 0;
  let totalPassLogMinutes = 0;

  Object.values(logsByDate).forEach(dayLogs => {
    const sorted = [...dayLogs].sort((a, b) => timeToMinutes(a.time) - timeToMinutes(b.time));

    let dayPhysicalMinutes = 0;
    let activeIn: any = null;
    sorted.forEach(l => {
      const typeStr = (l.type || '') as string;
      const typeNormalized = typeStr.toUpperCase();
      const isIn = typeNormalized === 'CLOCK_IN' || typeNormalized === 'ورود';
      const isOut = typeNormalized === 'CLOCK_OUT' || typeNormalized === 'خروج';

      if (isIn) {
        if (!activeIn) activeIn = l;
      } else if (isOut) {
        if (activeIn) {
          const diff = timeToMinutes(l.time) - timeToMinutes(activeIn.time);
          if (diff > 0) dayPhysicalMinutes += diff;
          activeIn = null;
        }
      }
    });
    totalWorkMinutes += dayPhysicalMinutes;

    let dayPassMinutes = 0;
    let activePassStart: any = null;
    sorted.forEach(l => {
      const typeStr = (l.type || '') as string;
      const typeNormalized = typeStr.toUpperCase();
      const isStart = typeNormalized === 'HOURLY_LEAVE_START' || typeNormalized === 'شروع پاس' || typeNormalized === 'پاس';
      const isEnd = typeNormalized === 'HOURLY_LEAVE_END' || typeNormalized === 'پایان پاس';

      if (isStart) {
        if (!activePassStart) activePassStart = l;
      } else if (isEnd) {
        if (activePassStart) {
          const diff = timeToMinutes(l.time) - timeToMinutes(activePassStart.time);
          if (diff > 0) dayPassMinutes += diff;
          activePassStart = null;
        }
      }
    });
    totalPassLogMinutes += dayPassMinutes;
  });

  // ۲. دورکاری تایید شده
  const approvedRemoteWorks = (requests || []).filter(r => 
    r.status === 'APPROVED' &&
    r.type === 'REMOTE_WORK' &&
    toEn(r.shamsi_date) >= startStandard &&
    toEn(r.shamsi_date) <= endStandard
  );

  let totalRemoteMinutes = 0;
  approvedRemoteWorks.forEach(r => {
    if (r.remote_hours !== undefined && r.remote_hours !== null && r.remote_minutes !== undefined && r.remote_minutes !== null) {
      totalRemoteMinutes += (r.remote_hours * 60) + r.remote_minutes;
    } else if (r.amount) {
      totalRemoteMinutes += Math.round(r.amount * 60);
    }
  });

  // ۳. پاس ساعتی تایید شده
  const personalPasses = (requests || []).filter(r => 
    r.status === 'APPROVED' &&
    r.type === 'HOURLY_PASS' &&
    toEn(r.shamsi_date) >= startStandard &&
    toEn(r.shamsi_date) <= endStandard
  );
  const totalPassReqMinutes = personalPasses.reduce((sum, r) => sum + (r.amount * 60 || 0), 0);
  const totalPassOverallMinutes = totalPassLogMinutes + totalPassReqMinutes;

  // ۴. مرخصی روزانه تایید شده
  const dailyLeaves = (requests || []).filter(r => 
    r.status === 'APPROVED' &&
    r.type === 'DAILY_LEAVE' &&
    toEn(r.shamsi_date) >= startStandard &&
    toEn(r.shamsi_date) <= endStandard
  );
  const totalDailyLeaveDays = dailyLeaves.reduce((sum, r) => sum + (r.amount || 1), 0);

  const formatMinutesToPersian = (totalMins: number): string => {
    if (!totalMins || totalMins <= 0) return '۰ ساعت';
    const h = Math.floor(totalMins / 60);
    const m = Math.round(totalMins % 60);
    return m === 0 ? `${h} ساعت` : `${h} ساعت و ${m} دقیقه`;
  };

  const totalOverallWorkMinutes = totalWorkMinutes + totalRemoteMinutes;
  const hasActivity = totalOverallWorkMinutes > 0 || totalPassOverallMinutes > 0 || totalDailyLeaveDays > 0 || empLogs.length > 0;

  return {
    year,
    month,
    monthName,
    startDate,
    endDate,
    totalWorkMinutes: totalOverallWorkMinutes,
    totalPhysicalMinutes: totalWorkMinutes,
    totalRemoteMinutes,
    totalPassMinutes: totalPassOverallMinutes,
    dailyLeaveDays: totalDailyLeaveDays,
    formattedWork: formatMinutesToPersian(totalOverallWorkMinutes),
    formattedPhysicalWork: formatMinutesToPersian(totalWorkMinutes),
    formattedRemote: formatMinutesToPersian(totalRemoteMinutes),
    formattedPass: formatMinutesToPersian(totalPassOverallMinutes),
    hasActivity
  };
};

interface Props {
  currentUser: EmployeeData | null;
  onLogin: (user: EmployeeData) => void;
}

const Dashboard: React.FC<Props> = ({ currentUser, onLogin }) => {
  const [syncing, setSyncing] = useState(false);
  const [activeTab, setActiveTab] = useState<'MAIN' | 'CALENDAR' | 'FULL_HISTORY' | 'REQUEST_STATUS' | 'MESSAGES'>('MAIN');
  const [colleagues, setColleagues] = useState<any[]>([]);
  const [successMsg, setSuccessMsg] = useState('');
  const [isRealtimeActive, setIsRealtimeActive] = useState(true);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showInstallBtn, setShowInstallBtn] = useState(false);
  
  // Direct Messages state
  const [directMessages, setDirectMessages] = useState<DirectMessage[]>([]);
  const [newMessageText, setNewMessageText] = useState('');
  const [hasUnreadMsg, setHasUnreadMsg] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  
  const [isRegister, setIsRegister] = useState(false);
  const [formData, setFormData] = useState({ name: '', nationalId: '', password: '' });

  // Separate modes for: REMOTE_WORK (ثبت دورکاری) | LEAVE (ثبت مرخصی)
  const [actionCategory, setActionCategory] = useState<'REMOTE_WORK' | 'LEAVE'>('REMOTE_WORK');
  const [leaveSubCategory, setLeaveSubCategory] = useState<'DAILY_LEAVE' | 'HOURLY_PASS'>('DAILY_LEAVE');

  // زیرتب‌های بخش تاریخچه تردد: تاریخچه ریز ترددها یا خلاصه کارکرد ماه‌های قبل
  const [historySubTab, setHistorySubTab] = useState<'DETAILED_LOGS' | 'PAST_MONTHS_SUMMARY'>('DETAILED_LOGS');
  const [selectedPastMonthKey, setSelectedPastMonthKey] = useState<string>('');
  const [historyDateFilter, setHistoryDateFilter] = useState<'ALL' | 'CURRENT_MONTH' | 'LAST_30_DAYS'>('ALL');

  // مودال اختصاصی درخواست اصلاح تردد یا ثبت تردد ثبت‌نشده (و ویرایش درخواست‌های در انتظار/رد شده)
  const [correctionModal, setCorrectionModal] = useState<{
    isOpen: boolean;
    date: string;
    type: LogType;
    hour: number;
    minute: number;
    desc: string;
    originalTime?: string;
    logId?: string;
    isEdit: boolean;
    editingRequestId?: string;
    editingFromRejected?: boolean;
  }>({
    isOpen: false,
    date: getShamsiDate(),
    type: LogType.CLOCK_IN,
    hour: 8,
    minute: 0,
    desc: '',
    originalTime: undefined,
    logId: undefined,
    isEdit: false,
    editingRequestId: undefined,
    editingFromRejected: false
  });

  // مودال ویرایش درخواست‌های دورکاری، مرخصی روزانه و پاس ساعتی (در انتظار یا رد شده)
  const [editRequestModal, setEditRequestModal] = useState<{
    isOpen: boolean;
    requestId: string;
    type: LeaveType;
    fromRejected: boolean;
    date: string;
    h: number;
    m: number;
    days: number;
    desc: string;
    passType: string;
    dailyType: string;
    startDate: string;
    endDate: string;
    passStartH: number;
    passStartM: number;
    passEndH: number;
    passEndM: number;
  }>({
    isOpen: false,
    requestId: '',
    type: 'REMOTE_WORK',
    fromRejected: false,
    date: getShamsiDate(),
    h: 4,
    m: 0,
    days: 1,
    desc: '',
    passType: 'شخصی',
    dailyType: 'استحقاقی',
    startDate: getShamsiDate(),
    endDate: getShamsiDate(),
    passStartH: 8,
    passStartM: 0,
    passEndH: 10,
    passEndM: 0
  });
  const [deletingReqId, setDeletingReqId] = useState<string | null>(null);
  const [reqFeedbackToast, setReqFeedbackToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [smartClockWarning, setSmartClockWarning] = useState<{
    isOpen: boolean;
    type: LogType;
    time: string;
    isMorningOut: boolean;
    lastLogText?: string;
  } | null>(null);

  const [reqForm, setReqForm] = useState({ 
    type: 'REMOTE_WORK' as LeaveType, 
    date: getShamsiDate(), 
    h: 4, m: 0, 
    days: 1,
    desc: '',
    passType: 'شخصی',
    dailyType: 'استحقاقی',
    startDate: getShamsiDate(),
    endDate: getShamsiDate(),
    passStartH: 8,
    passStartM: 0,
    passEndH: 10,
    passEndM: 0
  });
  const [myRequests, setMyRequests] = useState<LeaveRequest[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'REMOTE_WORK' | 'LEAVE' | 'CORRECT_LOG'>('ALL');
  const [statusNotifications, setStatusNotifications] = useState<RequestStatusNotification[]>([]);
  const [hasUnreadRequestUpdate, setHasUnreadRequestUpdate] = useState(false);
  const myRequestsRef = useRef<LeaveRequest[]>([]);

  useEffect(() => {
    myRequestsRef.current = myRequests;
  }, [myRequests]);

  // وضعیت امتیازات ارزشیابی کارمند ثبت شده توسط مدیر
  const [allScores, setAllScores] = useState<EmployeeScore[]>(() => getLocalScores());
  const [showScoreModal, setShowScoreModal] = useState<boolean>(false);

  // همگام‌سازی بلادرنگ امتیازات هنگام تغییر توسط مدیر سیستم
  useEffect(() => {
    fetchAllScores().then(s => setAllScores(s));

    const handleScoresChange = (e: any) => {
      if (e?.detail && Array.isArray(e.detail)) {
        setAllScores(e.detail);
      } else {
        setAllScores(getLocalScores());
      }
    };

    window.addEventListener(SCORES_UPDATED_EVENT, handleScoresChange);
    window.addEventListener('storage', handleScoresChange);

    return () => {
      window.removeEventListener(SCORES_UPDATED_EVENT, handleScoresChange);
      window.removeEventListener('storage', handleScoresChange);
    };
  }, []);

  // محاسبه خلاصه امتیازات مثبت و منفی ماه جاری کاربر
  const currentMonthScores = useMemo<EmployeeMonthScoresSummary>(() => {
    if (!currentUser) {
      return {
        year: 1403,
        month: 1,
        monthName: 'فروردین',
        positivePoints: 0,
        negativePoints: 0,
        netPoints: 0,
        positiveCount: 0,
        negativeCount: 0,
        totalCount: 0,
        scores: [],
        evaluationLabel: 'بدون امتیاز'
      };
    }
    const today = getShamsiDate();
    const parsed = parseShamsiDate(today) || { year: 1403, month: 7, day: 1 };
    return getEmployeeMonthScoresSummary(allScores, currentUser.id, parsed.year, parsed.month);
  }, [allScores, currentUser]);

  // آمار عملکرد ماه جاری کاربر (استفاده از موتور محاسباتی واحد)
  const currentMonthStats = useMemo(() => {
    if (!currentUser) {
      return {
        year: 1403,
        month: 7,
        monthName: '',
        startDate: '',
        endDate: '',
        totalWorkMinutes: 0,
        totalPhysicalMinutes: 0,
        totalRemoteMinutes: 0,
        totalPassMinutes: 0,
        dailyLeaveDays: 0,
        formattedWork: '۰ ساعت',
        formattedPhysicalWork: '۰ ساعت',
        formattedRemote: '۰ ساعت',
        formattedPass: '۰ ساعت',
        hasActivity: false
      };
    }

    const today = getShamsiDate();
    const parsed = parseShamsiDate(today) || { year: 1403, month: 7, day: 1 };
    return calculateMonthPerformance(currentUser.logs || [], myRequests || [], parsed.year, parsed.month);
  }, [currentUser?.logs, myRequests]);

  // آمار خلاصه عملکرد ماه‌های گذشته (انتقال خودکار بعد از پایان هر ماه)
  const pastMonthsStats = useMemo(() => {
    if (!currentUser) return [];
    const today = getShamsiDate();
    const parsed = parseShamsiDate(today) || { year: 1403, month: 7, day: 1 };
    const currentYear = parsed.year;
    const currentMonth = parsed.month;

    const list: MonthPerformanceStats[] = [];

    // ۱. ماه‌های قبلی سال جاری
    for (let m = currentMonth - 1; m >= 1; m--) {
      list.push(calculateMonthPerformance(currentUser.logs || [], myRequests || [], currentYear, m));
    }

    // ۲. ماه‌های سال قبل (در صورت وجود تردد یا به صورت آرشیو سالانه)
    const hasLastYearData = (currentUser.logs || []).some(l => {
      const p = parseShamsiDate(l.shamsi_date);
      return p && p.year === currentYear - 1;
    });

    if (hasLastYearData || currentMonth <= 3) {
      for (let m = 12; m >= 1; m--) {
        const stats = calculateMonthPerformance(currentUser.logs || [], myRequests || [], currentYear - 1, m);
        if (stats.hasActivity || hasLastYearData) {
          list.push(stats);
        }
      }
    }

    return list;
  }, [currentUser?.logs, myRequests]);

  // ماه انتخاب‌شده برای نمایش خلاصه عملکرد ماه قبل
  const activePastMonthStats = useMemo(() => {
    if (pastMonthsStats.length === 0) return null;
    if (selectedPastMonthKey) {
      const found = pastMonthsStats.find(s => `${s.year}-${s.month}` === selectedPastMonthKey);
      if (found) return found;
    }
    return pastMonthsStats[0];
  }, [pastMonthsStats, selectedPastMonthKey]);

  const incompleteAttendances = useMemo(() => {
    if (!currentUser || !currentUser.logs) return [];
    
    const today = toEnglishDigits(getShamsiDate());
    const logsByDate: Record<string, AttendanceLog[]> = {};
    
    // Group all logs except today
    currentUser.logs.forEach(log => {
      const date = toEnglishDigits(log.shamsi_date);
      if (date === today) return; // Skip today!
      if (!logsByDate[date]) logsByDate[date] = [];
      logsByDate[date].push(log);
    });

    const listWithIssues: { date: string; issues: string[] }[] = [];
    
    // Check each date
    Object.entries(logsByDate).forEach(([date, dayLogs]) => {
      // Sort chronologically
      const sorted = [...dayLogs].sort((a, b) => {
        const timeToMinutes = (timeStr: string) => {
          if (!timeStr) return 0;
          const parts = toEnglishDigits(timeStr).trim().split(':').map(Number);
          if (parts.length >= 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
          return 0;
        };
        const timeSecA = timeToMinutes(a.time);
        const timeSecB = timeToMinutes(b.time);
        if (timeSecA !== timeSecB) return timeSecA - timeSecB;
        return a.timestamp - b.timestamp;
      });

      const dayIssues: string[] = [];
      let activeIn: any = null;
      let consecutiveIns = 0;
      let consecutiveOuts = 0;
      
      sorted.forEach((l) => {
        const typeStr = l.type as string;
        const isIn = typeStr === LogType.CLOCK_IN || typeStr === 'CLOCK_IN' || typeStr === 'ورود';
        const isOut = typeStr === LogType.CLOCK_OUT || typeStr === 'CLOCK_OUT' || typeStr === 'خروج';
        
        if (isIn) {
          if (activeIn) {
            consecutiveIns++;
          }
          activeIn = l;
        } else if (isOut) {
          if (!activeIn) {
            consecutiveOuts++;
          }
          activeIn = null;
        }
      });

      if (activeIn) {
        dayIssues.push("خروج ثبت نشده است");
      }
      if (consecutiveIns > 0) {
        dayIssues.push("ورود مکرر بدون خروج ثبت شده است");
      }
      if (consecutiveOuts > 0) {
        dayIssues.push("ورود ثبت نشده است");
      }

      // Pass check
      let activePassStart: any = null;
      let consecutivePassStarts = 0;
      let consecutivePassEnds = 0;

      sorted.forEach((l) => {
        const typeStr = l.type as string;
        const isStart = typeStr === LogType.HOURLY_LEAVE_START || typeStr === 'HOURLY_LEAVE_START' || typeStr === 'شروع پاس' || typeStr === 'پاس';
        const isEnd = typeStr === LogType.HOURLY_LEAVE_END || typeStr === 'HOURLY_LEAVE_END' || typeStr === 'پایان پاس';
        
        if (isStart) {
          if (activePassStart) {
            consecutivePassStarts++;
          }
          activePassStart = l;
        } else if (isEnd) {
          if (!activePassStart) {
            consecutivePassEnds++;
          }
          activePassStart = null;
        }
      });

      if (activePassStart) {
        dayIssues.push("پایان پاس ساعتی ثبت نشده است");
      }
      if (consecutivePassStarts > 0) {
        dayIssues.push("شروع پاس ساعتی مکرر ثبت شده است");
      }
      if (consecutivePassEnds > 0) {
        dayIssues.push("شروع پاس ساعتی ثبت نشده است (یا پایان بدون شروع)");
      }

      if (dayIssues.length > 0) {
        listWithIssues.push({
          date,
          issues: dayIssues
        });
      }
    });

    return listWithIssues.sort((a, b) => b.date.localeCompare(a.date));
  }, [currentUser?.logs]);

  // مدیریت هوشمند نصب PWA
  useEffect(() => {
    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setShowInstallBtn(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // بررسی اینکه آیا همین الان در حالت نصب شده است یا خیر
    if (window.matchMedia('(display-mode: standalone)').matches) {
      setShowInstallBtn(false);
    }

    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) {
      alert('مرورگر شما در حال حاضر اجازه نصب مستقیم را نمی‌دهد. لطفاً از تنظیمات مرورگر گزینه Add to Home Screen را بزنید.');
      return;
    }
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setShowInstallBtn(false);
      setDeferredPrompt(null);
    }
  };

  const fetchDirectMessages = useCallback(async () => {
    if (!currentUser) return;
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    try {
      await supabase.from('direct_messages').delete().lt('timestamp', cutoff);
    } catch (e) {
      console.warn("Notice: Old message purge step fallback:", e);
    }

    const { data } = await supabase
      .from('direct_messages')
      .select('*')
      .eq('employee_id', currentUser.id)
      .gte('timestamp', cutoff)
      .order('timestamp', { ascending: true });

    if (data) {
      setDirectMessages(data as DirectMessage[]);
      const unread = data.some(m => m.sender === 'ADMIN' && !m.is_read);
      setHasUnreadMsg(unread);
    }
  }, [currentUser?.id]);

  const fetchColleagues = async () => {
    const today = toEnglishDigits(getShamsiDate());
    let emps: any[] | null = null;
    const withActive = await supabase.from('employees').select('id, name, is_active');
    if (withActive.error) {
      const fallback = await supabase.from('employees').select('id, name');
      emps = fallback.data;
    } else {
      emps = withActive.data;
    }
    const { data: logs } = await supabase.from('attendance_logs').select('*').eq('shamsi_date', today);
    
    if (emps && logs) {
      const activeEmps = emps.filter(e => normalizeEmployeeActiveFlag(e));
      const mapped = activeEmps.map(e => {
        const eLogs = logs.filter(l => l.employee_id === e.id).sort((a,b) => b.timestamp - a.timestamp);
        const last = eLogs[0];
        
        const typeLabels: Record<string, string> = {
          [LogType.CLOCK_IN]: 'ورود',
          [LogType.CLOCK_OUT]: 'خروج',
          [LogType.HOURLY_LEAVE_START]: 'شروع پاس',
          [LogType.HOURLY_LEAVE_END]: 'پایان پاس'
        };

        const eventLabel = last ? typeLabels[last.type] : 'ثبت نشده';
        // منطق نقطه: اگر آخرین تردد ورود یا پایان پاس باشد یعنی داخل است
        const isPresent = last ? (last.type === LogType.CLOCK_IN || last.type === LogType.HOURLY_LEAVE_END) : false;

        return {
          id: e.id,
          name: e.name,
          event: eventLabel,
          time: last ? last.time : '--:--',
          isPresent
        };
      });
      setColleagues(mapped);
    }
  };

  const dedupeRequestsById = (list: LeaveRequest[]): LeaveRequest[] => {
    const seen = new Set<string>();
    const out: LeaveRequest[] = [];
    for (const item of list) {
      if (item.id && seen.has(item.id)) continue;
      if (item.id) seen.add(item.id);
      out.push(item);
    }
    return out;
  };

  const loadDataSilent = useCallback(async () => {
    if (!currentUser) return;
    const { data: reqs } = await supabase.from('leave_requests').select('*').eq('employee_id', currentUser.id).order('timestamp', { ascending: false });
    if (reqs) setMyRequests(dedupeRequestsById(reqs));
    const { data: logs } = await supabase.from('attendance_logs').select('*').eq('employee_id', currentUser.id).order('timestamp', { ascending: false });
    if (logs) onLogin({ ...currentUser, logs });
    fetchColleagues();
    fetchAllScores().then(fresh => setAllScores(fresh));
  }, [currentUser, onLogin]);

  const loadData = useCallback(async () => {
    if (!currentUser) return;
    setSyncing(true);
    const { data: logs } = await supabase.from('attendance_logs').select('*').eq('employee_id', currentUser.id).order('timestamp', { ascending: false });
    const { data: reqs } = await supabase.from('leave_requests').select('*').eq('employee_id', currentUser.id).order('timestamp', { ascending: false });
    if (logs) onLogin({ ...currentUser, logs });
    if (reqs) setMyRequests(dedupeRequestsById(reqs));
    fetchColleagues();
    fetchDirectMessages();
    const freshScores = await fetchAllScores();
    setAllScores(freshScores);
    setSyncing(false);
  }, [currentUser, onLogin, fetchDirectMessages]);

  const playNotificationSound = useCallback((status: 'APPROVED' | 'REJECTED') => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (status === 'APPROVED') {
        // نغمه دلنشین دوتایی جهت تایید
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.08);
        osc.frequency.setValueAtTime(783.99, now + 0.16);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
        osc.start(now);
        osc.stop(now + 0.45);
      } else {
        // نغمه آرام جهت اطلاع‌رسانی عدم تایید
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.setValueAtTime(349.23, now + 0.12);
        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
        osc.start(now);
        osc.stop(now + 0.45);
      }
    } catch {
      // صرف‌نظر از محدودیت‌های صوتی مرورگر
    }
  }, []);

  const dismissNotification = useCallback((id: string) => {
    setStatusNotifications(prev => prev.filter(n => n.id !== id));
  }, []);

  const addStatusNotification = useCallback((notif: RequestStatusNotification) => {
    setStatusNotifications(prev => [notif, ...prev.filter(n => n.requestId !== notif.requestId).slice(0, 3)]);
    setTimeout(() => {
      dismissNotification(notif.id);
    }, 8000);
  }, [dismissNotification]);

  useEffect(() => {
    if (!currentUser) return;

    fetchDirectMessages();

    const handleLeaveRequestRealtime = (payload: any) => {
      const { eventType, new: newReq, old: oldReq } = payload;
      if (!newReq || (newReq.employee_id && newReq.employee_id !== currentUser.id)) return;

      if (eventType === 'UPDATE') {
        // بروزرسانی بلافاصله وضعیت درخواست در استیت محلی
        setMyRequests(prev => {
          const idx = prev.findIndex(r => r.id === newReq.id);
          if (idx !== -1) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...newReq };
            return next;
          }
          return [newReq as LeaveRequest, ...prev];
        });

        // بررسی اینکه آیا وضعیت تایید یا رد شده و وضعیت تغییر کرده است
        if (newReq.status === 'APPROVED' || newReq.status === 'REJECTED') {
          const prevItem = myRequestsRef.current.find(r => r.id === newReq.id);
          if (!prevItem || prevItem.status !== newReq.status) {
            let reason = newReq.rejection_reason;
            if (!reason && newReq.description) {
              const match = newReq.description.match(/\[علت رد:\s*([^\]]+)\]/);
              if (match) reason = match[1];
            }

            const notif: RequestStatusNotification = {
              id: `${newReq.id}-${Date.now()}`,
              requestId: newReq.id,
              type: newReq.type,
              status: newReq.status,
              shamsi_date: newReq.shamsi_date,
              description: newReq.description,
              rejection_reason: reason,
              amount: newReq.amount,
              timestamp: Date.now()
            };

            addStatusNotification(notif);
            setHasUnreadRequestUpdate(true);
            playNotificationSound(newReq.status);

            // اگر درخواست اصلاح تردد بود و تایید شد، تردد جدید ثبت شده و کارکرد باید دوباره محاسبه شود
            if (newReq.type === 'CORRECT_LOG' && newReq.status === 'APPROVED') {
              loadDataSilent();
            }
          }
        }
      } else if (eventType === 'INSERT') {
        setMyRequests(prev => {
          if (prev.some(r => r.id === newReq.id)) return prev;
          return [newReq as LeaveRequest, ...prev];
        });
      } else if (eventType === 'DELETE' && oldReq) {
        setMyRequests(prev => prev.filter(r => r.id !== oldReq.id));
      }
    };

    const channel = supabase
      .channel(`emp-sync-${currentUser.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance_logs' }, () => {
        fetchColleagues();
        loadDataSilent();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages', filter: `employee_id=eq.${currentUser.id}` }, () => fetchDirectMessages())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'leave_requests', filter: `employee_id=eq.${currentUser.id}` }, handleLeaveRequestRealtime)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_scores' }, async () => {
        const freshScores = await fetchAllScores();
        setAllScores(freshScores);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employees' }, () => {
        fetchColleagues();
      })
      .subscribe((status) => {
        setIsRealtimeActive(status === 'SUBSCRIBED');
      });

    const interval = setInterval(() => {
      loadDataSilent();
      fetchDirectMessages();
    }, 30000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(interval);
    };
  }, [currentUser?.id, fetchDirectMessages, addStatusNotification, playNotificationSound, loadDataSilent]);

  useEffect(() => { if (currentUser) loadData(); }, [currentUser?.id]);

  const addLog = async (type: LogType, skipSmartCheck: boolean = false) => {
    if (syncing) {
      alert('درخواست شما در حال پردازش است، لطفاً منتظر پاسخ سرور بمانید.');
      return;
    }

    const nowDate = new Date();
    const today = toEnglishDigits(getShamsiDate(nowDate));
    const time = getShamsiTime(nowDate);
    const now = nowDate.getTime();
    const currentHour = nowDate.getHours();

    // Check duplicate insertion attempt within 60 seconds or same minute
    const isDuplicate = currentUser?.logs?.some(l => {
      const logDate = toEnglishDigits(l.shamsi_date);
      const isSameType = l.type === type;
      const isSameDate = logDate === today;
      const isSameTime = l.time === time;
      const isRecent = Math.abs(now - (l.timestamp || 0)) < 60000;
      return isSameType && isSameDate && (isSameTime || isRecent);
    });

    if (isDuplicate) {
      alert('این تردد اخیراً ثبت شده است. برای جلوگیری از ثبت تکراری، لطفاً منتظر پاسخ سرور بمانید یا ۱ دقیقه بعد مجدداً تلاش کنید.');
      return;
    }

    // کنترل هوشمند ورود در ساعات عصر/شب و خروج در ساعات ابتدایی صبح
    if (!skipSmartCheck) {
      const isMorningOut = type === LogType.CLOCK_OUT && currentHour >= 4 && currentHour < 12;
      const isEveningIn = type === LogType.CLOCK_IN && currentHour >= 15 && currentHour <= 23;
      if (isMorningOut || isEveningIn) {
        const todayLogs = (currentUser?.logs || [])
          .filter(l => toEnglishDigits(l.shamsi_date) === today)
          .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        const lastLog = todayLogs[0];
        const typeNames: Record<string, string> = {
          [LogType.CLOCK_IN]: 'ورود',
          [LogType.CLOCK_OUT]: 'خروج',
          [LogType.HOURLY_LEAVE_START]: 'شروع پاس',
          [LogType.HOURLY_LEAVE_END]: 'پایان پاس'
        };
        const lastLogText = lastLog
          ? `آخرین ثبت امروز شما: ${typeNames[lastLog.type] || lastLog.type} در ساعت ${lastLog.time}`
          : 'هنوز هیچ ترددی برای امروز شما ثبت نشده است.';

        setSmartClockWarning({
          isOpen: true,
          type,
          time,
          isMorningOut,
          lastLogText
        });
        return;
      }
    }

    setSyncing(true);
    const { error } = await supabase.from('attendance_logs').insert([{
      employee_id: currentUser?.id,
      type,
      shamsi_date: today,
      time: time,
      timestamp: now
    }]);

    if (!error) {
      await loadData();
    } else {
      alert('خطا در ثبت تردد: ' + error.message);
    }
    setSyncing(false);
  };

  // آماده‌سازی سطرهای ریز تردد: یک سطر به ازای هر تاریخ (به همراه وضعیت‌ها و دکمه‌های ثبت/ویرایش)
  const detailedDayRows = useMemo(() => {
    if (!currentUser) return [];

    const timeToMinutes = (timeStr: string) => {
      if (!timeStr) return 0;
      const parts = toEnglishDigits(timeStr).trim().split(':').map(Number);
      if (parts.length >= 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
      return 0;
    };

    // ۱. استخراج تمام تاریخ‌های متمایز لاگ‌ها و درخواست‌های اصلاح تردد
    const dateSet = new Set<string>();
    (currentUser.logs || []).forEach(l => {
      if (l.shamsi_date) dateSet.add(toEnglishDigits(l.shamsi_date));
    });
    (myRequests || []).forEach(r => {
      if (r.type === 'CORRECT_LOG' && r.shamsi_date) {
        dateSet.add(toEnglishDigits(r.shamsi_date));
      }
    });

    let allDates = Array.from(dateSet).sort((a, b) => b.localeCompare(a));

    // اعمال فیلتر تاریخ در صورت انتخاب کاربر
    if (historyDateFilter === 'CURRENT_MONTH') {
      const { startDate, endDate } = getCurrentMonthRange();
      const s = toEnglishDigits(startDate);
      const e = toEnglishDigits(endDate);
      allDates = allDates.filter(d => d >= s && d <= e);
    } else if (historyDateFilter === 'LAST_30_DAYS') {
      allDates = allDates.slice(0, 30);
    }

    return allDates.map(date => {
      const p = parseShamsiDate(date);
      let dayName = '';
      let isFriday = false;
      if (p) {
        try {
          const g = jalaliToGregorian(p.year, p.month, p.day);
          const dateObj = new Date(g.gy, g.gm - 1, g.gd, 12, 0, 0);
          dayName = getDayName(dateObj);
          isFriday = dateObj.getDay() === 5;
        } catch (e) {
          dayName = '';
        }
      }

      // لاگ‌های موجود در این تاریخ به ترتیب ساعت
      const dayLogs = (currentUser.logs || [])
        .filter(l => toEnglishDigits(l.shamsi_date) === date)
        .sort((a, b) => timeToMinutes(a.time) - timeToMinutes(b.time));

      // درخواست‌های اصلاح تردد برای این تاریخ
      const dayReqs = (myRequests || []).filter(r => 
        r.type === 'CORRECT_LOG' && toEnglishDigits(r.shamsi_date) === date
      );

      // استخراج اطلاعات هر درخواست
      const parsedReqs = dayReqs.map(r => {
        const typeMatch = (r.description || '').match(/\[CORRECT_LOG:type=([^:]+):time=([^\]]+)\]/);
        const logIdMatch = (r.description || '').match(/\[logId=([^\]]+)\]/);
        const origTimeMatch = (r.description || '').match(/\[origTime=([^\]]+)\]/);
        const rejectReasonMatch = (r.description || '').match(/\[علت رد:\s*([^\]]+)\]/);

        return {
          request: r,
          type: typeMatch ? typeMatch[1] : '',
          time: typeMatch ? typeMatch[2] : '',
          logId: logIdMatch ? logIdMatch[1] : '',
          origTime: origTimeMatch ? origTimeMatch[1] : '',
          status: r.status,
          rejectionReason: r.rejection_reason || (rejectReasonMatch ? rejectReasonMatch[1] : '')
        };
      });

      // انتساب وضعیت‌ها به لاگ‌های موجود
      const matchedReqIds = new Set<string>();

      const processedLogs = dayLogs.map(log => {
        let match = parsedReqs.find(pr => pr.logId && pr.logId === log.id && !matchedReqIds.has(pr.request.id));
        if (!match) {
          match = parsedReqs.find(pr => 
            pr.type === log.type && 
            (pr.origTime === log.time || (!pr.origTime && !pr.logId)) && 
            !matchedReqIds.has(pr.request.id)
          );
        }

        if (match) {
          matchedReqIds.add(match.request.id);
        }

        return {
          id: log.id,
          type: log.type,
          time: log.time,
          is_manual: log.is_manual,
          requestStatus: match ? match.status : undefined,
          requestedTime: match ? match.time : undefined,
          rejectionReason: match ? match.rejectionReason : undefined,
          matchingRequest: match ? match.request : undefined
        };
      });

      // بررسی ترددهای ثبت‌نشده (Unrecorded)
      const unrecordedList: Array<{
        type: LogType;
        label: string;
        requestStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
        requestedTime?: string;
        rejectionReason?: string;
        matchingRequest?: LeaveRequest;
      }> = [];

      let hasIn = false;
      let hasOut = false;
      let hasPassStart = false;
      let hasPassEnd = false;

      processedLogs.forEach(l => {
        const t = (l.type || '') as string;
        if (t === LogType.CLOCK_IN || t === 'CLOCK_IN' || t === 'ورود') hasIn = true;
        if (t === LogType.CLOCK_OUT || t === 'CLOCK_OUT' || t === 'خروج') hasOut = true;
        if (t === LogType.HOURLY_LEAVE_START || t === 'HOURLY_LEAVE_START' || t === 'شروع پاس') hasPassStart = true;
        if (t === LogType.HOURLY_LEAVE_END || t === 'HOURLY_LEAVE_END' || t === 'پایان پاس') hasPassEnd = true;
      });

      // اگر ورود دارد ولی خروج ندارد، خروج ثبت نشده است
      if (hasIn && !hasOut) {
        const outReq = parsedReqs.find(pr => (pr.type === LogType.CLOCK_OUT || pr.type === 'CLOCK_OUT') && !matchedReqIds.has(pr.request.id));
        if (outReq) matchedReqIds.add(outReq.request.id);
        unrecordedList.push({
          type: LogType.CLOCK_OUT,
          label: 'خروج',
          requestStatus: outReq ? outReq.status : undefined,
          requestedTime: outReq ? outReq.time : undefined,
          rejectionReason: outReq ? outReq.rejectionReason : undefined,
          matchingRequest: outReq ? outReq.request : undefined
        });
      }

      // اگر خروج دارد ولی ورود ندارد، ورود ثبت نشده است
      if (hasOut && !hasIn) {
        const inReq = parsedReqs.find(pr => (pr.type === LogType.CLOCK_IN || pr.type === 'CLOCK_IN') && !matchedReqIds.has(pr.request.id));
        if (inReq) matchedReqIds.add(inReq.request.id);
        unrecordedList.push({
          type: LogType.CLOCK_IN,
          label: 'ورود',
          requestStatus: inReq ? inReq.status : undefined,
          requestedTime: inReq ? inReq.time : undefined,
          rejectionReason: inReq ? inReq.rejectionReason : undefined,
          matchingRequest: inReq ? inReq.request : undefined
        });
      }

      // اگر شروع پاس دارد ولی پایان ندارد
      if (hasPassStart && !hasPassEnd) {
        const passEndReq = parsedReqs.find(pr => (pr.type === LogType.HOURLY_LEAVE_END || pr.type === 'HOURLY_LEAVE_END') && !matchedReqIds.has(pr.request.id));
        if (passEndReq) matchedReqIds.add(passEndReq.request.id);
        unrecordedList.push({
          type: LogType.HOURLY_LEAVE_END,
          label: 'پایان پاس',
          requestStatus: passEndReq ? passEndReq.status : undefined,
          requestedTime: passEndReq ? passEndReq.time : undefined,
          rejectionReason: passEndReq ? passEndReq.rejectionReason : undefined,
          matchingRequest: passEndReq ? passEndReq.request : undefined
        });
      }

      // اگر پایان پاس دارد ولی شروع پاس ندارد
      if (hasPassEnd && !hasPassStart) {
        const passStartReq = parsedReqs.find(pr => (pr.type === LogType.HOURLY_LEAVE_START || pr.type === 'HOURLY_LEAVE_START') && !matchedReqIds.has(pr.request.id));
        if (passStartReq) matchedReqIds.add(passStartReq.request.id);
        unrecordedList.push({
          type: LogType.HOURLY_LEAVE_START,
          label: 'شروع پاس',
          requestStatus: passStartReq ? passStartReq.status : undefined,
          requestedTime: passStartReq ? passStartReq.time : undefined,
          rejectionReason: passStartReq ? passStartReq.rejectionReason : undefined,
          matchingRequest: passStartReq ? passStartReq.request : undefined
        });
      }

      // سایر درخواست‌های اصلاح ثبت‌شده در این روز که هنوز منتسب نشده‌اند
      parsedReqs.forEach(pr => {
        if (!matchedReqIds.has(pr.request.id)) {
          matchedReqIds.add(pr.request.id);
          const typeLabels: Record<string, string> = {
            'CLOCK_IN': 'ورود',
            'CLOCK_OUT': 'خروج',
            'HOURLY_LEAVE_START': 'شروع پاس',
            'HOURLY_LEAVE_END': 'پایان پاس'
          };
          unrecordedList.push({
            type: pr.type as LogType,
            label: typeLabels[pr.type] || pr.type,
            requestStatus: pr.status,
            requestedTime: pr.time,
            rejectionReason: pr.rejectionReason,
            matchingRequest: pr.request
          });
        }
      });

      // محاسبه کارکرد آن روز
      let dayPhysicalMinutes = 0;
      let activeIn: any = null;
      dayLogs.forEach(l => {
        const typeStr = (l.type || '') as string;
        const typeNormalized = typeStr.toUpperCase();
        const isIn = typeNormalized === 'CLOCK_IN' || typeNormalized === 'ورود';
        const isOut = typeNormalized === 'CLOCK_OUT' || typeNormalized === 'خروج';

        if (isIn) {
          if (!activeIn) activeIn = l;
        } else if (isOut) {
          if (activeIn) {
            const diff = timeToMinutes(l.time) - timeToMinutes(activeIn.time);
            if (diff > 0) dayPhysicalMinutes += diff;
            activeIn = null;
          }
        }
      });

      let dayPassMinutes = 0;
      let activePassStart: any = null;
      dayLogs.forEach(l => {
        const typeStr = (l.type || '') as string;
        const typeNormalized = typeStr.toUpperCase();
        const isStart = typeNormalized === 'HOURLY_LEAVE_START' || typeNormalized === 'شروع پاس';
        const isEnd = typeNormalized === 'HOURLY_LEAVE_END' || typeNormalized === 'پایان پاس';

        if (isStart) {
          if (!activePassStart) activePassStart = l;
        } else if (isEnd) {
          if (activePassStart) {
            const diff = timeToMinutes(l.time) - timeToMinutes(activePassStart.time);
            if (diff > 0) dayPassMinutes += diff;
            activePassStart = null;
          }
        }
      });

      const netDayMinutes = Math.max(0, dayPhysicalMinutes - dayPassMinutes);
      let dayWorkFormatted = '---';
      if (netDayMinutes > 0) {
        const h = Math.floor(netDayMinutes / 60);
        const m = Math.round(netDayMinutes % 60);
        dayWorkFormatted = m === 0 ? `${h} ساعت` : `${h} ساعت و ${m} دقیقه`;
      }

      const hasIncompleteIssue = (hasIn && !hasOut) || (hasOut && !hasIn) || (hasPassStart && !hasPassEnd);

      return {
        date,
        dayName,
        isFriday,
        logs: processedLogs,
        unrecorded: unrecordedList,
        dayWorkFormatted,
        hasIncompleteIssue
      };
    });
  }, [currentUser?.logs, myRequests, historyDateFilter]);

  const showReqFeedback = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setReqFeedbackToast({ text, type });
    setTimeout(() => {
      setReqFeedbackToast(prev => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const openEditCorrection = (log: { id?: string; type: LogType; time: string }, date?: string) => {
    const targetDate = date || (log as any).shamsi_date || getShamsiDate();
    const parts = (log.time || '08:00').split(':').map(Number);
    setCorrectionModal({
      isOpen: true,
      date: targetDate,
      type: log.type,
      hour: isNaN(parts[0]) ? 8 : parts[0],
      minute: isNaN(parts[1]) ? 0 : parts[1],
      desc: '',
      originalTime: log.time,
      logId: log.id,
      isEdit: true,
      editingRequestId: undefined,
      editingFromRejected: false
    });
  };

  const openNewCorrectionForDate = (date: string, defaultType: LogType = LogType.CLOCK_IN) => {
    const defaultH = defaultType === LogType.CLOCK_OUT ? 17 : defaultType === LogType.HOURLY_LEAVE_START ? 10 : defaultType === LogType.HOURLY_LEAVE_END ? 12 : 8;
    setCorrectionModal({
      isOpen: true,
      date: date,
      type: defaultType,
      hour: defaultH,
      minute: 0,
      desc: '',
      originalTime: undefined,
      logId: undefined,
      isEdit: false,
      editingRequestId: undefined,
      editingFromRejected: false
    });
  };

  // باز کردن مودال ویرایش برای یک درخواست اصلاح تردد در انتظار یا رد شده
  const openEditCorrectionRequest = (req: LeaveRequest) => {
    if (req.status === 'APPROVED') return;
    const rawDesc = req.description || '';
    const typeMatch = rawDesc.match(/\[CORRECT_LOG:type=([^:]+):time=([^\]]+)\]/);
    const logIdMatch = rawDesc.match(/\[logId=([^\]]+)\]/);
    const origTimeMatch = rawDesc.match(/\[origTime=([^\]]+)\]/);
    const reasonMatch = rawDesc.match(/\|\s*علت:\s*([^\[]+)/);

    const parsedType = (typeMatch ? typeMatch[1] : LogType.CLOCK_IN) as LogType;
    const timeStr = typeMatch ? typeMatch[2] : '08:00';
    const [hh, mm] = timeStr.split(':').map(Number);

    setCorrectionModal({
      isOpen: true,
      date: toEnglishDigits(req.shamsi_date || getShamsiDate()),
      type: parsedType,
      hour: isNaN(hh) ? 8 : hh,
      minute: isNaN(mm) ? 0 : mm,
      desc: reasonMatch ? reasonMatch[1].trim() : '',
      originalTime: origTimeMatch ? origTimeMatch[1] : undefined,
      logId: logIdMatch ? logIdMatch[1] : undefined,
      isEdit: Boolean(origTimeMatch?.[1] || logIdMatch?.[1]),
      editingRequestId: req.id,
      editingFromRejected: req.status === 'REJECTED'
    });
  };

  // باز کردن مودال ویرایش برای درخواست‌های دورکاری، پاس ساعتی یا مرخصی روزانه
  const openEditGeneralRequest = (req: LeaveRequest) => {
    if (req.status === 'APPROVED') return;
    if (req.type === 'CORRECT_LOG') {
      openEditCorrectionRequest(req);
      return;
    }

    const rawDesc = (req.description || '').replace(/\s*\[علت رد:[^\]]*\]\s*/g, '').trim();
    const baseState = {
      isOpen: true,
      requestId: req.id,
      type: req.type,
      fromRejected: req.status === 'REJECTED',
      date: toEnglishDigits(req.shamsi_date || getShamsiDate()),
      h: 4,
      m: 0,
      days: 1,
      desc: '',
      passType: 'شخصی',
      dailyType: 'استحقاقی',
      startDate: toEnglishDigits(req.shamsi_date || getShamsiDate()),
      endDate: toEnglishDigits(req.shamsi_date || getShamsiDate()),
      passStartH: 8,
      passStartM: 0,
      passEndH: 10,
      passEndM: 0
    };

    if (req.type === 'REMOTE_WORK') {
      const h = req.remote_hours !== undefined && req.remote_hours !== null
        ? Number(req.remote_hours)
        : Math.floor(Number(req.amount) || 0);
      const m = req.remote_minutes !== undefined && req.remote_minutes !== null
        ? Number(req.remote_minutes)
        : Math.round(((Number(req.amount) || 0) - Math.floor(Number(req.amount) || 0)) * 60);
      setEditRequestModal({
        ...baseState,
        h: Math.max(0, isNaN(h) ? 0 : h),
        m: Math.max(0, Math.min(59, isNaN(m) ? 0 : m)),
        desc: rawDesc
      });
    } else if (req.type === 'HOURLY_PASS') {
      const typeMatch = rawDesc.match(/\[پاس\s+([^\]]+)\]/);
      const timeMatch = rawDesc.match(/از ساعت\s*(\d{1,2}):(\d{1,2})\s*تا\s*(\d{1,2}):(\d{1,2})/);
      const pipeIdx = rawDesc.indexOf('|');
      const note = pipeIdx !== -1 ? rawDesc.slice(pipeIdx + 1).trim() : '';
      setEditRequestModal({
        ...baseState,
        passType: typeMatch ? typeMatch[1].trim() : 'شخصی',
        passStartH: timeMatch ? parseInt(timeMatch[1], 10) : 8,
        passStartM: timeMatch ? parseInt(timeMatch[2], 10) : 0,
        passEndH: timeMatch ? parseInt(timeMatch[3], 10) : 10,
        passEndM: timeMatch ? parseInt(timeMatch[4], 10) : 0,
        desc: note
      });
    } else if (req.type === 'DAILY_LEAVE') {
      const typeMatch = rawDesc.match(/\[مرخصی\s+([^\]]+)\]/);
      const startMatch = rawDesc.match(/از:\s*([0-9۰-۹/-]+)/);
      const endMatch = rawDesc.match(/تا:\s*([0-9۰-۹/-]+)/);
      const noteMatch = rawDesc.match(/توضیحات:\s*(.*)$/);
      setEditRequestModal({
        ...baseState,
        dailyType: typeMatch ? typeMatch[1].trim() : 'استحقاقی',
        days: Math.max(1, Number(req.amount) || 1),
        startDate: startMatch ? toEnglishDigits(startMatch[1]) : baseState.date,
        endDate: endMatch ? toEnglishDigits(endMatch[1]) : baseState.date,
        desc: noteMatch ? noteMatch[1].trim() : ''
      });
    }
  };

  const handleUpdateGeneralRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !editRequestModal.requestId || syncing) return;
    setSyncing(true);

    let amount = 1;
    let description = editRequestModal.desc.trim();
    let remote_hours: number | null = null;
    let remote_minutes: number | null = null;
    let targetDate = editRequestModal.date;

    if (editRequestModal.type === 'REMOTE_WORK') {
      amount = Number((editRequestModal.h + (editRequestModal.m / 60)).toFixed(2));
      remote_hours = editRequestModal.h;
      remote_minutes = editRequestModal.m;
      targetDate = editRequestModal.date;
    } else if (editRequestModal.type === 'HOURLY_PASS') {
      const sh = editRequestModal.passStartH;
      const sm = editRequestModal.passStartM;
      const eh = editRequestModal.passEndH;
      const em = editRequestModal.passEndM;
      const diffMins = (eh * 60 + em) - (sh * 60 + sm);
      if (diffMins <= 0) {
        showReqFeedback('ساعت پایان پاس باید بعد از ساعت شروع باشد.', 'error');
        setSyncing(false);
        return;
      }
      amount = Number((diffMins / 60).toFixed(2));
      targetDate = editRequestModal.date;
      const startTimeStr = `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}`;
      const endTimeStr = `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
      description = `[پاس ${editRequestModal.passType}] از ساعت ${startTimeStr} تا ${endTimeStr} | ${editRequestModal.desc.trim()}`;
    } else if (editRequestModal.type === 'DAILY_LEAVE') {
      amount = Math.max(1, editRequestModal.days);
      targetDate = editRequestModal.startDate;
      description = `[مرخصی ${editRequestModal.dailyType}] | تعداد: ${amount} روز | از: ${editRequestModal.startDate} تا: ${editRequestModal.endDate} | توضیحات: ${editRequestModal.desc.trim()}`;
    }

    const updatePayload: Record<string, any> = {
      amount,
      shamsi_date: toEnglishDigits(targetDate),
      description,
      status: 'PENDING',
      timestamp: Date.now(),
      remote_hours,
      remote_minutes
    };

    const { data, error } = await supabase
      .from('leave_requests')
      .update(updatePayload)
      .eq('id', editRequestModal.requestId)
      .eq('employee_id', currentUser.id)
      .in('status', ['PENDING', 'REJECTED'])
      .select();

    if (!error && data && data.length > 0) {
      setMyRequests(prev => prev.map(r => r.id === editRequestModal.requestId ? { ...r, ...data[0] } : r));
      setEditRequestModal(prev => ({ ...prev, isOpen: false, requestId: '' }));
      showReqFeedback(
        editRequestModal.fromRejected
          ? 'درخواست ویرایش شد و مجدداً برای بررسی مدیر ارسال گردید.'
          : 'تغییرات درخواست با موفقیت ذخیره شد.'
      );
      loadDataSilent();
    } else {
      showReqFeedback('خطا در ویرایش درخواست: ' + (error?.message || 'ممکن است وضعیت درخواست تغییر کرده باشد.'), 'error');
    }
    setSyncing(false);
  };

  const handleDeleteRequest = async (req: LeaveRequest) => {
    if (!currentUser) return;
    if (req.status === 'APPROVED') {
      showReqFeedback('درخواست‌های تایید شده قابل حذف نیستند.', 'error');
      return;
    }
    const statusLabel = req.status === 'REJECTED' ? 'رد شده' : 'در انتظار تایید';
    if (!window.confirm(`آیا از حذف این درخواست (${statusLabel}) اطمینان دارید؟`)) return;

    setDeletingReqId(req.id);
    const { data, error } = await supabase
      .from('leave_requests')
      .delete()
      .eq('id', req.id)
      .eq('employee_id', currentUser.id)
      .in('status', ['PENDING', 'REJECTED'])
      .select();

    if (!error) {
      if (data && data.length === 0) {
        showReqFeedback('این درخواست قابل حذف نیست (ممکن است تایید شده یا قبلاً حذف شده باشد).', 'error');
        await loadDataSilent();
      } else {
        setMyRequests(prev => prev.filter(r => r.id !== req.id));
        showReqFeedback('درخواست با موفقیت حذف شد.');
        loadDataSilent();
      }
    } else {
      showReqFeedback('خطا در حذف درخواست: ' + error.message, 'error');
    }
    setDeletingReqId(null);
  };

  const handleCorrectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (syncing || !currentUser) return;
    setSyncing(true);

    const hourStr = String(correctionModal.hour).padStart(2, '0');
    const minStr = String(correctionModal.minute).padStart(2, '0');
    const typeLabelMap: Record<string, string> = {
      [LogType.CLOCK_IN]: 'ورود',
      [LogType.CLOCK_OUT]: 'خروج',
      [LogType.HOURLY_LEAVE_START]: 'شروع پاس',
      [LogType.HOURLY_LEAVE_END]: 'پایان پاس'
    };
    const label = typeLabelMap[correctionModal.type] || correctionModal.type;
    const timeStr = `${hourStr}:${minStr}`;

    let descString = `[CORRECT_LOG:type=${correctionModal.type}:time=${timeStr}] `;
    if (correctionModal.isEdit && correctionModal.originalTime) {
      descString += `[ویرایش ${label} از ${correctionModal.originalTime} به ${timeStr}] `;
    } else {
      descString += `[ثبت ${label} در ساعت ${timeStr}] `;
    }
    if (correctionModal.logId) {
      descString += `[logId=${correctionModal.logId}] `;
    }
    if (correctionModal.originalTime) {
      descString += `[origTime=${correctionModal.originalTime}] `;
    }
    descString += correctionModal.desc.trim() ? `| علت: ${correctionModal.desc.trim()}` : '';

    if (correctionModal.editingRequestId) {
      const targetId = correctionModal.editingRequestId;
      const fromRejected = correctionModal.editingFromRejected;
      const { data, error } = await supabase
        .from('leave_requests')
        .update({
          shamsi_date: toEnglishDigits(correctionModal.date),
          description: descString,
          status: 'PENDING',
          timestamp: Date.now()
        })
        .eq('id', targetId)
        .eq('employee_id', currentUser.id)
        .in('status', ['PENDING', 'REJECTED'])
        .select();

      if (!error && data && data.length > 0) {
        setMyRequests(prev => prev.map(r => r.id === targetId ? { ...r, ...data[0] } : r));
        setCorrectionModal(prev => ({ ...prev, isOpen: false, editingRequestId: undefined, editingFromRejected: false }));
        showReqFeedback(
          fromRejected
            ? 'درخواست اصلاح تردد ویرایش شد و مجدداً جهت بررسی مدیر ارسال گردید.'
            : 'درخواست اصلاح تردد با موفقیت ویرایش شد.'
        );
        loadDataSilent();
      } else {
        showReqFeedback('خطا در ویرایش درخواست اصلاح: ' + (error?.message || 'ممکن است وضعیت درخواست تغییر کرده باشد.'), 'error');
      }
    } else {
      const { data, error } = await supabase.from('leave_requests').insert([{
        employee_id: currentUser.id,
        type: 'CORRECT_LOG' as LeaveType,
        amount: 0,
        shamsi_date: toEnglishDigits(correctionModal.date),
        description: descString,
        status: 'PENDING',
        timestamp: Date.now()
      }]).select();

      if (!error && data) {
        setCorrectionModal(prev => ({ ...prev, isOpen: false, editingRequestId: undefined, editingFromRejected: false }));
        setSuccessMsg('درخواست اصلاح تردد با موفقیت ارسال شد و در انتظار تایید مدیر قرار گرفت.');
        showReqFeedback('درخواست اصلاح تردد با موفقیت ارسال شد و در انتظار تایید مدیر قرار گرفت.');
        loadData();
      } else {
        showReqFeedback('خطا در ثبت درخواست اصلاح: ' + (error?.message || 'نامشخص'), 'error');
      }
    }
    setSyncing(false);
  };

  const submitReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (syncing) {
      alert('درخواست شما در حال پردازش است، لطفاً منتظر بمانید.');
      return;
    }
    setSyncing(true);
    let amount = 1;
    let description = reqForm.desc;
    let remote_hours: number | null = null;
    let remote_minutes: number | null = null;
    let targetDate = reqForm.date;
    let finalType: LeaveType = 'REMOTE_WORK';
    let successText = 'ثبت با موفقیت انجام شد.';

    if (actionCategory === 'REMOTE_WORK') {
      finalType = 'REMOTE_WORK';
      amount = Number((reqForm.h + (reqForm.m / 60)).toFixed(2));
      remote_hours = reqForm.h;
      remote_minutes = reqForm.m;
      targetDate = reqForm.date;
      successText = 'ثبت دورکاری شما با موفقیت انجام شد.';
    } else if (actionCategory === 'LEAVE') {
      if (leaveSubCategory === 'HOURLY_PASS') {
        finalType = 'HOURLY_PASS';
        const sh = reqForm.passStartH !== undefined ? reqForm.passStartH : 8;
        const sm = reqForm.passStartM !== undefined ? reqForm.passStartM : 0;
        const eh = reqForm.passEndH !== undefined ? reqForm.passEndH : 10;
        const em = reqForm.passEndM !== undefined ? reqForm.passEndM : 0;
        const diffMins = (eh * 60 + em) - (sh * 60 + sm);
        amount = Number((Math.max(0, diffMins) / 60).toFixed(2));
        targetDate = reqForm.date;
        
        const startTimeStr = `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}`;
        const endTimeStr = `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
        
        description = `[پاس ${reqForm.passType}] از ساعت ${startTimeStr} تا ${endTimeStr} | ${reqForm.desc}`;
        successText = 'ثبت پاس ساعتی شما با موفقیت انجام شد.';
      } else {
        finalType = 'DAILY_LEAVE';
        amount = reqForm.days;
        targetDate = reqForm.startDate;
        description = `[مرخصی ${reqForm.dailyType}] | تعداد: ${reqForm.days} روز | از: ${reqForm.startDate} تا: ${reqForm.endDate} | توضیحات: ${reqForm.desc}`;
        successText = 'ثبت مرخصی روزانه شما با موفقیت انجام شد.';
      }
    }

    const { data, error } = await supabase.from('leave_requests').insert([{
      employee_id: currentUser?.id,
      type: finalType,
      amount,
      shamsi_date: toEnglishDigits(targetDate),
      description: description,
      status: 'PENDING',
      timestamp: Date.now(),
      remote_hours,
      remote_minutes
    }]).select();

    if (!error && data) {
      setSuccessMsg(successText);
      setReqForm({ 
        ...reqForm, 
        desc: '', 
        h: 4, 
        m: 0, 
        days: 1,
        startDate: getShamsiDate(),
        endDate: getShamsiDate()
      });
      loadData();
    } else if (error) {
      alert('خطا در ثبت: ' + error.message);
    }
    setSyncing(false);
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMessageText.trim() || !currentUser) return;
    setLoadingMessages(true);

    const msgObj = {
      employee_id: currentUser.id,
      sender: 'EMPLOYEE',
      message: newMessageText.trim(),
      shamsi_date: getShamsiDate(),
      time: getShamsiTime(),
      timestamp: Date.now(),
      is_read: false
    };

    const { error } = await supabase.from('direct_messages').insert([msgObj]);
    if (error) {
      if (error.message?.includes('direct_messages') || error.code === '42P01') {
        alert('جدول direct_messages در دیتابیس Supabase هنوز ایجاد نشده است.\nلطفاً دستور SQL ارائه‌شده را در SQL Editor سوبابیس اجرا نمایید.');
      } else {
        alert('خطا در ارسال پیام: ' + error.message);
      }
    } else {
      setNewMessageText('');
      fetchDirectMessages();
    }
    setLoadingMessages(false);
  };

  const handleWhatsAppNotify = () => {
    const text = `سلام، درخواست جدید در BaharTime ثبت شد.%0A👤 کاربر: ${currentUser?.name}%0A📅 تاریخ: ${reqForm.date}`;
    window.open(`https://wa.me/989123456789?text=${text}`, '_blank');
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const nid = toEnglishDigits(formData.nationalId).trim();
    if (!/^\d{10}$/.test(nid)) {
      alert('کد ملی باید دقیقاً ۱۰ رقم (فقط عدد) باشد.');
      return;
    }

    setSyncing(true);
    try {
      if (isRegister) {
        const { data, error } = await supabase.from('employees').insert([{ name: formData.name, national_id: nid, password: formData.password }]).select();
        if (data && data[0]) onLogin({ ...data[0], nationalId: data[0].national_id, logs: [] });
        else if (error) alert('خطا در ثبت‌نام: ' + error.message);
      } else {
        const { data } = await supabase.from('employees').select('*').eq('national_id', nid).eq('password', formData.password).single();
        if (data) {
          if (!normalizeEmployeeActiveFlag(data)) {
            alert('حساب کاربری شما غیرفعال شده است (ترک کار). در صورت نیاز با مدیریت تماس بگیرید.');
          } else {
            onLogin({ ...data, nationalId: data.national_id, logs: [] });
          }
        }
        else alert('کد ملی یا رمز عبور اشتباه است.');
      }
    } catch (err) { alert('خطا در برقراری ارتباط با سرور'); }
    setSyncing(false);
  };

  const handleSetActiveTabMain = useCallback(() => setActiveTab('MAIN'), []);
  const handleSetActiveTabCalendar = useCallback(() => setActiveTab('CALENDAR'), []);
  const handleSetActiveTabHistory = useCallback(() => setActiveTab('FULL_HISTORY'), []);
  const handleSetActiveTabRequests = useCallback(() => {
    setActiveTab('REQUEST_STATUS');
    setHasUnreadRequestUpdate(false);
  }, []);
  const handleSetActiveTabMessages = useCallback(async () => {
    setActiveTab('MESSAGES');
    setHasUnreadMsg(false);
    if (currentUser) {
      await supabase
        .from('direct_messages')
        .update({ is_read: true })
        .eq('employee_id', currentUser.id)
        .eq('sender', 'ADMIN')
        .eq('is_read', false);
    }
  }, [currentUser?.id]);

  const handleClockIn = () => addLog(LogType.CLOCK_IN);
  const handleClockOut = () => addLog(LogType.CLOCK_OUT);
  const handleLeaveStart = () => addLog(LogType.HOURLY_LEAVE_START);
  const handleLeaveEnd = () => addLog(LogType.HOURLY_LEAVE_END);

  if (!currentUser) {
    return (
      <div className="max-w-md mx-auto mt-20 p-10 bg-white rounded-[3rem] shadow-2xl border">
        <div className="flex justify-center mb-8"><div className="bg-emerald-600 p-5 rounded-[2rem] text-white"><Flower2 size={40}/></div></div>
        <h2 className="text-3xl font-black text-center mb-8">BaharTime</h2>
        <form onSubmit={handleAuth} className="space-y-4">
          {isRegister && <input required className="w-full p-4 rounded-2xl bg-slate-50 border outline-none font-bold" placeholder="نام و نام خانوادگی" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} />}
          <input 
            required 
            maxLength={10}
            inputMode="numeric"
            className="w-full p-4 rounded-2xl bg-slate-50 border outline-none font-mono font-bold" 
            placeholder="کد ملی (۱۰ رقم)" 
            value={formData.nationalId} 
            onChange={e => {
              const val = toEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 10);
              setFormData({...formData, nationalId: val});
            }} 
          />
          <input required type="password" className="w-full p-4 rounded-2xl bg-slate-50 border outline-none" placeholder="رمز عبور" value={formData.password} onChange={e => setFormData({...formData, password: e.target.value})} />
          <button disabled={syncing} className="w-full bg-emerald-600 text-white p-4 rounded-2xl font-black flex items-center justify-center gap-2">
            {syncing ? <RefreshCcw className="animate-spin" /> : <LogIn size={20}/>} {isRegister ? 'ثبت‌نام' : 'ورود'}
          </button>
        </form>
        <button onClick={() => setIsRegister(!isRegister)} className="w-full mt-6 text-xs text-slate-400 font-bold">
          {isRegister ? 'حساب دارید؟ وارد شوید' : 'کاربر جدید هستم'}
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-20 relative">
      {/* پیام کوچک اطلاع‌رسانی وضعیت درخواست توسط مدیر */}
      {statusNotifications.length > 0 && (
        <div className="fixed top-5 left-4 right-4 sm:left-auto sm:right-6 sm:w-[420px] z-50 flex flex-col gap-3 pointer-events-none">
          {statusNotifications.map((notif) => (
            <div
              key={notif.id}
              className={`pointer-events-auto w-full p-4 rounded-3xl border-2 shadow-2xl backdrop-blur-xl transition-all duration-300 animate-in slide-in-from-top-4 text-right ${
                notif.status === 'APPROVED'
                  ? 'bg-white/95 border-emerald-400 text-slate-800 shadow-emerald-600/15'
                  : 'bg-white/95 border-rose-400 text-slate-800 shadow-rose-600/15'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-sm ${
                      notif.status === 'APPROVED'
                        ? 'bg-emerald-100 text-emerald-600 border border-emerald-200'
                        : 'bg-rose-100 text-rose-600 border border-rose-200'
                    }`}
                  >
                    {notif.status === 'APPROVED' ? (
                      <CheckCircle2 size={24} className="stroke-[2.5]" />
                    ) : (
                      <AlertTriangle size={24} className="stroke-[2.5]" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`font-black text-sm ${notif.status === 'APPROVED' ? 'text-emerald-800' : 'text-rose-800'}`}>
                        {notif.status === 'APPROVED' ? 'درخواست شما تایید شد' : 'درخواست شما تایید نشد (رد شد)'}
                      </span>
                      <span
                        className={`text-[10px] font-black px-2.5 py-0.5 rounded-full ${
                          notif.status === 'APPROVED'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {notif.status === 'APPROVED' ? 'تایید مدیر' : 'رد توسط مدیر'}
                      </span>
                    </div>

                    <p className="text-xs font-bold text-slate-600 mt-1">
                      {getRequestTypeTitle(notif.type)}
                      {notif.shamsi_date && ` • تاریخ: ${notif.shamsi_date}`}
                    </p>

                    {notif.status === 'REJECTED' && notif.rejection_reason && (
                      <div className="mt-2 p-2.5 rounded-2xl bg-rose-50 border border-rose-200/80 text-xs font-bold text-rose-900 leading-relaxed">
                        <span className="font-black text-rose-700 ml-1">علت رد:</span>
                        {notif.rejection_reason}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  onClick={() => dismissNotification(notif.id)}
                  className="text-slate-400 hover:text-slate-700 p-1.5 rounded-xl hover:bg-slate-100 transition-colors shrink-0"
                  title="بستن اعلان"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs font-bold">
                <button
                  onClick={() => {
                    setActiveTab('REQUEST_STATUS');
                    setHasUnreadRequestUpdate(false);
                    dismissNotification(notif.id);
                  }}
                  className={`flex items-center gap-1 font-black text-xs transition-colors hover:underline ${
                    notif.status === 'APPROVED' ? 'text-emerald-600 hover:text-emerald-700' : 'text-rose-600 hover:text-rose-700'
                  }`}
                >
                  مشاهده در بخش ثبتی‌ها و درخواست‌ها
                  <ChevronLeft size={14} />
                </button>
                <span className="text-[10px] text-slate-400 font-medium">هم‌اکنون</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <nav className="flex flex-col md:flex-row gap-4 items-center justify-between sticky top-4 z-20">
        <div className="flex flex-wrap gap-2 bg-white p-2 rounded-3xl shadow-sm border border-slate-100 w-fit mx-auto md:mx-0">
          <TabBtn active={activeTab === 'MAIN'} label="میز کار" icon={<Play size={18}/>} onClick={handleSetActiveTabMain} />
          <TabBtn active={activeTab === 'CALENDAR'} label="تقویم کاری" icon={<CalendarDays size={18}/>} onClick={handleSetActiveTabCalendar} />
          <TabBtn active={activeTab === 'FULL_HISTORY'} label="تاریخچه تردد" icon={<History size={18}/>} onClick={handleSetActiveTabHistory} />
          <TabBtn active={activeTab === 'REQUEST_STATUS'} label="ثبتی‌ها و درخواست‌ها" icon={<Send size={18}/>} onClick={handleSetActiveTabRequests} hasBadge={hasUnreadRequestUpdate} />
          <TabBtn active={activeTab === 'MESSAGES'} label="پیام مدیر" icon={<MessageCircle size={18}/>} onClick={handleSetActiveTabMessages} hasBadge={hasUnreadMsg} />
        </div>
        
        {showInstallBtn && (
          <button onClick={handleInstallClick} className="flex items-center gap-2 bg-slate-800 text-white px-6 py-3 rounded-2xl font-black text-xs shadow-xl animate-bounce">
            <Download size={16}/> نصب اپلیکیشن باهار
          </button>
        )}
      </nav>

      {activeTab === 'MAIN' && (
        <div className="space-y-6 animate-in fade-in duration-500">
          {/* کارت‌های خلاصه عملکرد ماه جاری کاربر (طراحی فلت و یکدست بر پایه تم تیره اصیل و بدون سایه‌روشن) */}
          <div className="bg-slate-900 text-white p-6 md:p-8 rounded-[3rem] shadow-xl border border-slate-800">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-5 border-b border-slate-800 gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
                  <TrendingUp size={22} />
                </div>
                <div>
                  <h2 className="text-base md:text-lg font-black text-white tracking-tight">خلاصه عملکرد ماه جاری شما</h2>
                  <p className="text-[11px] font-bold text-slate-400">
                    آمار تاییدشده کارکرد، مرخصی و پاس در <span className="text-emerald-400 font-black">{currentMonthStats.monthName} {currentMonthStats.year}</span>
                  </p>
                </div>
              </div>
              <span className="text-xs font-black bg-slate-800 px-3.5 py-1.5 rounded-xl border border-slate-700 text-slate-300 font-mono">
                {currentMonthStats.monthName} {currentMonthStats.year}
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
              {/* ۱. کارکرد کل ماه جاری */}
              <div className="bg-slate-800/90 p-5 rounded-3xl border border-slate-700/80 hover:border-emerald-500/40 transition-all flex flex-col justify-between">
                <div className="flex items-center justify-between text-slate-400 mb-2">
                  <span className="text-xs font-black text-slate-200">کارکرد کل ماه جاری</span>
                  <Clock size={18} className="text-emerald-400" />
                </div>
                <div className="text-base md:text-xl font-black text-emerald-400 font-mono my-1">
                  {currentMonthStats.formattedWork}
                </div>
                <div className="text-[10px] font-bold text-slate-400 flex items-center justify-between border-t border-slate-700/60 pt-2 mt-1">
                  <span>حضوری: {currentMonthStats.formattedPhysicalWork}</span>
                  <span>دورکاری: {currentMonthStats.formattedRemote}</span>
                </div>
              </div>

              {/* ۲. مرخصی استفاده شده ماه جاری */}
              <div className="bg-slate-800/90 p-5 rounded-3xl border border-slate-700/80 hover:border-rose-500/40 transition-all flex flex-col justify-between">
                <div className="flex items-center justify-between text-slate-400 mb-2">
                  <span className="text-xs font-black text-slate-200">مرخصی استفاده شده</span>
                  <CalendarDays size={18} className="text-rose-400" />
                </div>
                <div className="text-base md:text-xl font-black text-rose-400 font-mono my-1">
                  {currentMonthStats.dailyLeaveDays} <span className="text-xs font-bold text-slate-300">روز</span>
                </div>
                <div className="text-[10px] font-bold text-slate-400 border-t border-slate-700/60 pt-2 mt-1">
                  مرخصی‌های تاییدشده ماه
                </div>
              </div>

              {/* ۳. پاس استفاده شده ماه جاری */}
              <div className="bg-slate-800/90 p-5 rounded-3xl border border-slate-700/80 hover:border-amber-500/40 transition-all flex flex-col justify-between">
                <div className="flex items-center justify-between text-slate-400 mb-2">
                  <span className="text-xs font-black text-slate-200">پاس استفاده شده</span>
                  <Coffee size={18} className="text-amber-400" />
                </div>
                <div className="text-base md:text-xl font-black text-amber-400 font-mono my-1">
                  {currentMonthStats.formattedPass}
                </div>
                <div className="text-[10px] font-bold text-slate-400 border-t border-slate-700/60 pt-2 mt-1">
                  مجموع پاس حضوری و ساعتی
                </div>
              </div>

              {/* ۴. دورکاری ماه جاری */}
              <div className="bg-slate-800/90 p-5 rounded-3xl border border-slate-700/80 hover:border-teal-500/40 transition-all flex flex-col justify-between">
                <div className="flex items-center justify-between text-slate-400 mb-2">
                  <span className="text-xs font-black text-slate-200">میزان دورکاری</span>
                  <Home size={18} className="text-teal-400" />
                </div>
                <div className="text-base md:text-xl font-black text-teal-400 font-mono my-1">
                  {currentMonthStats.formattedRemote}
                </div>
                <div className="text-[10px] font-bold text-slate-400 border-t border-slate-700/60 pt-2 mt-1">
                  دورکاری‌های تاییدشده ماه
                </div>
              </div>
            </div>

            {/* ۵. بخش ارزشیابی و امتیازات مثبت و منفی ماه جاری کارمند */}
            <div className="mt-6 pt-6 border-t border-slate-800">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center border border-amber-500/30">
                    <Award size={18} />
                  </div>
                  <div>
                    <h3 className="text-xs md:text-sm font-black text-white flex items-center gap-2">
                      <span>امتیازات عملکرد ماه جاری شما</span>
                      <span className="text-[10px] text-slate-400 font-normal hidden sm:inline">(ثبت‌شده توسط مدیر سیستم)</span>
                    </h3>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className={`text-[10px] font-black px-3 py-1 rounded-full border ${
                    currentMonthScores.netPoints > 0
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : currentMonthScores.netPoints < 0
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                      : 'bg-slate-800 text-slate-300 border-slate-700'
                  }`}>
                    {currentMonthScores.evaluationLabel}
                  </span>

                  <button
                    onClick={() => setShowScoreModal(true)}
                    className="text-[11px] font-black text-emerald-400 hover:text-emerald-300 bg-emerald-950/60 hover:bg-emerald-900/60 px-3 py-1.5 rounded-xl border border-emerald-700/50 flex items-center gap-1 transition-all"
                  >
                    <span>ریز امتیازات و دلایل</span>
                    <ChevronLeft size={13} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2">
                {/* کارت امتیاز خالص ماه */}
                <div 
                  onClick={() => setShowScoreModal(true)}
                  className="bg-slate-800/90 hover:bg-slate-800 p-4 rounded-2xl border border-slate-700/80 cursor-pointer transition-all flex items-center justify-between group"
                >
                  <div>
                    <span className="text-xs font-black text-slate-200 block group-hover:text-emerald-400 transition-colors">امتیاز خالص ماه</span>
                    <span className="text-[10px] text-slate-400">تراز نهایی عملکرد</span>
                  </div>
                  <div className={`font-mono text-xl md:text-2xl font-black px-3 py-1 rounded-xl border ${
                    currentMonthScores.netPoints > 0
                      ? 'text-emerald-400 bg-emerald-950/50 border-emerald-500/30'
                      : currentMonthScores.netPoints < 0
                      ? 'text-rose-400 bg-rose-950/50 border-rose-500/30'
                      : 'text-slate-300 bg-slate-700/50 border-slate-600'
                  }`}>
                    {currentMonthScores.netPoints > 0 ? `+${currentMonthScores.netPoints}` : currentMonthScores.netPoints}
                  </div>
                </div>

                {/* کارت امتیازات مثبت */}
                <div 
                  onClick={() => setShowScoreModal(true)}
                  className="bg-slate-800/90 hover:bg-slate-800 p-4 rounded-2xl border border-slate-700/80 cursor-pointer transition-all flex items-center justify-between group"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
                      <ThumbsUp size={16} />
                    </div>
                    <div>
                      <span className="text-xs font-black text-slate-200 block group-hover:text-emerald-400 transition-colors">امتیاز مثبت (تشویقی)</span>
                      <span className="text-[10px] text-slate-400">{currentMonthScores.positiveCount} مورد ثبت‌شده</span>
                    </div>
                  </div>
                  <div className="font-mono text-xl md:text-2xl font-black text-emerald-400">
                    +{currentMonthScores.positivePoints}
                  </div>
                </div>

                {/* کارت امتیازات منفی */}
                <div 
                  onClick={() => setShowScoreModal(true)}
                  className="bg-slate-800/90 hover:bg-slate-800 p-4 rounded-2xl border border-slate-700/80 cursor-pointer transition-all flex items-center justify-between group"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center border border-rose-500/30">
                      <ThumbsDown size={16} />
                    </div>
                    <div>
                      <span className="text-xs font-black text-slate-200 block group-hover:text-rose-400 transition-colors">امتیاز منفی (تذکر)</span>
                      <span className="text-[10px] text-slate-400">{currentMonthScores.negativeCount} مورد ثبت‌شده</span>
                    </div>
                  </div>
                  <div className="font-mono text-xl md:text-2xl font-black text-rose-400">
                    -{currentMonthScores.negativePoints}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="grid md:grid-cols-12 gap-6">
            <div className="md:col-span-7 space-y-6">
              {/* کارت مرکزی زمان */}
              <div className="bg-white p-10 rounded-[3rem] shadow-sm border border-slate-100 text-center relative overflow-hidden">
                 <div className="absolute top-0 right-0 p-8 opacity-5"><Flower2 size={200} /></div>
                 <LiveClock />
                 <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-10">
                    <ActionBtn icon={<Play />} label="ثبت ورود" color="bg-emerald-500" onClick={handleClockIn} disabled={syncing} />
                    <ActionBtn icon={<Square />} label="ثبت خروج" color="bg-rose-500" onClick={handleClockOut} disabled={syncing} />
                    <ActionBtn icon={<Coffee />} label="شروع پاس" color="bg-amber-500" onClick={handleLeaveStart} disabled={syncing} />
                    <ActionBtn icon={<Clock />} label="پایان پاس" color="bg-indigo-500" onClick={handleLeaveEnd} disabled={syncing} />
                 </div>
              </div>

              {/* هشدار تردد ناقص */}
              {incompleteAttendances.length > 0 && (
                <div className="bg-rose-50/60 p-8 rounded-[3rem] border border-rose-100/80 animate-in fade-in slide-in-from-top-4 duration-300">
                  <h3 className="font-black text-rose-800 mb-4 flex items-center gap-2 text-base">
                    <ShieldAlert className="text-rose-600 animate-pulse" size={22} />
                    تردد ناقص (نیاز به پیگیری)
                  </h3>
                  <p className="text-[11px] font-black text-rose-600 mb-6 leading-relaxed">
                    سیستم مغایرت‌هایی در ثبتی‌های شما برای روزهای گذشته شناسایی کرده است. لطفاً از بخش «درخواست اصلاح تردد» جهت اصلاح اقدام نمایید:
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2 max-h-[250px] overflow-y-auto custom-scrollbar pr-1">
                    {incompleteAttendances.map((item, index) => (
                      <div key={index} className="flex flex-col gap-1 p-4 bg-white/80 backdrop-blur-sm rounded-2xl border border-rose-100 shadow-sm text-right">
                        <div className="flex justify-between items-center border-b pb-2 mb-2 border-rose-50">
                          <span className="text-xs font-black text-slate-800 font-mono">{item.date}</span>
                          <span className="text-[9px] font-black uppercase text-rose-500 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-100">ناقص</span>
                        </div>
                        <div className="space-y-1">
                          {item.issues.map((issue, idx) => (
                            <div key={idx} className="text-[10px] font-black text-rose-600 flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                              {issue}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid md:grid-cols-1 lg:grid-cols-2 gap-6">
                {/* ترددهای اخیر */}
                <div className="bg-white p-8 rounded-[3rem] shadow-sm border border-slate-100">
                  <h3 className="font-black text-slate-800 mb-6 flex items-center gap-2 border-b pb-4"><History size={20} className="text-emerald-600"/> ترددهای امروز</h3>
                  <div className="space-y-2">
                    {currentUser.logs.filter(l => l.shamsi_date === toEnglishDigits(getShamsiDate())).map((l, i) => (
                      <div key={i} className="flex justify-between items-center p-3 bg-slate-50 rounded-2xl border">
                        <span className="text-sm font-black text-slate-700">{l.time}</span>
                        <span className="text-[10px] font-black text-slate-400 uppercase">{l.type.replace(/_/g, ' ')}</span>
                      </div>
                    ))}
                  </div>
                </div>
                
                {/* وضعیت همکاران */}
                <div className="bg-white p-8 rounded-[3rem] shadow-sm border border-slate-100">
                  <h3 className="font-black text-slate-800 mb-6 flex items-center gap-2 border-b pb-4"><Users size={20} className="text-indigo-600"/> همکاران آنلاین</h3>
                  <div className="space-y-3 max-h-[400px] overflow-y-auto custom-scrollbar pr-1">
                    {colleagues.map((c, i) => (
                      <ColleagueItem key={c.id || i} colleague={c} />
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* ستون تفکیک‌شده ثبت دورکاری، ثبت مرخصی و درخواست اصلاح تردد */}
            <div className="md:col-span-5 space-y-6">
              <div className="bg-white p-7 rounded-[3rem] shadow-sm border border-slate-100 space-y-5">
                {/* تب‌های تفکیک‌شده ثبتی‌ها و درخواست‌ها */}
                <div>
                  <div className="flex bg-slate-100 p-1.5 rounded-2xl gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setActionCategory('REMOTE_WORK');
                        setSuccessMsg('');
                      }}
                      className={`flex-1 py-2.5 px-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                        actionCategory === 'REMOTE_WORK'
                          ? 'bg-teal-600 text-white shadow-md'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                      }`}
                    >
                      <Home size={15}/> ثبت دورکاری
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActionCategory('LEAVE');
                        setSuccessMsg('');
                      }}
                      className={`flex-1 py-2.5 px-2 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
                        actionCategory === 'LEAVE'
                          ? 'bg-rose-600 text-white shadow-md'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                      }`}
                    >
                      <CalendarDays size={15}/> ثبت مرخصی
                    </button>
                  </div>
                  <div className="mt-3 p-3 bg-indigo-50/70 border border-indigo-100 rounded-2xl flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5 text-indigo-900 font-bold text-[11px]">
                      <FileEdit size={14} className="text-indigo-600 shrink-0"/>
                      <span>اصلاح و ثبت تردد به «تاریخچه تردد» منتقل شده است.</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('FULL_HISTORY');
                        setHistorySubTab('DETAILED_LOGS');
                      }}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1 rounded-xl font-black text-[10px] whitespace-nowrap shadow-sm transition-all"
                    >
                      ریز ترددها
                    </button>
                  </div>
                </div>

                {/* پیام موفقیت */}
                {successMsg && (
                  <div className="p-4 rounded-2xl bg-emerald-50 text-emerald-800 text-xs font-black flex flex-col gap-3 border border-emerald-100 animate-in fade-in">
                    <div className="flex items-center gap-2"><CheckCircle size={18} className="text-emerald-600"/> {successMsg}</div>
                    <button onClick={handleWhatsAppNotify} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white p-2.5 rounded-xl flex items-center justify-center gap-2 text-xs font-black shadow-md transition-all">
                      <MessageCircle size={14}/> اطلاع‌رسانی به مدیر از طریق واتساپ
                    </button>
                  </div>
                )}

                {/* فرم ۱: ثبت دورکاری */}
                {actionCategory === 'REMOTE_WORK' && (
                  <form onSubmit={submitReq} className="space-y-4 animate-in fade-in">
                    <div className="border-b pb-3">
                      <h3 className="text-base font-black text-teal-800 flex items-center gap-2">
                        <Home size={18} className="text-teal-600"/> ثبت دورکاری
                      </h3>
                      <p className="text-[11px] text-slate-400 font-bold mt-0.5">
                        ثبت ساعت و مشخصات دورکاری جهت تایید در کارکرد ماهانه
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-slate-500">ساعت دورکاری</label>
                        <input 
                          type="number" 
                          min="0" 
                          max="23" 
                          className="w-full p-3.5 bg-slate-50 rounded-2xl font-bold font-mono text-center outline-none border focus:ring-2 focus:ring-teal-500 transition-all" 
                          placeholder="ساعت" 
                          value={reqForm.h} 
                          onChange={e => setReqForm({...reqForm, h: Math.max(0, parseInt(e.target.value) || 0)})} 
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] font-black text-slate-500">دقیقه دورکاری</label>
                        <input 
                          type="number" 
                          min="0" 
                          max="59" 
                          className="w-full p-3.5 bg-slate-50 rounded-2xl font-bold font-mono text-center outline-none border focus:ring-2 focus:ring-teal-500 transition-all" 
                          placeholder="دقیقه" 
                          value={reqForm.m} 
                          onChange={e => setReqForm({...reqForm, m: Math.max(0, Math.min(59, parseInt(e.target.value) || 0))})} 
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <ShamsiDatePicker
                        label="تاریخ دورکاری (انتخاب تقویم)"
                        value={reqForm.date}
                        onChange={d => setReqForm({...reqForm, date: d})}
                        theme="teal"
                        className="w-full"
                        inputClassName="p-3 bg-slate-50 border-slate-200"
                        showLongDateSubtitle={true}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-black text-slate-500">توضیحات و گزارش کار دورکاری</label>
                      <textarea 
                        className="w-full p-3 bg-slate-50 rounded-2xl font-bold text-xs outline-none border focus:ring-2 focus:ring-teal-500 transition-all" 
                        rows={2} 
                        placeholder="توضیح وظایف انجام شده در دورکاری..." 
                        value={reqForm.desc} 
                        onChange={e => setReqForm({...reqForm, desc: e.target.value})} 
                      />
                    </div>

                    <button 
                      disabled={syncing} 
                      className="w-full bg-teal-600 hover:bg-teal-700 text-white p-4 rounded-2xl font-black text-xs flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-all disabled:opacity-50"
                    >
                      {syncing ? <RefreshCcw className="animate-spin" size={16} /> : <Home size={16}/>}
                      ثبت دورکاری
                    </button>
                  </form>
                )}

                {/* فرم ۲: ثبت مرخصی و پاس */}
                {actionCategory === 'LEAVE' && (
                  <form onSubmit={submitReq} className="space-y-4 animate-in fade-in">
                    <div className="border-b pb-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-black text-rose-800 flex items-center gap-2">
                          <CalendarDays size={18} className="text-rose-600"/> ثبت مرخصی و پاس
                        </h3>
                        {/* زیر-تب مرخصی روزانه یا پاس ساعتی */}
                        <div className="flex bg-slate-100 p-1 rounded-xl gap-1">
                          <button
                            type="button"
                            onClick={() => setLeaveSubCategory('DAILY_LEAVE')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all ${
                              leaveSubCategory === 'DAILY_LEAVE' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            مرخصی روزانه
                          </button>
                          <button
                            type="button"
                            onClick={() => setLeaveSubCategory('HOURLY_PASS')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all ${
                              leaveSubCategory === 'HOURLY_PASS' ? 'bg-amber-600 text-white shadow-sm' : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            پاس ساعتی
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* مرخصی روزانه */}
                    {leaveSubCategory === 'DAILY_LEAVE' && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="text-[10px] font-black text-slate-500">نوع مرخصی روزانه</label>
                            <select 
                              className="w-full p-3 bg-slate-50 rounded-2xl font-black text-xs outline-none border focus:ring-2 focus:ring-rose-500 transition-all" 
                              value={reqForm.dailyType} 
                              onChange={e => setReqForm({...reqForm, dailyType: e.target.value})}
                            >
                              <option value="استحقاقی">استحقاقی</option>
                              <option value="استعلاجی">استعلاجی</option>
                              <option value="بدون حقوق">بدون حقوق</option>
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] font-black text-slate-500">تعداد روز</label>
                            <input 
                              type="number" 
                              min="1" 
                              className="w-full p-3 bg-slate-50 rounded-2xl font-bold font-mono text-center outline-none border focus:ring-2 focus:ring-rose-500 transition-all" 
                              value={reqForm.days} 
                              onChange={e => setReqForm({...reqForm, days: Math.max(1, parseInt(e.target.value) || 1)})} 
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <ShamsiDatePicker
                              label="از تاریخ"
                              value={reqForm.startDate}
                              onChange={d => setReqForm({...reqForm, startDate: d})}
                              theme="rose"
                              className="w-full"
                              inputClassName="p-2.5 bg-slate-50 border-slate-200"
                            />
                          </div>
                          <div className="space-y-1">
                            <ShamsiDatePicker
                              label="تا تاریخ"
                              value={reqForm.endDate}
                              onChange={d => setReqForm({...reqForm, endDate: d})}
                              theme="rose"
                              className="w-full"
                              inputClassName="p-2.5 bg-slate-50 border-slate-200"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* پاس ساعتی */}
                    {leaveSubCategory === 'HOURLY_PASS' && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="text-[10px] font-black text-slate-500">نوع پاس ساعتی</label>
                            <select 
                              className="w-full p-3 bg-slate-50 rounded-2xl font-black text-xs outline-none border focus:ring-2 focus:ring-amber-500 transition-all" 
                              value={reqForm.passType} 
                              onChange={e => setReqForm({...reqForm, passType: e.target.value})}
                            >
                              <option value="شخصی">شخصی</option>
                              <option value="اداری">اداری</option>
                            </select>
                          </div>
                          <div className="space-y-1">
                            <ShamsiDatePicker
                              label="تاریخ پاس"
                              value={reqForm.date}
                              onChange={d => setReqForm({...reqForm, date: d})}
                              theme="amber"
                              className="w-full"
                              inputClassName="p-2.5 bg-slate-50 border-slate-200"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="text-[10px] font-black text-slate-500">شروع پاس (ساعت:دقیقه)</label>
                            <div className="flex gap-1">
                              <input 
                                type="number" 
                                min="0" 
                                max="23" 
                                className="w-1/2 p-2.5 bg-slate-50 rounded-xl font-bold font-mono text-center outline-none border focus:ring-2 focus:ring-amber-500 transition-all" 
                                placeholder="س" 
                                value={reqForm.passStartH !== undefined ? reqForm.passStartH : 8} 
                                onChange={e => setReqForm({...reqForm, passStartH: Math.max(0, parseInt(e.target.value) || 0)})} 
                              />
                              <input 
                                type="number" 
                                min="0" 
                                max="59" 
                                className="w-1/2 p-2.5 bg-slate-50 rounded-xl font-bold font-mono text-center outline-none border focus:ring-2 focus:ring-amber-500 transition-all" 
                                placeholder="د" 
                                value={reqForm.passStartM !== undefined ? reqForm.passStartM : 0} 
                                onChange={e => setReqForm({...reqForm, passStartM: Math.max(0, Math.min(59, parseInt(e.target.value) || 0))})} 
                              />
                            </div>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] font-black text-slate-500">پایان پاس (ساعت:دقیقه)</label>
                            <div className="flex gap-1">
                              <input 
                                type="number" 
                                min="0" 
                                max="23" 
                                className="w-1/2 p-2.5 bg-slate-50 rounded-xl font-bold font-mono text-center outline-none border focus:ring-2 focus:ring-amber-500 transition-all" 
                                placeholder="س" 
                                value={reqForm.passEndH !== undefined ? reqForm.passEndH : 10} 
                                onChange={e => setReqForm({...reqForm, passEndH: Math.max(0, parseInt(e.target.value) || 0)})} 
                              />
                              <input 
                                type="number" 
                                min="0" 
                                max="59" 
                                className="w-1/2 p-2.5 bg-slate-50 rounded-xl font-bold font-mono text-center outline-none border focus:ring-2 focus:ring-amber-500 transition-all" 
                                placeholder="د" 
                                value={reqForm.passEndM !== undefined ? reqForm.passEndM : 0} 
                                onChange={e => setReqForm({...reqForm, passEndM: Math.max(0, Math.min(59, parseInt(e.target.value) || 0))})} 
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="text-[10px] font-black text-slate-500">توضیحات</label>
                      <textarea 
                        className="w-full p-3 bg-slate-50 rounded-2xl font-bold text-xs outline-none border focus:ring-2 focus:ring-rose-500 transition-all" 
                        rows={2} 
                        placeholder="توضیحات مرخصی یا پاس..." 
                        value={reqForm.desc} 
                        onChange={e => setReqForm({...reqForm, desc: e.target.value})} 
                      />
                    </div>

                    <button 
                      disabled={syncing} 
                      className={`w-full text-white p-4 rounded-2xl font-black text-xs flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-all disabled:opacity-50 ${
                        leaveSubCategory === 'DAILY_LEAVE' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
                      }`}
                    >
                      {syncing ? <RefreshCcw className="animate-spin" size={16} /> : <CalendarDays size={16}/>}
                      {leaveSubCategory === 'DAILY_LEAVE' ? 'ثبت مرخصی روزانه' : 'ثبت پاس ساعتی'}
                    </button>
                  </form>
                )}

                </div>
            </div>
          </div>
        </div>
      )}

      {/* بخش تقویم کاری ماهانه، شیفت‌ها و تعطیلات */}
      {activeTab === 'CALENDAR' && currentUser && (
        <WorkCalendar
          currentUser={currentUser}
          requests={myRequests}
          onOpenCorrectionModal={(date, defaultType) => openNewCorrectionForDate(date, defaultType)}
        />
      )}

      {/* بخش تاریخچه کامل تردد (شامل دو بخش: تاریخچه ریز ترددها و خلاصه کارکرد ماه‌های قبل) */}
      {activeTab === 'FULL_HISTORY' && (
        <div className="space-y-6 animate-in fade-in">
          {/* هدر بخش تاریخچه به همراه تب‌های انتخاب زیربخش */}
          <div className="bg-white p-6 md:p-8 rounded-[3rem] shadow-sm border border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl md:text-2xl font-black text-slate-800 flex items-center gap-2.5">
                <History className="text-emerald-600" size={26}/>
                تاریخچه تردد و عملکرد پرسنل
              </h2>
              <p className="text-xs text-slate-400 font-bold mt-1">
                مشاهده ریز ترددهای روزانه، ثبت و ویرایش تردد، و آرشیو کارکرد ماه‌های گذشته
              </p>
            </div>

            {/* سوییچ زیرتب‌های تاریخچه: ریز ترددها / خلاصه کارکرد ماه‌های قبل */}
            <div className="flex bg-slate-100 p-1.5 rounded-2xl gap-1 self-start md:self-auto">
              <button
                type="button"
                onClick={() => setHistorySubTab('DETAILED_LOGS')}
                className={`py-2.5 px-4 rounded-xl text-xs font-black transition-all flex items-center gap-2 ${
                  historySubTab === 'DETAILED_LOGS'
                    ? 'bg-emerald-600 text-white shadow-md'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <Clock size={16}/> تاریخچه ریز ترددها
              </button>
              <button
                type="button"
                onClick={() => setHistorySubTab('PAST_MONTHS_SUMMARY')}
                className={`py-2.5 px-4 rounded-xl text-xs font-black transition-all flex items-center gap-2 ${
                  historySubTab === 'PAST_MONTHS_SUMMARY'
                    ? 'bg-slate-800 text-white shadow-md'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <TrendingUp size={16}/> خلاصه کارکرد ماه‌های قبل
                {pastMonthsStats.length > 0 && (
                  <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-black ${
                    historySubTab === 'PAST_MONTHS_SUMMARY' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                  }`}>
                    {pastMonthsStats.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* بخش اول: خلاصه کارکرد ماه‌های قبل (انتقال خودکار عملکرد بعد از پایان هر ماه) */}
          {historySubTab === 'PAST_MONTHS_SUMMARY' && (
            <div className="space-y-6 animate-in fade-in">
              {pastMonthsStats.length === 0 ? (
                <div className="bg-white p-12 rounded-[3rem] shadow-sm border border-slate-100 text-center space-y-4">
                  <div className="w-16 h-16 bg-slate-100 text-slate-400 rounded-3xl flex items-center justify-center mx-auto">
                    <TrendingUp size={30} />
                  </div>
                  <h3 className="text-base font-black text-slate-700">هنوز ماهی به پایان نرسیده است</h3>
                  <p className="text-xs text-slate-400 font-bold max-w-md mx-auto leading-relaxed">
                    خلاصه عملکرد ماه جاری در تب «میز کار» نمایش داده می‌شود و پس از پایان هر ماه به صورت خودکار به عنوان سابقه به این بخش منتقل خواهد شد.
                  </p>
                </div>
              ) : (
                <>
                  {/* نوار انتخاب ماه گذشته */}
                  <div className="bg-white p-5 rounded-[2.5rem] shadow-sm border border-slate-100 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-2">
                      <CalendarDays size={18} className="text-indigo-600"/>
                      <span className="text-xs font-black text-slate-700">انتخاب ماه گذشته:</span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {pastMonthsStats.map((stats) => {
                        const key = `${stats.year}-${stats.month}`;
                        const isSelected = activePastMonthStats && `${activePastMonthStats.year}-${activePastMonthStats.month}` === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setSelectedPastMonthKey(key)}
                            className={`px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 ${
                              isSelected
                                ? 'bg-indigo-600 text-white shadow-md'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            }`}
                          >
                            <span>{stats.monthName} {stats.year}</span>
                            {stats.hasActivity && (
                              <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-white' : 'bg-emerald-500'}`}></span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* کارت‌های خلاصه عملکرد ماه گذشته انتخاب‌شده (دقیقاً مشابه ساختار میز کار بر پایه تم تیره اصیل و فلت) */}
                  {activePastMonthStats && (
                    <div className="bg-slate-900 text-white p-6 md:p-8 rounded-[3rem] shadow-xl border border-slate-800 space-y-6">
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-5 border-b border-slate-800 gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center border border-indigo-500/30">
                            <TrendingUp size={22} />
                          </div>
                          <div>
                            <h3 className="text-base md:text-lg font-black text-white tracking-tight">
                              خلاصه عملکرد ماه <span className="text-indigo-400">{activePastMonthStats.monthName} {activePastMonthStats.year}</span> (پایان‌یافته)
                            </h3>
                            <p className="text-[11px] font-bold text-slate-400">
                              آرشیو رسمی کارکرد، مرخصی و پاس‌های ثبت‌شده از تاریخ {activePastMonthStats.startDate} تا {activePastMonthStats.endDate}
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-black bg-slate-800 px-3.5 py-1.5 rounded-xl border border-slate-700 text-indigo-400 font-mono">
                          {activePastMonthStats.monthName} {activePastMonthStats.year}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        {/* ۱. کارکرد کل ماه گذشته */}
                        <div className="bg-slate-800/90 p-5 rounded-3xl border border-slate-700/80 hover:border-emerald-500/40 transition-all flex flex-col justify-between">
                          <div className="flex items-center justify-between text-slate-400 mb-2">
                            <span className="text-xs font-black text-slate-200">کارکرد کل ماه</span>
                            <Clock size={18} className="text-emerald-400" />
                          </div>
                          <div className="text-base md:text-xl font-black text-emerald-400 font-mono my-1">
                            {activePastMonthStats.formattedWork}
                          </div>
                          <div className="text-[10px] font-bold text-slate-400 flex items-center justify-between border-t border-slate-700/60 pt-2 mt-1">
                            <span>حضوری: {activePastMonthStats.formattedPhysicalWork}</span>
                            <span>دورکاری: {activePastMonthStats.formattedRemote}</span>
                          </div>
                        </div>

                        {/* ۲. مرخصی استفاده شده ماه گذشته */}
                        <div className="bg-slate-800/90 p-5 rounded-3xl border border-slate-700/80 hover:border-rose-500/40 transition-all flex flex-col justify-between">
                          <div className="flex items-center justify-between text-slate-400 mb-2">
                            <span className="text-xs font-black text-slate-200">مرخصی استفاده شده</span>
                            <CalendarDays size={18} className="text-rose-400" />
                          </div>
                          <div className="text-base md:text-xl font-black text-rose-400 font-mono my-1">
                            {activePastMonthStats.dailyLeaveDays} <span className="text-xs font-bold text-slate-300">روز</span>
                          </div>
                          <div className="text-[10px] font-bold text-slate-400 border-t border-slate-700/60 pt-2 mt-1">
                            مرخصی‌های تاییدشده ماه
                          </div>
                        </div>

                        {/* ۳. پاس استفاده شده ماه گذشته */}
                        <div className="bg-slate-800/90 p-5 rounded-3xl border border-slate-700/80 hover:border-amber-500/40 transition-all flex flex-col justify-between">
                          <div className="flex items-center justify-between text-slate-400 mb-2">
                            <span className="text-xs font-black text-slate-200">پاس استفاده شده</span>
                            <Coffee size={18} className="text-amber-400" />
                          </div>
                          <div className="text-base md:text-xl font-black text-amber-400 font-mono my-1">
                            {activePastMonthStats.formattedPass}
                          </div>
                          <div className="text-[10px] font-bold text-slate-400 border-t border-slate-700/60 pt-2 mt-1">
                            مجموع پاس حضوری و ساعتی
                          </div>
                        </div>

                        {/* ۴. دورکاری ماه گذشته */}
                        <div className="bg-slate-800/90 p-5 rounded-3xl border border-slate-700/80 hover:border-teal-500/40 transition-all flex flex-col justify-between">
                          <div className="flex items-center justify-between text-slate-400 mb-2">
                            <span className="text-xs font-black text-slate-200">میزان دورکاری</span>
                            <Home size={18} className="text-teal-400" />
                          </div>
                          <div className="text-base md:text-xl font-black text-teal-400 font-mono my-1">
                            {activePastMonthStats.formattedRemote}
                          </div>
                          <div className="text-[10px] font-bold text-slate-400 border-t border-slate-700/60 pt-2 mt-1">
                            دورکاری‌های تاییدشده ماه
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* جدول مقایسه‌ای و آرشیو تمام ماه‌های گذشته */}
                  <div className="bg-white p-6 md:p-8 rounded-[3rem] shadow-sm border border-slate-100 space-y-4">
                    <h4 className="text-base font-black text-slate-800 flex items-center gap-2 border-b pb-3">
                      <Calendar size={18} className="text-slate-600"/>
                      آرشیو عملکرد کلی ماه‌های گذشته
                    </h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-50 text-slate-500 border-b">
                          <tr>
                            <th className="p-3.5 font-black rounded-r-2xl">ماه و سال</th>
                            <th className="p-3.5 font-black text-center">کارکرد کل</th>
                            <th className="p-3.5 font-black text-center">حضور فیزیکی</th>
                            <th className="p-3.5 font-black text-center">دورکاری تاییدشده</th>
                            <th className="p-3.5 font-black text-center">مرخصی روزانه</th>
                            <th className="p-3.5 font-black text-center">پاس ساعتی</th>
                            <th className="p-3.5 font-black text-center rounded-l-2xl">عملیات</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pastMonthsStats.map((stats) => {
                            const key = `${stats.year}-${stats.month}`;
                            const isSelected = activePastMonthStats && `${activePastMonthStats.year}-${activePastMonthStats.month}` === key;
                            return (
                              <tr 
                                key={key}
                                className={`border-b border-slate-50 hover:bg-slate-50/70 transition-all ${
                                  isSelected ? 'bg-indigo-50/40 font-bold' : ''
                                }`}
                              >
                                <td className="p-3.5 font-black text-slate-800">
                                  <div className="flex items-center gap-2">
                                    <span className={`w-2 h-2 rounded-full ${stats.hasActivity ? 'bg-emerald-500' : 'bg-slate-300'}`}></span>
                                    <span>{stats.monthName} {stats.year}</span>
                                  </div>
                                </td>
                                <td className="p-3.5 font-mono font-black text-emerald-600 text-center">{stats.formattedWork}</td>
                                <td className="p-3.5 font-mono text-slate-600 text-center">{stats.formattedPhysicalWork}</td>
                                <td className="p-3.5 font-mono text-teal-600 text-center">{stats.formattedRemote}</td>
                                <td className="p-3.5 font-mono text-rose-600 text-center">{stats.dailyLeaveDays} روز</td>
                                <td className="p-3.5 font-mono text-amber-600 text-center">{stats.formattedPass}</td>
                                <td className="p-3.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedPastMonthKey(key)}
                                    className="px-3 py-1 bg-slate-100 hover:bg-indigo-600 hover:text-white rounded-lg text-[11px] font-black transition-all"
                                  >
                                    مشاهده کارت‌ها
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* بخش دوم: تاریخچه ریز ترددها (یک سطر به ازای هر تاریخ با دکمه ویرایش، ثبت مجزا، و تغییر رنگ ساعت بر اساس تایید مدیر) */}
          {historySubTab === 'DETAILED_LOGS' && (
            <div className="space-y-6 animate-in fade-in">
              {/* نوار ابزار بالا: دکمه ثبت درخواست اصلاح تردد جدید، فیلترها، و راهنمای رنگ‌ها */}
              <div className="bg-white p-6 rounded-[2.5rem] shadow-sm border border-slate-100 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  {/* دکمه اختصاصی ثبت درخواست اصلاح تردد / ثبت تردد جدید */}
                  <button
                    type="button"
                    onClick={() => openNewCorrectionForDate(getShamsiDate(), LogType.CLOCK_IN)}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-3 rounded-2xl font-black text-xs flex items-center justify-center gap-2 shadow-lg hover:shadow-indigo-200 transition-all active:scale-95"
                  >
                    <Plus size={16}/> ثبت درخواست اصلاح یا تردد جدید
                  </button>

                  {/* فیلتر تاریخ‌های ریز ترددها */}
                  <div className="flex items-center gap-1.5 bg-slate-100 p-1.5 rounded-2xl">
                    <button
                      type="button"
                      onClick={() => setHistoryDateFilter('ALL')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all ${
                        historyDateFilter === 'ALL' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      تمام روزها
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryDateFilter('CURRENT_MONTH')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all ${
                        historyDateFilter === 'CURRENT_MONTH' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      ماه جاری
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryDateFilter('LAST_30_DAYS')}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all ${
                        historyDateFilter === 'LAST_30_DAYS' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      ۳۰ روز اخیر
                    </button>
                  </div>
                </div>

                {/* راهنمای رنگ‌های وضعیت ساعت ثبت شده بر اساس تایید مدیر */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-3 text-[11px] font-bold text-slate-500">
                  <span className="text-slate-700 font-black">راهنمای وضعیت رنگ‌ها:</span>
                  <div className="flex items-center gap-1.5 bg-emerald-50 text-emerald-800 px-2.5 py-1 rounded-lg border border-emerald-200">
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    <span>سبز: تایید شده توسط مدیر</span>
                  </div>
                  <div className="flex items-center gap-1.5 bg-amber-50 text-amber-900 px-2.5 py-1 rounded-lg border border-amber-300">
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                    <span>زرد: در انتظار تایید مدیر</span>
                  </div>
                  <div className="flex items-center gap-1.5 bg-rose-50 text-rose-800 px-2.5 py-1 rounded-lg border border-rose-300">
                    <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                    <span>قرمز: درخواست اصلاح رد شده</span>
                  </div>
                  <div className="flex items-center gap-1.5 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200">
                    <span className="w-2 h-2 rounded-full bg-slate-400"></span>
                    <span>خاکستری: ثبت عادی</span>
                  </div>
                </div>
              </div>

              {/* لیست تاریخچه ریز ترددها: هر تاریخ در یک خط افقی */}
              <div className="space-y-3">
                {detailedDayRows.map(row => (
                  <div 
                    key={row.date} 
                    className="p-4 md:p-5 bg-white rounded-3xl border border-slate-100 hover:border-slate-300 hover:shadow-sm transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    {/* ستون تاریخ و روز هفته */}
                    <div className="flex items-center gap-3 min-w-[210px]">
                      <div className={`w-2 h-10 rounded-full ${
                        row.isFriday ? 'bg-amber-400' : row.hasIncompleteIssue ? 'bg-rose-500' : 'bg-emerald-500'
                      }`}></div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-black text-sm text-slate-800">{row.date}</span>
                          <span className={`text-[10px] font-black px-2 py-0.5 rounded-md ${
                            row.isFriday ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-slate-100 text-slate-600'
                          }`}>
                            {row.dayName} {row.isFriday && '(تعطیل)'}
                          </span>
                        </div>
                        {row.hasIncompleteIssue && (
                          <span className="text-[10px] font-black text-rose-600 flex items-center gap-1 mt-0.5">
                            <AlertTriangle size={11} className="text-rose-500"/> تردد ناقص نیاز به تکمیل
                          </span>
                        )}
                      </div>
                    </div>

                    {/* زنجیره ساعات تردد در یک خط (ورودها، خروج‌ها، پاس‌ها با دکمه ویرایش و رنگ وضعیت) */}
                    <div className="flex-1 flex flex-wrap items-center gap-2">
                      {/* نمایش لاگ‌های ثبت‌شده برای این تاریخ */}
                      {row.logs.map((item, idx) => {
                        const typeMap: Record<string, string> = {
                          [LogType.CLOCK_IN]: 'ورود',
                          [LogType.CLOCK_OUT]: 'خروج',
                          [LogType.HOURLY_LEAVE_START]: 'شروع پاس',
                          [LogType.HOURLY_LEAVE_END]: 'پایان پاس'
                        };
                        const typeLabel = typeMap[item.type] || item.type;

                        return (
                          <div 
                            key={item.id || idx}
                            className={`px-3 py-1.5 rounded-xl border flex items-center gap-2 transition-all ${
                              item.requestStatus === 'PENDING'
                                ? 'bg-amber-50 text-amber-900 border-amber-300 ring-2 ring-amber-400/40'
                                : (item.requestStatus === 'APPROVED' || item.is_manual)
                                ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                                : item.requestStatus === 'REJECTED'
                                ? 'bg-rose-50 text-rose-900 border-rose-300'
                                : 'bg-slate-50 text-slate-800 border-slate-200'
                            }`}
                          >
                            <span className="text-[10px] font-bold text-slate-500">{typeLabel}:</span>
                            <span className="font-mono font-black text-xs">{item.time}</span>

                            {/* برچسب‌های وضعیت تایید/در انتظار/رد */}
                            {item.requestStatus === 'PENDING' && (
                              <span 
                                className="text-[9px] font-black bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full flex items-center gap-1 animate-pulse" 
                                title={`درخواست اصلاح به ${item.requestedTime} در انتظار تایید مدیر است`}
                              >
                                ⏳ در انتظار ({item.requestedTime})
                              </span>
                            )}
                            {(item.requestStatus === 'APPROVED' || item.is_manual) && (
                              <span 
                                className="text-[9px] font-black bg-emerald-200 text-emerald-900 px-2 py-0.5 rounded-full flex items-center gap-0.5" 
                                title="این تردد توسط مدیر تایید شده است"
                              >
                                <Check size={10}/> تایید مدیر
                              </span>
                            )}
                            {item.requestStatus === 'REJECTED' && (
                              <span 
                                className="text-[9px] font-black bg-rose-200 text-rose-900 px-2 py-0.5 rounded-full flex items-center gap-0.5" 
                                title={item.rejectionReason ? `علت رد: ${item.rejectionReason}` : 'درخواست اصلاح رد شد'}
                              >
                                <X size={10}/> رد شد
                              </span>
                            )}

                            {/* دکمه ویرایش (و حذف در صورت در انتظار/رد شدن) */}
                            {item.matchingRequest && (item.requestStatus === 'PENDING' || item.requestStatus === 'REJECTED') ? (
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => openEditCorrectionRequest(item.matchingRequest!)}
                                  className="p-1 hover:bg-white rounded-lg text-indigo-600 hover:text-indigo-800 transition-all border border-transparent hover:border-slate-200"
                                  title="ویرایش درخواست اصلاح ثبت‌شده"
                                >
                                  <Edit2 size={13} />
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingReqId === item.matchingRequest.id}
                                  onClick={() => handleDeleteRequest(item.matchingRequest!)}
                                  className="p-1 hover:bg-white rounded-lg text-rose-500 hover:text-rose-700 transition-all border border-transparent hover:border-rose-200 disabled:opacity-40"
                                  title="حذف درخواست اصلاح"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openEditCorrection(item, row.date)}
                                className="p-1 hover:bg-white rounded-lg text-indigo-600 hover:text-indigo-800 transition-all border border-transparent hover:border-slate-200"
                                title="درخواست ویرایش / اصلاح این ساعت"
                              >
                                <Edit2 size={13} />
                              </button>
                            )}
                          </div>
                        );
                      })}

                      {/* نمایش ترددهای ثبت‌نشده با دکمه‌های ثبت مجزا */}
                      {row.unrecorded.map((unrec, idx) => (
                        <div key={unrec.matchingRequest?.id || `${row.date}-${unrec.type}-${idx}`} className="flex items-center gap-1">
                          {unrec.requestStatus === 'PENDING' ? (
                            <div className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 flex items-center gap-2">
                              <span className="text-[10px] font-bold">{unrec.label}:</span>
                              <span className="font-mono font-black text-xs">{unrec.requestedTime}</span>
                              <span className="text-[9px] font-black bg-amber-200 px-2 py-0.5 rounded-full animate-pulse">
                                ⏳ در انتظار تایید مدیر
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  unrec.matchingRequest
                                    ? openEditCorrectionRequest(unrec.matchingRequest)
                                    : openNewCorrectionForDate(row.date, unrec.type)
                                }
                                className="p-1 hover:bg-white rounded-lg text-amber-800 transition-all"
                                title="ویرایش ساعت درخواستی"
                              >
                                <Edit2 size={12} />
                              </button>
                              {unrec.matchingRequest && (
                                <button
                                  type="button"
                                  disabled={deletingReqId === unrec.matchingRequest.id}
                                  onClick={() => handleDeleteRequest(unrec.matchingRequest!)}
                                  className="p-1 hover:bg-white rounded-lg text-rose-600 transition-all disabled:opacity-40"
                                  title="حذف درخواست"
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          ) : unrec.requestStatus === 'REJECTED' ? (
                            <div
                              className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 flex items-center gap-2"
                              title={unrec.rejectionReason ? `علت رد: ${unrec.rejectionReason}` : 'درخواست رد شده است'}
                            >
                              <span className="text-[10px] font-bold">{unrec.label}:</span>
                              {unrec.requestedTime && (
                                <span className="font-mono font-black text-xs line-through opacity-70">{unrec.requestedTime}</span>
                              )}
                              <span className="text-[9px] font-black bg-rose-200 px-2 py-0.5 rounded-full">رد شد</span>
                              <button
                                type="button"
                                onClick={() =>
                                  unrec.matchingRequest
                                    ? openEditCorrectionRequest(unrec.matchingRequest)
                                    : openNewCorrectionForDate(row.date, unrec.type)
                                }
                                className="text-[10px] font-black text-rose-700 hover:text-rose-900 underline"
                              >
                                ویرایش / ارسال مجدد
                              </button>
                              {unrec.matchingRequest && (
                                <button
                                  type="button"
                                  disabled={deletingReqId === unrec.matchingRequest.id}
                                  onClick={() => handleDeleteRequest(unrec.matchingRequest!)}
                                  className="p-1 hover:bg-white rounded-lg text-rose-600 transition-all disabled:opacity-40"
                                  title="حذف درخواست رد شده"
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openNewCorrectionForDate(row.date, unrec.type)}
                              className={`px-3 py-1.5 rounded-xl border border-dashed text-xs font-black flex items-center gap-1.5 transition-all ${
                                unrec.type === LogType.CLOCK_IN 
                                  ? 'border-emerald-300 bg-emerald-50/50 text-emerald-700 hover:bg-emerald-100'
                                  : unrec.type === LogType.CLOCK_OUT
                                  ? 'border-rose-300 bg-rose-50/50 text-rose-700 hover:bg-rose-100'
                                  : 'border-amber-300 bg-amber-50/50 text-amber-700 hover:bg-amber-100'
                              }`}
                            >
                              <Plus size={13} />
                              <span>ثبت {unrec.label}</span>
                            </button>
                          )}
                        </div>
                      ))}

                      {/* دکمه ثبت تردد دلخواه / اضافی برای این روز */}
                      <button
                        type="button"
                        onClick={() => openNewCorrectionForDate(row.date, LogType.CLOCK_IN)}
                        className="px-2.5 py-1.5 hover:bg-slate-100 rounded-xl text-slate-400 hover:text-slate-700 border border-dashed border-slate-300 text-[11px] font-bold flex items-center gap-1 transition-all"
                        title="ثبت تردد جدید یا اضافه برای این تاریخ"
                      >
                        <Plus size={12} />
                        <span>تردد دلخواه</span>
                      </button>
                    </div>

                    {/* جمع کارکرد خالص آن روز */}
                    <div className="text-left shrink-0 border-t lg:border-t-0 pt-2 lg:pt-0 border-slate-100">
                      <span className="text-[10px] font-bold text-slate-400 block">کارکرد روز:</span>
                      <span className="text-xs font-mono font-black text-slate-700">{row.dayWorkFormatted}</span>
                    </div>
                  </div>
                ))}

                {detailedDayRows.length === 0 && (
                  <div className="p-12 text-center text-slate-400 font-bold text-xs bg-white rounded-3xl border border-dashed">
                    هیچ رکوردی برای نمایش در این بازه یافت نشد.
                  </div>
                )}
              </div>
            </div>
          )}

        </div>
      )}

      {/* بخش وضعیت ثبتی‌ها و درخواست‌ها */}
      {activeTab === 'REQUEST_STATUS' && (() => {
        const filteredRequests = myRequests.filter(r => {
          if (statusFilter === 'ALL') return true;
          if (statusFilter === 'REMOTE_WORK') return r.type === 'REMOTE_WORK';
          if (statusFilter === 'LEAVE') return r.type === 'DAILY_LEAVE' || r.type === 'HOURLY_PASS';
          if (statusFilter === 'CORRECT_LOG') return r.type === 'CORRECT_LOG';
          return true;
        });

        return (
          <div className="bg-white p-8 rounded-[3rem] shadow-sm border border-slate-100 animate-in fade-in space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between border-b pb-4 gap-4">
              <div>
                <h3 className="text-xl font-black text-slate-800 flex items-center gap-2">
                  <Send className="text-indigo-600" size={24}/> پیگیری ثبتی‌ها و درخواست‌های من
                </h3>
                <p className="text-xs text-slate-400 font-bold mt-1">
                  مشاهده وضعیت تایید یا رد ثبتی‌های دورکاری، مرخصی و درخواست‌های اصلاح تردد
                </p>
              </div>

              {/* فیلتر نوع */}
              <div className="flex bg-slate-100 p-1 rounded-2xl gap-1">
                <button
                  onClick={() => setStatusFilter('ALL')}
                  className={`px-3 py-1.5 rounded-xl font-black text-xs transition-all ${
                    statusFilter === 'ALL' ? 'bg-slate-800 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  همه ({myRequests.length})
                </button>
                <button
                  onClick={() => setStatusFilter('REMOTE_WORK')}
                  className={`px-3 py-1.5 rounded-xl font-black text-xs transition-all ${
                    statusFilter === 'REMOTE_WORK' ? 'bg-teal-600 text-white' : 'text-teal-700 hover:bg-teal-50'
                  }`}
                >
                  ثبت دورکاری
                </button>
                <button
                  onClick={() => setStatusFilter('LEAVE')}
                  className={`px-3 py-1.5 rounded-xl font-black text-xs transition-all ${
                    statusFilter === 'LEAVE' ? 'bg-rose-600 text-white' : 'text-rose-700 hover:bg-rose-50'
                  }`}
                >
                  ثبت مرخصی
                </button>
                <button
                  onClick={() => setStatusFilter('CORRECT_LOG')}
                  className={`px-3 py-1.5 rounded-xl font-black text-xs transition-all ${
                    statusFilter === 'CORRECT_LOG' ? 'bg-indigo-600 text-white' : 'text-indigo-700 hover:bg-indigo-50'
                  }`}
                >
                  درخواست اصلاح تردد
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {filteredRequests.map((r, i) => {
                const getRejectionReasonLocal = () => {
                  if (r.rejection_reason) return r.rejection_reason;
                  if (!r.description) return '';
                  const match = r.description.match(/\[علت رد:\s*([^\]]+)\]/);
                  return match ? match[1] : '';
                };
                const rejectReason = getRejectionReasonLocal();

                const typeLabels: Record<string, { label: string; bg: string; text: string }> = {
                  'REMOTE_WORK': { label: 'ثبت دورکاری', bg: 'bg-teal-50 border-teal-200', text: 'text-teal-700' },
                  'HOURLY_PASS': { label: 'ثبت پاس ساعتی', bg: 'bg-amber-50 border-amber-200', text: 'text-amber-700' },
                  'DAILY_LEAVE': { label: 'ثبت مرخصی روزانه', bg: 'bg-rose-50 border-rose-200', text: 'text-rose-700' },
                  'CORRECT_LOG': { label: 'درخواست اصلاح تردد', bg: 'bg-indigo-50 border-indigo-200', text: 'text-indigo-700' }
                };

                const typeInfo = typeLabels[r.type] || { label: r.type, bg: 'bg-slate-50 border-slate-200', text: 'text-slate-700' };
                
                return (
                  <div key={r.id || i} className="p-6 bg-slate-50/80 rounded-[2.5rem] border relative overflow-hidden group hover:bg-white hover:shadow-md transition-all text-right flex flex-col justify-between">
                    <div className={`absolute top-0 right-0 w-1.5 h-full ${r.status === 'APPROVED' ? 'bg-emerald-500' : r.status === 'REJECTED' ? 'bg-rose-500' : 'bg-amber-400'}`}></div>
                    
                    <div>
                      <div className="flex justify-between items-center mb-3">
                        <span className={`text-[10px] font-black px-2.5 py-1 rounded-xl border ${typeInfo.bg} ${typeInfo.text}`}>
                          {typeInfo.label}
                        </span>
                        <span className={`text-[9px] font-black px-3 py-1 rounded-full ${
                          r.status === 'APPROVED' ? 'bg-emerald-500 text-white' : 
                          r.status === 'REJECTED' ? 'bg-rose-500 text-white' : 
                          'bg-amber-100 text-amber-900 border border-amber-200'
                        }`}>
                          {r.status === 'APPROVED' ? 'تایید شد' : r.status === 'REJECTED' ? 'رد شد' : 'در انتظار بررسی'}
                        </span>
                      </div>

                      <p className="text-xs font-black text-slate-800 font-mono">تاریخ: {r.shamsi_date}</p>
                      <p className="text-xs text-slate-500 font-bold mt-2 bg-white/70 p-3 rounded-2xl border border-slate-100 leading-relaxed">
                        {r.description ? r.description.replace(/^\[CORRECT_LOG:[^\]]+\]\s*/, '') : '---'}
                      </p>
                    </div>

                    <div>
                      {r.status === 'REJECTED' && rejectReason && (
                        <div className="mt-3 text-xs font-black text-rose-600 bg-rose-50 p-3 rounded-2xl border border-rose-100 flex flex-col gap-1 text-right">
                          <span className="text-[9px] font-black uppercase text-rose-400">علت رد شدن درخواست:</span>
                          <span>{rejectReason}</span>
                        </div>
                      )}

                      {(r.status === 'PENDING' || r.status === 'REJECTED') && (
                        <div className="mt-4 pt-3 border-t border-slate-200/70 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditGeneralRequest(r)}
                            className="flex-1 bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-200 px-3 py-2 rounded-xl text-[11px] font-black flex items-center justify-center gap-1.5 transition-all"
                          >
                            <Edit2 size={13} />
                            {r.status === 'REJECTED' ? 'ویرایش و ارسال مجدد' : 'ویرایش'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingReqId === r.id}
                            onClick={() => handleDeleteRequest(r)}
                            className="bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 px-3 py-2 rounded-xl text-[11px] font-black flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
                          >
                            <Trash2 size={13} />
                            {deletingReqId === r.id ? 'در حال حذف...' : 'حذف'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {filteredRequests.length === 0 && (
                <div className="col-span-full p-12 text-center text-slate-400 font-bold text-xs bg-slate-50 rounded-3xl border border-dashed">
                  موردی در این دسته یافت نشد.
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* بخش پیام‌های مدیر */}
      {activeTab === 'MESSAGES' && (
        <div className="bg-white p-8 rounded-[3rem] shadow-sm border border-slate-100 animate-in fade-in duration-300 space-y-6 text-right">
          <div className="flex items-center justify-between border-b pb-4">
            <h2 className="text-xl font-black text-slate-800 flex items-center gap-2">
              <MessageCircle className="text-emerald-600" size={24} />
              پیام‌های مدیر و گفت‌وگو
            </h2>
            <button 
              onClick={fetchDirectMessages}
              className="text-xs text-slate-400 hover:text-emerald-600 font-bold flex items-center gap-1 transition-all"
            >
              <RefreshCcw size={14} /> به‌روزرسانی
            </button>
          </div>

          {/* هشدار ثابت 48 ساعته */}
          <div className="p-4 bg-amber-50 rounded-2xl border border-amber-200 text-amber-900 text-xs font-bold leading-relaxed flex items-center gap-2">
            <ShieldAlert className="text-amber-600 shrink-0" size={20} />
            <span>پیام‌ها تا ۴۸ ساعت باقی می‌مانند و سپس پاک خواهند شد.</span>
          </div>

          {/* لیست پیام‌ها */}
          <div className="space-y-4 max-h-[400px] overflow-y-auto p-4 bg-slate-50/70 rounded-3xl border custom-scrollbar flex flex-col">
            {directMessages.map((msg) => {
              const isAdmin = msg.sender === 'ADMIN';
              return (
                <div 
                  key={msg.id || msg.timestamp} 
                  className={`flex flex-col max-w-[80%] ${isAdmin ? 'self-start items-start' : 'self-end items-end'}`}
                >
                  <div className={`p-4 rounded-3xl text-xs font-bold leading-relaxed shadow-sm ${
                    isAdmin 
                      ? 'bg-emerald-600 text-white rounded-tr-none' 
                      : 'bg-white text-slate-800 border border-slate-200 rounded-tl-none'
                  }`}>
                    <div className="text-[10px] opacity-75 mb-1 font-black">
                      {isAdmin ? 'مدیر سیستم' : 'شما'}
                    </div>
                    <p className="whitespace-pre-wrap">{msg.message}</p>
                    <div className="text-[9px] opacity-60 mt-2 text-left font-mono">
                      {msg.shamsi_date} | {msg.time}
                    </div>
                  </div>
                </div>
              );
            })}
            {directMessages.length === 0 && (
              <p className="text-center text-slate-400 text-xs py-10 font-bold">هنوز پیامی رد و بدل نشده است.</p>
            )}
          </div>

          {/* فرم ارسال پیام */}
          <form onSubmit={handleSendMessage} className="flex gap-2">
            <input 
              type="text" 
              placeholder="پیام خود را به مدیر بنویسید..." 
              className="flex-1 p-4 bg-slate-50 border rounded-2xl font-bold text-xs outline-none focus:ring-2 focus:ring-emerald-500 transition-all"
              value={newMessageText}
              onChange={e => setNewMessageText(e.target.value)}
            />
            <button 
              type="submit" 
              disabled={loadingMessages || !newMessageText.trim()} 
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-4 rounded-2xl font-black text-xs flex items-center gap-2 shadow-lg transition-all disabled:opacity-50"
            >
              <Send size={16} /> ارسال
            </button>
          </form>
        </div>
      )}

      {/* مودال مشاهده ریز امتیازات مثبت و منفی ماه جاری کارمند */}
      {showScoreModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white p-6 md:p-8 rounded-[2.5rem] shadow-2xl border border-slate-100 w-full max-w-xl max-h-[85vh] flex flex-col text-right rtl animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between border-b pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center border border-amber-500/20">
                  <Award size={22} />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-800">
                    ریز امتیازات ماه جاری شما ({currentMonthScores.monthName} {currentMonthScores.year})
                  </h3>
                  <span className="text-[11px] font-bold text-slate-400">
                    ارزیابی و ثبت‌شده توسط مدیریت سیستم
                  </span>
                </div>
              </div>
              <button
                onClick={() => setShowScoreModal(false)}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-all"
              >
                <X size={18} />
              </button>
            </div>

            {/* کارت خلاصه تراز ماه جاری */}
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/80 my-4 grid grid-cols-3 gap-2 text-center">
              <div className="p-2 rounded-xl bg-white border border-slate-100">
                <span className="text-[10px] font-bold text-slate-400 block mb-1">امتیاز خالص</span>
                <span className={`font-mono text-base font-black ${
                  currentMonthScores.netPoints > 0 ? 'text-emerald-600' : currentMonthScores.netPoints < 0 ? 'text-rose-600' : 'text-slate-700'
                }`}>
                  {currentMonthScores.netPoints > 0 ? `+${currentMonthScores.netPoints}` : currentMonthScores.netPoints}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-white border border-slate-100">
                <span className="text-[10px] font-bold text-slate-400 block mb-1">امتیاز مثبت (+)</span>
                <span className="font-mono text-base font-black text-emerald-600">
                  +{currentMonthScores.positivePoints}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-white border border-slate-100">
                <span className="text-[10px] font-bold text-slate-400 block mb-1">امتیاز منفی (-)</span>
                <span className="font-mono text-base font-black text-rose-600">
                  -{currentMonthScores.negativePoints}
                </span>
              </div>
            </div>

            {/* لیست ریز امتیازات با توضیحات */}
            <div className="flex-1 overflow-y-auto custom-scrollbar space-y-3 pr-1">
              {currentMonthScores.scores.length === 0 ? (
                <div className="text-center py-10 text-slate-400 space-y-2">
                  <Award size={36} className="mx-auto text-slate-300" />
                  <p className="text-xs font-black">هنوز امتیازی برای ماه جاری ثبت نشده است.</p>
                  <p className="text-[11px] text-slate-400 max-w-sm mx-auto">
                    امتیازات تشویقی یا تذکرهای انضباطی به محض ثبت توسط مدیر سیستم، همراه با علت و توضیحات در این قسمت نمایش داده می‌شوند.
                  </p>
                </div>
              ) : (
                currentMonthScores.scores.map(s => {
                  const isPos = s.type === 'POSITIVE';
                  return (
                    <div
                      key={s.id}
                      className={`p-4 rounded-2xl border transition-all ${
                        isPos
                          ? 'bg-emerald-50/60 border-emerald-200/80 text-emerald-950'
                          : 'bg-rose-50/60 border-rose-200/80 text-rose-950'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${
                            isPos ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-rose-100 text-rose-700 border border-rose-200'
                          }`}>
                            {isPos ? <ThumbsUp size={16} /> : <ThumbsDown size={16} />}
                          </div>

                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`text-xs font-black font-mono px-2 py-0.5 rounded-md ${
                                isPos ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                              }`}>
                                {isPos ? `+${s.points} تشویقی` : `-${s.points} تذکر`}
                              </span>
                              <strong className="text-xs font-black text-slate-900">{s.category}</strong>
                            </div>

                            {s.description && (
                              <p className="text-xs text-slate-700 font-bold mt-2 leading-relaxed bg-white/70 p-2.5 rounded-xl border border-black/5">
                                <span className="font-black text-slate-900 ml-1">علت و توضیحات مدیر:</span>
                                {s.description}
                              </p>
                            )}

                            <div className="text-[10px] text-slate-400 font-bold mt-2 flex items-center gap-3">
                              <span>تاریخ: <strong className="font-mono text-slate-600">{s.shamsi_date}</strong></span>
                              {s.time && <span>ساعت: <strong className="font-mono text-slate-600">{s.time}</strong></span>}
                              <span>ثبت‌کننده: {s.registered_by || 'مدیر سیستم'}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setShowScoreModal(false)}
                className="px-6 py-2.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-bold text-xs transition-all"
              >
                متوجه شدم / بستن
              </button>
            </div>
          </div>
        </div>
      )}

      {/* مودال پاپ‌آپ درخواست اصلاح یا ثبت تردد (و ویرایش درخواست در انتظار/رد شده) */}
      {correctionModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-[2.5rem] p-6 md:p-8 max-w-md w-full shadow-2xl border text-right space-y-5 animate-in zoom-in-95">
            <div className="flex items-center justify-between border-b pb-4">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <FileEdit size={18} />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-800">
                    {correctionModal.editingRequestId
                      ? correctionModal.editingFromRejected
                        ? 'ویرایش و ارسال مجدد اصلاح تردد'
                        : 'ویرایش درخواست اصلاح تردد'
                      : correctionModal.isEdit
                      ? 'درخواست اصلاح ساعت ثبت‌شده'
                      : 'ثبت تردد فراموش‌شده'}
                  </h3>
                  <p className="text-[10px] text-slate-400 font-bold">
                    {correctionModal.editingRequestId
                      ? 'پس از ذخیره، درخواست جهت بررسی مجدد برای مدیر ارسال می‌شود'
                      : correctionModal.isEdit
                      ? `ساعت ثبت‌شده قبلی: ${correctionModal.originalTime}`
                      : 'ثبت درخواست جدید جهت تایید مدیر'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCorrectionModal(prev => ({ ...prev, isOpen: false, editingRequestId: undefined, editingFromRejected: false }))}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-all"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCorrectionSubmit} className="space-y-4">
              <div>
                <ShamsiDatePicker
                  label="تاریخ تردد"
                  value={correctionModal.date}
                  onChange={d => setCorrectionModal(prev => ({ ...prev, date: d }))}
                  theme="indigo"
                  className="w-full"
                  inputClassName="p-3 bg-slate-50 border-slate-200"
                  showLongDateSubtitle={true}
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-black text-slate-700">نوع تردد</label>
                <select
                  className="w-full p-3 bg-slate-50 border rounded-2xl font-black text-xs outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                  value={correctionModal.type}
                  onChange={e => setCorrectionModal(prev => ({ ...prev, type: e.target.value as LogType }))}
                >
                  <option value={LogType.CLOCK_IN}>ورود</option>
                  <option value={LogType.CLOCK_OUT}>خروج</option>
                  <option value={LogType.HOURLY_LEAVE_START}>شروع پاس (ساعتی)</option>
                  <option value={LogType.HOURLY_LEAVE_END}>پایان پاس (ساعتی)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-black text-slate-700">ساعت (00 الی 23)</label>
                  <input
                    type="number"
                    min="0"
                    max="23"
                    className="w-full p-3 bg-slate-50 border rounded-2xl font-mono font-bold text-center outline-none focus:ring-2 focus:ring-indigo-500 transition-all text-sm"
                    value={correctionModal.hour}
                    onChange={e => setCorrectionModal(prev => ({ ...prev, hour: Math.max(0, Math.min(23, parseInt(e.target.value) || 0)) }))}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-black text-slate-700">دقیقه (00 الی 59)</label>
                  <input
                    type="number"
                    min="0"
                    max="59"
                    className="w-full p-3 bg-slate-50 border rounded-2xl font-mono font-bold text-center outline-none focus:ring-2 focus:ring-indigo-500 transition-all text-sm"
                    value={correctionModal.minute}
                    onChange={e => setCorrectionModal(prev => ({ ...prev, minute: Math.max(0, Math.min(59, parseInt(e.target.value) || 0)) }))}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-black text-slate-700">علت درخواست اصلاح</label>
                <textarea
                  rows={2}
                  placeholder="علت عدم ثبت به موقع یا نیاز به اصلاح ساعت..."
                  className="w-full p-3 bg-slate-50 border rounded-2xl font-bold text-xs outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                  value={correctionModal.desc}
                  onChange={e => setCorrectionModal(prev => ({ ...prev, desc: e.target.value }))}
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={syncing}
                  className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white p-3.5 rounded-2xl font-black text-xs flex items-center justify-center gap-2 shadow-lg transition-all disabled:opacity-50"
                >
                  {syncing ? <RefreshCcw className="animate-spin" size={16} /> : <Send size={16}/>}
                  {correctionModal.editingRequestId
                    ? correctionModal.editingFromRejected
                      ? 'ذخیره و ارسال مجدد'
                      : 'ذخیره تغییرات'
                    : 'ارسال درخواست به مدیر'}
                </button>
                <button
                  type="button"
                  onClick={() => setCorrectionModal(prev => ({ ...prev, isOpen: false, editingRequestId: undefined, editingFromRejected: false }))}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-3.5 rounded-2xl font-black text-xs transition-all"
                >
                  انصراف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* مودال ویرایش درخواست‌های دورکاری، پاس ساعتی و مرخصی روزانه */}
      {editRequestModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-[2.5rem] p-6 md:p-8 max-w-md w-full shadow-2xl border text-right space-y-5 animate-in zoom-in-95 max-h-[90vh] overflow-y-auto custom-scrollbar">
            <div className="flex items-center justify-between border-b pb-4">
              <div className="flex items-center gap-2">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                  editRequestModal.type === 'REMOTE_WORK'
                    ? 'bg-teal-50 text-teal-600'
                    : editRequestModal.type === 'HOURLY_PASS'
                    ? 'bg-amber-50 text-amber-600'
                    : 'bg-rose-50 text-rose-600'
                }`}>
                  <Edit2 size={18} />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-800">
                    {editRequestModal.fromRejected ? 'ویرایش و ارسال مجدد ' : 'ویرایش '}
                    {getRequestTypeTitle(editRequestModal.type)}
                  </h3>
                  <p className="text-[10px] text-slate-400 font-bold">
                    پس از ذخیره، درخواست در وضعیت «در انتظار بررسی» قرار می‌گیرد
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditRequestModal(prev => ({ ...prev, isOpen: false, requestId: '' }))}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-all"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleUpdateGeneralRequest} className="space-y-4">
              {editRequestModal.type === 'REMOTE_WORK' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-black text-slate-700">ساعت دورکاری</label>
                      <input
                        type="number"
                        min="0"
                        max="23"
                        className="w-full p-3 bg-slate-50 border rounded-2xl font-mono font-bold text-center outline-none focus:ring-2 focus:ring-teal-500 text-sm"
                        value={editRequestModal.h}
                        onChange={e => setEditRequestModal(prev => ({ ...prev, h: Math.max(0, Math.min(23, parseInt(e.target.value) || 0)) }))}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-black text-slate-700">دقیقه دورکاری</label>
                      <input
                        type="number"
                        min="0"
                        max="59"
                        className="w-full p-3 bg-slate-50 border rounded-2xl font-mono font-bold text-center outline-none focus:ring-2 focus:ring-teal-500 text-sm"
                        value={editRequestModal.m}
                        onChange={e => setEditRequestModal(prev => ({ ...prev, m: Math.max(0, Math.min(59, parseInt(e.target.value) || 0)) }))}
                      />
                    </div>
                  </div>
                  <ShamsiDatePicker
                    label="تاریخ دورکاری"
                    value={editRequestModal.date}
                    onChange={d => setEditRequestModal(prev => ({ ...prev, date: d }))}
                    theme="teal"
                    className="w-full"
                    inputClassName="p-3 bg-slate-50 border-slate-200"
                    showLongDateSubtitle={true}
                  />
                </>
              )}

              {editRequestModal.type === 'HOURLY_PASS' && (
                <>
                  <div className="space-y-1">
                    <label className="text-xs font-black text-slate-700">نوع پاس ساعتی</label>
                    <select
                      className="w-full p-3 bg-slate-50 border rounded-2xl font-black text-xs outline-none focus:ring-2 focus:ring-amber-500"
                      value={editRequestModal.passType}
                      onChange={e => setEditRequestModal(prev => ({ ...prev, passType: e.target.value }))}
                    >
                      <option value="شخصی">شخصی</option>
                      <option value="اداری / ماموریت">اداری / ماموریت</option>
                      <option value="درمانی">درمانی</option>
                    </select>
                  </div>
                  <ShamsiDatePicker
                    label="تاریخ پاس"
                    value={editRequestModal.date}
                    onChange={d => setEditRequestModal(prev => ({ ...prev, date: d }))}
                    theme="amber"
                    className="w-full"
                    inputClassName="p-3 bg-slate-50 border-slate-200"
                    showLongDateSubtitle={true}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-black text-slate-600">از ساعت</label>
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          min="0"
                          max="23"
                          className="w-full p-2.5 bg-slate-50 border rounded-xl font-mono font-bold text-center text-xs"
                          value={editRequestModal.passStartH}
                          onChange={e => setEditRequestModal(prev => ({ ...prev, passStartH: Math.max(0, Math.min(23, parseInt(e.target.value) || 0)) }))}
                        />
                        <span className="self-center font-black text-slate-400">:</span>
                        <input
                          type="number"
                          min="0"
                          max="59"
                          className="w-full p-2.5 bg-slate-50 border rounded-xl font-mono font-bold text-center text-xs"
                          value={editRequestModal.passStartM}
                          onChange={e => setEditRequestModal(prev => ({ ...prev, passStartM: Math.max(0, Math.min(59, parseInt(e.target.value) || 0)) }))}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-black text-slate-600">تا ساعت</label>
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          min="0"
                          max="23"
                          className="w-full p-2.5 bg-slate-50 border rounded-xl font-mono font-bold text-center text-xs"
                          value={editRequestModal.passEndH}
                          onChange={e => setEditRequestModal(prev => ({ ...prev, passEndH: Math.max(0, Math.min(23, parseInt(e.target.value) || 0)) }))}
                        />
                        <span className="self-center font-black text-slate-400">:</span>
                        <input
                          type="number"
                          min="0"
                          max="59"
                          className="w-full p-2.5 bg-slate-50 border rounded-xl font-mono font-bold text-center text-xs"
                          value={editRequestModal.passEndM}
                          onChange={e => setEditRequestModal(prev => ({ ...prev, passEndM: Math.max(0, Math.min(59, parseInt(e.target.value) || 0)) }))}
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}

              {editRequestModal.type === 'DAILY_LEAVE' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-black text-slate-700">نوع مرخصی روزانه</label>
                      <select
                        className="w-full p-3 bg-slate-50 border rounded-2xl font-black text-xs outline-none focus:ring-2 focus:ring-rose-500"
                        value={editRequestModal.dailyType}
                        onChange={e => setEditRequestModal(prev => ({ ...prev, dailyType: e.target.value }))}
                      >
                        <option value="استحقاقی">استحقاقی</option>
                        <option value="استعلاجی">استعلاجی</option>
                        <option value="بدون حقوق">بدون حقوق</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-black text-slate-700">تعداد روز</label>
                      <input
                        type="number"
                        min="1"
                        className="w-full p-3 bg-slate-50 border rounded-2xl font-mono font-bold text-center outline-none focus:ring-2 focus:ring-rose-500 text-sm"
                        value={editRequestModal.days}
                        onChange={e => setEditRequestModal(prev => ({ ...prev, days: Math.max(1, parseInt(e.target.value) || 1) }))}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <ShamsiDatePicker
                      label="از تاریخ"
                      value={editRequestModal.startDate}
                      onChange={d => setEditRequestModal(prev => ({ ...prev, startDate: d }))}
                      theme="rose"
                      className="w-full"
                      inputClassName="p-2.5 bg-slate-50 border-slate-200"
                    />
                    <ShamsiDatePicker
                      label="تا تاریخ"
                      value={editRequestModal.endDate}
                      onChange={d => setEditRequestModal(prev => ({ ...prev, endDate: d }))}
                      theme="rose"
                      className="w-full"
                      inputClassName="p-2.5 bg-slate-50 border-slate-200"
                    />
                  </div>
                </>
              )}

              <div className="space-y-1">
                <label className="text-xs font-black text-slate-700">توضیحات</label>
                <textarea
                  rows={2}
                  className="w-full p-3 bg-slate-50 border rounded-2xl font-bold text-xs outline-none focus:ring-2 focus:ring-indigo-500"
                  placeholder="توضیحات درخواست..."
                  value={editRequestModal.desc}
                  onChange={e => setEditRequestModal(prev => ({ ...prev, desc: e.target.value }))}
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={syncing}
                  className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white p-3.5 rounded-2xl font-black text-xs flex items-center justify-center gap-2 shadow-lg transition-all disabled:opacity-50"
                >
                  {syncing ? <RefreshCcw className="animate-spin" size={16} /> : <Check size={16} />}
                  {editRequestModal.fromRejected ? 'ذخیره و ارسال مجدد' : 'ذخیره تغییرات'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditRequestModal(prev => ({ ...prev, isOpen: false, requestId: '' }))}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-5 py-3.5 rounded-2xl font-black text-xs transition-all"
                >
                  انصراف
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* پیام کوچک بازخورد عملیات ویرایش/حذف درخواست */}
      {reqFeedbackToast && (
        <div className={`fixed bottom-5 left-5 right-5 sm:left-auto sm:right-6 sm:w-auto sm:max-w-sm z-[60] px-4 py-3 rounded-2xl shadow-xl border flex items-center gap-2.5 text-xs font-black animate-in fade-in slide-in-from-bottom-4 ${
          reqFeedbackToast.type === 'error'
            ? 'bg-rose-600 text-white border-rose-500'
            : 'bg-emerald-600 text-white border-emerald-500'
        }`}>
          {reqFeedbackToast.type === 'error' ? <AlertTriangle size={16} className="shrink-0" /> : <CheckCircle2 size={16} className="shrink-0" />}
          <span className="flex-1">{reqFeedbackToast.text}</span>
          <button
            type="button"
            onClick={() => setReqFeedbackToast(null)}
            className="p-1 hover:bg-white/20 rounded-lg transition-all"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* هشدار هوشمند احتمال اشتباه در ثبت ورود/خروج صبح و عصر */}
      {smartClockWarning?.isOpen && (
        <div className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-[2rem] p-6 sm:p-7 max-w-md w-full shadow-2xl border-2 border-amber-300 text-right space-y-5 animate-in zoom-in-95">
            <div className="flex items-start gap-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-600 border border-amber-200 flex items-center justify-center shrink-0">
                <AlertTriangle size={26} className="stroke-[2.5]" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-black text-slate-900">هشدار احتمال خطا در ثبت تردد</h3>
                <p className="text-[11px] font-bold text-amber-700">
                  ساعت فعلی: <span className="font-mono font-black">{smartClockWarning.time}</span>
                </p>
              </div>
            </div>

            <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-4 space-y-2 text-xs font-bold text-slate-700 leading-relaxed">
              {smartClockWarning.isMorningOut ? (
                <p>
                  شما در ساعات صبح دکمه <strong className="text-rose-700 font-black">«خروج»</strong> را انتخاب کرده‌اید، در حالی که معمولاً در این ساعت <strong className="text-emerald-700 font-black">«ورود»</strong> ثبت می‌شود.
                </p>
              ) : (
                <p>
                  شما در ساعات عصر/شب دکمه <strong className="text-emerald-700 font-black">«ورود»</strong> را انتخاب کرده‌اید، در حالی که معمولاً در این ساعت <strong className="text-rose-700 font-black">«خروج»</strong> ثبت می‌شود.
                </p>
              )}
              {smartClockWarning.lastLogText && (
                <p className="text-[11px] text-slate-500 border-t border-amber-200/70 pt-2">
                  {smartClockWarning.lastLogText}
                </p>
              )}
              <p className="text-slate-800 font-black pt-1">آیا از ثبت این مورد اطمینان دارید؟</p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => setSmartClockWarning(null)}
                className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-3 rounded-2xl font-black text-xs transition-all shadow-md"
              >
                بله متوجه شدم اصلاح میکنم
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={() => {
                  const pendingType = smartClockWarning.type;
                  setSmartClockWarning(null);
                  addLog(pendingType, true);
                }}
                className="sm:w-auto px-5 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 font-black text-xs transition-all disabled:opacity-50"
              >
                مورد تایید است
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const LiveClockComponent: React.FC = () => {
  const [time, setTime] = useState(getShamsiTime());
  const [dateInfo, setDateInfo] = useState({ day: getDayName(new Date()), date: getShamsiDate() });
  
  useEffect(() => {
    const timer = setInterval(() => {
      setTime(getShamsiTime());
      // Update date info at midnight or just every minute to be safe
      const now = new Date();
      if (now.getSeconds() === 0) {
        setDateInfo({ day: getDayName(now), date: getShamsiDate() });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <>
      <h2 className="text-6xl md:text-8xl font-black text-emerald-600 mb-2 font-mono tracking-tighter">{time}</h2>
      <p className="text-slate-400 font-bold text-lg">{dateInfo.day} {dateInfo.date}</p>
    </>
  );
};

const LiveClock = React.memo(LiveClockComponent);

interface TabBtnProps {
  active: boolean;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  hasBadge?: boolean;
}

const TabBtnComponent: React.FC<TabBtnProps> = ({ active, label, icon, onClick, hasBadge }) => (
  <button onClick={onClick} className={`relative flex items-center gap-3 px-6 md:px-8 py-3.5 md:py-4 rounded-2xl font-black text-xs transition-all ${active ? 'bg-emerald-600 text-white shadow-xl' : 'text-slate-400 hover:bg-slate-50'}`}>
    {icon} 
    <span className="hidden sm:inline">{label}</span>
    {hasBadge && (
      <>
        <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-rose-500 rounded-full animate-ping border-2 border-white" />
        <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-rose-500 rounded-full border-2 border-white" />
      </>
    )}
  </button>
);

const TabBtn = React.memo(TabBtnComponent);

interface ActionBtnProps {
  icon: React.ReactNode;
  label: string;
  color: string;
  onClick: () => void;
  disabled?: boolean;
}

const ActionBtnComponent: React.FC<ActionBtnProps> = ({ icon, label, color, onClick, disabled }) => (
  <button 
    onClick={onClick} 
    disabled={disabled}
    className={`${color} text-white p-6 rounded-[2.5rem] flex flex-col items-center gap-3 shadow-lg hover:scale-105 active:scale-95 transition-all disabled:opacity-50 disabled:pointer-events-none disabled:scale-100`}
  >
    <div className="p-3 bg-white/20 rounded-2xl">
      {disabled ? <RefreshCcw className="animate-spin" size={20} /> : icon}
    </div>
    <span className="text-[10px] font-black">{disabled ? 'در حال ثبت...' : label}</span>
  </button>
);

const ActionBtn = React.memo(ActionBtnComponent);

interface ColleagueItemProps {
  colleague: any;
}

const ColleagueItemComponent: React.FC<ColleagueItemProps> = ({ colleague }) => (
  <div className="flex items-center justify-between p-4 bg-slate-50 rounded-[2rem] border border-slate-100 hover:bg-white transition-all">
    <div className="flex flex-col gap-0.5">
      <span className="text-sm font-black text-slate-800">{colleague.name}</span>
      <div className="flex items-center gap-2 text-[10px] text-slate-400 font-bold">
        <span>ساعت: {colleague.time}</span>
        <span className="opacity-30">|</span>
        <span className={colleague.isPresent ? 'text-emerald-600' : 'text-rose-500'}>{colleague.event}</span>
      </div>
    </div>
    <div className={`w-3.5 h-3.5 rounded-full border-2 border-white shadow-sm ${colleague.isPresent ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`}></div>
  </div>
);

const ColleagueItem = React.memo(ColleagueItemComponent);

export default Dashboard;