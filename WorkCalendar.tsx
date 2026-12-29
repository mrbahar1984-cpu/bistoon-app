import React, { useState, useMemo } from 'react';
import {
  ChevronRight, ChevronLeft, Clock,
  CheckCircle2, AlertTriangle, Laptop, Palmtree,
  Sparkles, X, CalendarCheck, Plus
} from 'lucide-react';
import { EmployeeData, AttendanceLog, LeaveRequest, LogType } from './types';
import {
  getShamsiDate, toEnglishDigits, getDayName,
  jalaliToGregorian, getFirstDayOfWeekInShamsiMonth,
  getDaysInShamsiMonth, parseShamsiDate, formatShamsiDate,
  shamsiMonthNames, shamsiWeekDays
} from './jalali';

// تقویم تعطیلات ثابت تقویم رسمی کشور
const OFFICIAL_IRAN_HOLIDAYS: Record<string, string> = {
  '01/01': 'جشن نوروز / آغاز سال نو',
  '01/02': 'عید نوروز',
  '01/03': 'عید نوروز',
  '01/04': 'عید نوروز',
  '01/12': 'روز جمهوری اسلامی ایران',
  '01/13': 'روز طبیعت (سیزده‌بدر)',
  '03/14': 'رحلت حضرت امام خمینی (ره)',
  '03/15': 'قیام خونین ۱۵ خرداد',
  '11/22': 'پیروزی انقلاب اسلامی',
  '12/29': 'روز ملی شدن صنعت نفت',
  '12/30': 'آخرین روز سال (تعطیل در سال‌های کبیسه)'
};

interface DayCalendarInfo {
  dateStr: string;
  dayNum: number;
  dayOfWeekName: string;
  isToday: boolean;
  isFriday: boolean;
  isThursday: boolean;
  holidayTitle?: string;
  isHoliday: boolean;
  logs: AttendanceLog[];
  requests: LeaveRequest[];
  physicalMinutes: number;
  remoteMinutes: number;
  passMinutes: number;
  totalWorkMinutes: number;
  hasIncompleteIssue: boolean;
  issueText?: string;
  firstInTime?: string;
  lastOutTime?: string;
  dayLeaveDaily: boolean;
  hasApprovedCorrection: boolean;
  isPast: boolean;
  isFuture: boolean;
}

interface WorkCalendarProps {
  currentUser: EmployeeData;
  requests: LeaveRequest[];
  onOpenCorrectionModal?: (date: string, defaultType?: LogType) => void;
}

export const WorkCalendar: React.FC<WorkCalendarProps> = ({
  currentUser,
  requests,
  onOpenCorrectionModal
}) => {
  const todayStr = useMemo(() => toEnglishDigits(getShamsiDate()), []);
  const todayParsed = useMemo(() => parseShamsiDate(todayStr) || { year: 1403, month: 1, day: 1 }, [todayStr]);

  const [selectedYear, setSelectedYear] = useState<number>(todayParsed.year);
  const [selectedMonth, setSelectedMonth] = useState<number>(todayParsed.month);
  const [selectedDayDetail, setSelectedDayDetail] = useState<DayCalendarInfo | null>(null);

  // تعطیلات رسمی ذخیره شده توسط مدیر در localStorage
  const customAdminHolidays = useMemo<string[]>(() => {
    try {
      const saved = localStorage.getItem('bahar_official_holidays');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  }, []);

  const handlePrevMonth = () => {
    if (selectedMonth === 1) {
      setSelectedMonth(12);
      setSelectedYear(prev => prev - 1);
    } else {
      setSelectedMonth(prev => prev - 1);
    }
  };

  const handleNextMonth = () => {
    if (selectedMonth === 12) {
      setSelectedMonth(1);
      setSelectedYear(prev => prev + 1);
    } else {
      setSelectedMonth(prev => prev + 1);
    }
  };

  const handleJumpToCurrentMonth = () => {
    setSelectedYear(todayParsed.year);
    setSelectedMonth(todayParsed.month);
  };

  const yearOptions = useMemo(() => {
    const list: number[] = [];
    for (let y = todayParsed.year - 2; y <= todayParsed.year + 2; y++) {
      list.push(y);
    }
    return list;
  }, [todayParsed.year]);

  const timeToMinutes = (timeStr: string): number => {
    if (!timeStr) return 0;
    const clean = toEnglishDigits(timeStr).trim();
    const parts = clean.split(':').map(Number);
    if (parts.length >= 2) {
      return (parts[0] || 0) * 60 + (parts[1] || 0);
    }
    return 0;
  };

  const formatMinutesPersian = (totalMinutes: number): string => {
    if (!totalMinutes || totalMinutes <= 0) return '۰ ساعت';
    const h = Math.floor(totalMinutes / 60);
    const m = Math.round(totalMinutes % 60);
    if (m === 0) return `${h} ساعت`;
    if (h === 0) return `${m} دقیقه`;
    return `${h}:${String(m).padStart(2, '0')}`;
  };

  const formatMinutesLongPersian = (totalMinutes: number): string => {
    if (!totalMinutes || totalMinutes <= 0) return '۰ ساعت';
    const h = Math.floor(totalMinutes / 60);
    const m = Math.round(totalMinutes % 60);
    if (m === 0) return `${h} ساعت`;
    if (h === 0) return `${m} دقیقه`;
    return `${h} ساعت و ${m} دقیقه`;
  };

  const monthCalendarData = useMemo(() => {
    const totalDays = getDaysInShamsiMonth(selectedYear, selectedMonth);
    const firstDayOffset = getFirstDayOfWeekInShamsiMonth(selectedYear, selectedMonth);

    const startStr = formatShamsiDate(selectedYear, selectedMonth, 1);
    const endStr = formatShamsiDate(selectedYear, selectedMonth, totalDays);

    const logsMap: Record<string, AttendanceLog[]> = {};
    (currentUser.logs || []).forEach(log => {
      const d = toEnglishDigits(log.shamsi_date);
      if (d >= startStr && d <= endStr) {
        if (!logsMap[d]) logsMap[d] = [];
        logsMap[d].push(log);
      }
    });

    const reqsMap: Record<string, LeaveRequest[]> = {};
    (requests || []).forEach(req => {
      if (req.status === 'APPROVED' && req.shamsi_date) {
        const d = toEnglishDigits(req.shamsi_date);
        if (d >= startStr && d <= endStr) {
          if (!reqsMap[d]) reqsMap[d] = [];
          reqsMap[d].push(req);
        }
      }
    });

    let totalWorkDaysCount = 0;
    let totalHolidaysCount = 0;
    let daysWithAttendanceCount = 0;
    let totalMonthWorkMinutes = 0;
    let totalMonthRemoteMinutes = 0;
    let totalMonthLeavesCount = 0;

    const days: DayCalendarInfo[] = [];

    for (let dayNum = 1; dayNum <= totalDays; dayNum++) {
      const dateStr = formatShamsiDate(selectedYear, selectedMonth, dayNum);
      const isToday = dateStr === todayStr;

      const g = jalaliToGregorian(selectedYear, selectedMonth, dayNum);
      const gDate = new Date(g.gy, g.gm - 1, g.gd, 12, 0, 0);
      const dayOfWeekName = getDayName(gDate);
      const isFriday = gDate.getDay() === 5;
      const isThursday = gDate.getDay() === 4;

      const mmddKey = `${String(selectedMonth).padStart(2, '0')}/${String(dayNum).padStart(2, '0')}`;
      let holidayTitle: string | undefined = undefined;

      if (OFFICIAL_IRAN_HOLIDAYS[mmddKey]) {
        holidayTitle = OFFICIAL_IRAN_HOLIDAYS[mmddKey];
      } else if (customAdminHolidays.includes(dateStr)) {
        holidayTitle = 'تعطیل اداری / اعلام شده توسط شرکت';
      }

      const isHoliday = isFriday || !!holidayTitle;
      if (isHoliday) {
        totalHolidaysCount++;
      } else {
        totalWorkDaysCount++;
      }

      const dayLogs = (logsMap[dateStr] || []).sort((a, b) => timeToMinutes(a.time) - timeToMinutes(b.time));
      const dayReqs = reqsMap[dateStr] || [];

      let dayPhysicalMinutes = 0;
      let activeIn: AttendanceLog | null = null;
      let consecutiveOuts = 0;

      dayLogs.forEach(l => {
        const norm = (l.type || '').toUpperCase();
        const isIn = norm === 'CLOCK_IN' || norm === 'ورود';
        const isOut = norm === 'CLOCK_OUT' || norm === 'خروج';

        if (isIn) {
          activeIn = l;
        } else if (isOut) {
          if (activeIn) {
            const diff = timeToMinutes(l.time) - timeToMinutes(activeIn.time);
            if (diff > 0) dayPhysicalMinutes += diff;
            activeIn = null;
          } else {
            consecutiveOuts++;
          }
        }
      });

      let dayPassMinutes = 0;
      let activePassStart: AttendanceLog | null = null;

      dayLogs.forEach(l => {
        const norm = (l.type || '').toUpperCase();
        const isStart = norm === 'HOURLY_LEAVE_START' || norm === 'شروع پاس' || norm === 'پاس';
        const isEnd = norm === 'HOURLY_LEAVE_END' || norm === 'پایان پاس';

        if (isStart) {
          activePassStart = l;
        } else if (isEnd) {
          if (activePassStart) {
            const diff = timeToMinutes(l.time) - timeToMinutes(activePassStart.time);
            if (diff > 0) dayPassMinutes += diff;
            activePassStart = null;
          }
        }
      });

      let dayRemoteMinutes = 0;
      let dayLeaveDaily = false;
      let hasApprovedCorrection = false;

      dayReqs.forEach(r => {
        if (r.type === 'REMOTE_WORK') {
          if (r.remote_hours !== undefined && r.remote_hours !== null && r.remote_minutes !== undefined && r.remote_minutes !== null) {
            dayRemoteMinutes += (r.remote_hours * 60) + r.remote_minutes;
          } else if (r.amount) {
            dayRemoteMinutes += Math.round(r.amount * 60);
          }
        } else if (r.type === 'DAILY_LEAVE') {
          dayLeaveDaily = true;
          totalMonthLeavesCount++;
        } else if (r.type === 'HOURLY_PASS') {
          dayPassMinutes += Math.round((r.amount || 0) * 60);
        } else if (r.type === 'CORRECT_LOG') {
          hasApprovedCorrection = true;
        }
      });

      const totalDayWorkMinutes = Math.max(0, dayPhysicalMinutes - dayPassMinutes) + dayRemoteMinutes;
      totalMonthWorkMinutes += totalDayWorkMinutes;
      totalMonthRemoteMinutes += dayRemoteMinutes;

      if (totalDayWorkMinutes > 0 || dayLogs.length > 0) {
        daysWithAttendanceCount++;
      }

      let hasIncompleteIssue = false;
      let issueText: string | undefined = undefined;

      if (!isToday && dateStr < todayStr && !isHoliday && !dayLeaveDaily) {
        if (activeIn) {
          hasIncompleteIssue = true;
          issueText = 'خروج ثبت نشده است';
        } else if (consecutiveOuts > 0) {
          hasIncompleteIssue = true;
          issueText = 'ورود ثبت نشده است';
        } else if (activePassStart) {
          hasIncompleteIssue = true;
          issueText = 'پایان پاس ثبت نشده است';
        }
      }

      const firstIn = dayLogs.find(l => {
        const norm = (l.type || '').toUpperCase();
        return norm === 'CLOCK_IN' || norm === 'ورود';
      });
      const lastOut = [...dayLogs].reverse().find(l => {
        const norm = (l.type || '').toUpperCase();
        return norm === 'CLOCK_OUT' || norm === 'خروج';
      });

      days.push({
        dateStr,
        dayNum,
        dayOfWeekName,
        isToday,
        isFriday,
        isThursday,
        holidayTitle,
        isHoliday,
        logs: dayLogs,
        requests: dayReqs,
        physicalMinutes: dayPhysicalMinutes,
        remoteMinutes: dayRemoteMinutes,
        passMinutes: dayPassMinutes,
        totalWorkMinutes: totalDayWorkMinutes,
        hasIncompleteIssue,
        issueText,
        firstInTime: firstIn?.time,
        lastOutTime: lastOut?.time,
        dayLeaveDaily,
        hasApprovedCorrection,
        isPast: dateStr < todayStr,
        isFuture: dateStr > todayStr
      });
    }

    return {
      totalDays,
      firstDayOffset,
      days,
      stats: {
        totalWorkDaysCount,
        totalHolidaysCount,
        daysWithAttendanceCount,
        totalMonthWorkMinutes,
        totalMonthRemoteMinutes,
        totalMonthLeavesCount,
        formattedTotalWork: formatMinutesPersian(totalMonthWorkMinutes),
        formattedTotalWorkLong: formatMinutesLongPersian(totalMonthWorkMinutes)
      }
    };
  }, [selectedYear, selectedMonth, currentUser.logs, requests, todayStr, customAdminHolidays]);

  const isCurrentMonthSelected = selectedYear === todayParsed.year && selectedMonth === todayParsed.month;

  return (
    <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-300">
      {/* هدر تقویم و ناوبری ماه */}
      <div className="bg-white p-4 sm:p-6 md:p-7 rounded-3xl sm:rounded-[2.5rem] border border-slate-200/80 shadow-sm space-y-4 sm:space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-lg shadow-emerald-600/20 shrink-0">
              <CalendarCheck size={22} className="sm:w-6 sm:h-6 stroke-[2.5]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-xl md:text-2xl font-black text-slate-800">تقویم کاری ماهانه</h2>
                <span className="text-[11px] sm:text-xs bg-emerald-50 text-emerald-700 font-black px-2.5 py-0.5 rounded-full border border-emerald-200">
                  {shamsiMonthNames[selectedMonth - 1]} {selectedYear}
                </span>
              </div>
              <p className="text-[11px] sm:text-xs font-bold text-slate-400 mt-0.5">
                مشاهده روزهای کاری، تعطیلات رسمی و کارکرد روزانه
              </p>
            </div>
          </div>

          {/* ناوبری ماه - بهینه برای لمس در گوشی */}
          <div className="flex items-center justify-between sm:justify-end gap-2 w-full md:w-auto">
            <div className="flex items-center justify-between gap-1 bg-slate-100 p-1 rounded-2xl flex-1 sm:flex-none">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl bg-white hover:bg-slate-50 text-slate-700 shadow-sm transition-all active:scale-95"
                title="ماه قبل"
              >
                <ChevronRight size={18} />
              </button>

              <div className="flex items-center gap-1.5 px-2">
                <select
                  value={selectedMonth}
                  onChange={e => setSelectedMonth(Number(e.target.value))}
                  className="bg-transparent text-xs sm:text-sm font-black text-slate-800 outline-none cursor-pointer"
                >
                  {shamsiMonthNames.map((mName, idx) => (
                    <option key={idx + 1} value={idx + 1}>{mName}</option>
                  ))}
                </select>
                <span className="text-slate-300">/</span>
                <select
                  value={selectedYear}
                  onChange={e => setSelectedYear(Number(e.target.value))}
                  className="bg-transparent text-xs sm:text-sm font-black text-slate-800 outline-none cursor-pointer font-mono"
                >
                  {yearOptions.map(y => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl bg-white hover:bg-slate-50 text-slate-700 shadow-sm transition-all active:scale-95"
                title="ماه بعد"
              >
                <ChevronLeft size={18} />
              </button>
            </div>

            {!isCurrentMonthSelected && (
              <button
                type="button"
                onClick={handleJumpToCurrentMonth}
                className="flex items-center gap-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] sm:text-xs font-black px-3 py-2.5 rounded-2xl transition-all border border-emerald-200 whitespace-nowrap shrink-0"
              >
                <Sparkles size={13} />
                امروز
              </button>
            )}
          </div>
        </div>

        {/* کارت‌های آماری فشرده و خوانا در گوشی */}
        <div className="grid grid-cols-3 lg:grid-cols-6 gap-2 sm:gap-3">
          <div className="bg-slate-50 p-2.5 sm:p-3.5 rounded-2xl border border-slate-200/70 text-center sm:text-right">
            <span className="text-[10px] sm:text-[11px] font-bold text-slate-400 block truncate">کل ماه</span>
            <div className="text-sm sm:text-lg font-black text-slate-800 mt-0.5 font-mono">{monthCalendarData.totalDays} <span className="text-[10px] font-bold text-slate-400">روز</span></div>
          </div>

          <div className="bg-emerald-50/60 p-2.5 sm:p-3.5 rounded-2xl border border-emerald-100 text-center sm:text-right">
            <span className="text-[10px] sm:text-[11px] font-bold text-emerald-700 block truncate">روز کاری</span>
            <div className="text-sm sm:text-lg font-black text-emerald-800 mt-0.5 font-mono">{monthCalendarData.stats.totalWorkDaysCount} <span className="text-[10px] font-bold text-emerald-600/80">روز</span></div>
          </div>

          <div className="bg-rose-50/70 p-2.5 sm:p-3.5 rounded-2xl border border-rose-100 text-center sm:text-right">
            <span className="text-[10px] sm:text-[11px] font-bold text-rose-700 block truncate">تعطیلات</span>
            <div className="text-sm sm:text-lg font-black text-rose-800 mt-0.5 font-mono">{monthCalendarData.stats.totalHolidaysCount} <span className="text-[10px] font-bold text-rose-600/80">روز</span></div>
          </div>

          <div className="bg-sky-50/70 p-2.5 sm:p-3.5 rounded-2xl border border-sky-100 text-center sm:text-right">
            <span className="text-[10px] sm:text-[11px] font-bold text-sky-700 block truncate">حضور</span>
            <div className="text-sm sm:text-lg font-black text-sky-800 mt-0.5 font-mono">{monthCalendarData.stats.daysWithAttendanceCount} <span className="text-[10px] font-bold text-sky-600/80">روز</span></div>
          </div>

          <div className="bg-indigo-50/70 p-2.5 sm:p-3.5 rounded-2xl border border-indigo-100 text-center sm:text-right">
            <span className="text-[10px] sm:text-[11px] font-bold text-indigo-700 block truncate">کارکرد کل</span>
            <div className="text-xs sm:text-base font-black text-indigo-800 mt-1 font-mono truncate" title={monthCalendarData.stats.formattedTotalWorkLong}>
              {monthCalendarData.stats.formattedTotalWork}
            </div>
          </div>

          <div className="bg-amber-50/70 p-2.5 sm:p-3.5 rounded-2xl border border-amber-100 text-center sm:text-right">
            <span className="text-[10px] sm:text-[11px] font-bold text-amber-700 block truncate">مرخصی</span>
            <div className="text-sm sm:text-lg font-black text-amber-800 mt-0.5 font-mono">{monthCalendarData.stats.totalMonthLeavesCount} <span className="text-[10px] font-bold text-amber-600/80">روز</span></div>
          </div>
        </div>
      </div>

      {/* گرید ۷ ستونه تقویم - کاملاً بهینه برای گوشی و دسکتاپ */}
      <div className="bg-white p-2.5 sm:p-5 md:p-6 rounded-3xl sm:rounded-[2.5rem] border border-slate-200/80 shadow-sm space-y-2.5 sm:space-y-4">
        {/* سرستون روزهای هفته */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center pb-1.5 sm:pb-2 border-b border-slate-100">
          {shamsiWeekDays.map((w, index) => (
            <div
              key={index}
              className={`py-1.5 sm:py-2 rounded-lg sm:rounded-xl text-[11px] sm:text-xs md:text-sm font-black ${
                w.isWeekend
                  ? 'bg-rose-50 text-rose-700 border border-rose-100'
                  : index === 5
                  ? 'bg-slate-100/70 text-slate-600'
                  : 'bg-slate-50 text-slate-700'
              }`}
            >
              <span className="hidden sm:inline">{w.name}</span>
              <span className="sm:hidden">{w.short}</span>
            </div>
          ))}
        </div>

        {/* خانه‌های روزهای ماه */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2 md:gap-2.5">
          {Array.from({ length: monthCalendarData.firstDayOffset }).map((_, i) => (
            <div
              key={`empty-${i}`}
              className="min-h-[54px] sm:min-h-[96px] md:min-h-[120px] rounded-xl sm:rounded-2xl bg-slate-50/40 border border-dashed border-slate-200/50 opacity-30 pointer-events-none"
            />
          ))}

          {monthCalendarData.days.map((day) => {
            const hasWork = day.totalWorkMinutes > 0;
            const isSelected = selectedDayDetail?.dateStr === day.dateStr;

            return (
              <button
                type="button"
                key={day.dateStr}
                onClick={() => setSelectedDayDetail(day)}
                className={`text-right min-h-[54px] sm:min-h-[96px] md:min-h-[120px] p-1 sm:p-2 md:p-3 rounded-xl sm:rounded-2xl border transition-all duration-150 flex flex-col justify-between cursor-pointer select-none group relative overflow-hidden active:scale-95 sm:active:scale-[0.98] ${
                  day.isToday
                    ? 'ring-2 ring-emerald-500 border-emerald-400 bg-emerald-50/40 shadow-sm'
                    : isSelected
                    ? 'ring-2 ring-indigo-500 border-indigo-400 bg-indigo-50/30'
                    : day.hasIncompleteIssue
                    ? 'bg-rose-50/50 border-rose-300'
                    : day.isHoliday
                    ? 'bg-rose-50/40 border-rose-200/70 hover:bg-rose-50/80'
                    : day.dayLeaveDaily
                    ? 'bg-amber-50/40 border-amber-200/80 hover:bg-amber-50/80'
                    : hasWork
                    ? 'bg-emerald-50/20 sm:bg-white border-emerald-200/80 sm:border-slate-200 hover:border-emerald-400 sm:hover:shadow-md'
                    : 'bg-white border-slate-200/70 hover:border-slate-300 hover:bg-slate-50/60'
                }`}
              >
                {/* نمای موبایل (< sm): فشرده، وسط‌چین و کاملاً خوانا */}
                <div className="sm:hidden flex flex-col items-center justify-between w-full h-full py-0.5 gap-1">
                  <span
                    className={`w-7 h-7 rounded-lg flex items-center justify-center font-mono font-black text-xs ${
                      day.isToday
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : day.isHoliday
                        ? 'text-rose-600'
                        : 'text-slate-800'
                    }`}
                  >
                    {day.dayNum}
                  </span>

                  {/* نقطه‌های وضعیت در نمای گوشی */}
                  <div className="flex items-center justify-center gap-0.5 min-h-[8px]">
                    {day.dayLeaveDaily && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="مرخصی" />
                    )}
                    {hasWork && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="دارای کارکرد" />
                    )}
                    {day.remoteMinutes > 0 && (
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" title="دورکاری" />
                    )}
                    {day.hasIncompleteIssue && (
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" title="تردد ناقص" />
                    )}
                  </div>
                </div>

                {/* نمای تبلت و دسکتاپ (>= sm): جزئیات کامل */}
                <div className="hidden sm:flex flex-col justify-between w-full h-full">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-7 h-7 rounded-xl flex items-center justify-center font-mono font-black text-xs md:text-sm ${
                          day.isToday
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : day.isHoliday
                            ? 'text-rose-600 bg-rose-100/60'
                            : 'text-slate-800 bg-slate-100 group-hover:bg-slate-200'
                        }`}
                      >
                        {day.dayNum}
                      </span>
                      {day.isToday && (
                        <span className="hidden lg:inline text-[9px] font-black bg-emerald-600 text-white px-1.5 py-0.5 rounded-md">
                          امروز
                        </span>
                      )}
                    </div>

                    {day.isHoliday ? (
                      <span
                        className="text-[9px] font-black px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 truncate max-w-[70px]"
                        title={day.holidayTitle || 'تعطیل'}
                      >
                        {day.isFriday ? 'جمعه' : 'تعطیل'}
                      </span>
                    ) : day.isThursday ? (
                      <span className="text-[9px] font-black px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500">
                        پنج‌شنبه
                      </span>
                    ) : (
                      <span className="text-[9px] font-bold text-slate-400 group-hover:text-slate-600">
                        کاری
                      </span>
                    )}
                  </div>

                  <div className="my-1.5 flex flex-col gap-1">
                    {day.dayLeaveDaily ? (
                      <div className="flex items-center gap-1 text-[10px] font-black text-amber-700 bg-amber-50 p-1 rounded-lg border border-amber-200/80 truncate">
                        <Palmtree size={12} className="shrink-0" />
                        <span className="truncate">مرخصی</span>
                      </div>
                    ) : hasWork ? (
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-1 text-[10px] font-black text-emerald-800 bg-emerald-100/70 px-1.5 py-0.5 rounded-md border border-emerald-200 truncate">
                          <Clock size={11} className="text-emerald-600 shrink-0" />
                          <span className="font-mono">
                            {Math.floor(day.totalWorkMinutes / 60)}:{String(Math.round(day.totalWorkMinutes % 60)).padStart(2, '0')}
                          </span>
                        </div>
                        {day.remoteMinutes > 0 && (
                          <div className="flex items-center gap-1 text-[9px] font-bold text-indigo-700 bg-indigo-50 px-1 py-0.5 rounded truncate">
                            <Laptop size={10} className="shrink-0" />
                            <span>دورکاری</span>
                          </div>
                        )}
                      </div>
                    ) : day.isHoliday ? (
                      <div className="text-[10px] font-bold text-rose-500/90 truncate py-1">
                        {day.holidayTitle || 'تعطیل هفتگی'}
                      </div>
                    ) : day.hasIncompleteIssue ? (
                      <div className="flex items-center gap-1 text-[9px] font-black text-rose-700 bg-rose-100/90 p-1 rounded-md border border-rose-200">
                        <AlertTriangle size={11} className="shrink-0" />
                        <span className="truncate">{day.issueText || 'تردد ناقص'}</span>
                      </div>
                    ) : day.isPast ? (
                      <span className="text-[10px] font-bold text-slate-300 py-1">
                        بدون تردد
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold text-slate-300 py-1">
                        —
                      </span>
                    )}
                  </div>

                  <div className="pt-1 border-t border-slate-100 flex items-center justify-between text-[9px] text-slate-400 font-mono">
                    {day.firstInTime ? (
                      <span className="text-emerald-600 font-bold" title={`ورود: ${day.firstInTime}`}>
                        {day.firstInTime}
                      </span>
                    ) : (
                      <span className="opacity-0">-</span>
                    )}
                    {day.lastOutTime ? (
                      <span className="text-slate-600 font-bold" title={`خروج: ${day.lastOutTime}`}>
                        {day.lastOutTime}
                      </span>
                    ) : null}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* راهنمای رنگ‌ها و نشانه‌ها */}
        <div className="mt-3 sm:mt-5 pt-3 sm:pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[10px] sm:text-xs font-bold text-slate-600">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:gap-4">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full sm:rounded-md bg-emerald-500 sm:bg-emerald-200 sm:border sm:border-emerald-400" />
              <span>حضور و کارکرد</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full sm:rounded-md bg-indigo-500 sm:bg-indigo-200 sm:border sm:border-indigo-400" />
              <span>دورکاری</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full sm:rounded-md bg-amber-500 sm:bg-amber-200 sm:border sm:border-amber-400" />
              <span>مرخصی روزانه</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full sm:rounded-md bg-rose-500 sm:bg-rose-200 sm:border sm:border-rose-400" />
              <span>تعطیل / تردد ناقص</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full sm:rounded-md bg-white border-2 border-emerald-500" />
              <span>امروز</span>
            </div>
          </div>

          <span className="text-[10px] sm:text-[11px] text-slate-400">
            برای مشاهده جزئیات و ثبت اصلاحیه، روی هر روز بزنید.
          </span>
        </div>
      </div>

      {/* مودال / باتم‌شیت جزئیات روز انتخابی */}
      {selectedDayDetail && (
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in"
          onClick={() => setSelectedDayDetail(null)}
        >
          <div
            className="bg-white rounded-t-[2rem] sm:rounded-[2.5rem] w-full max-w-xl max-h-[88vh] overflow-y-auto p-5 sm:p-7 shadow-2xl border border-slate-100 animate-in slide-in-from-bottom-6 sm:zoom-in-95 duration-200"
            onClick={e => e.stopPropagation()}
          >
            {/* دستگیره نمایشی در موبایل */}
            <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-4 sm:hidden" />

            <div className="flex items-start justify-between pb-3.5 border-b border-slate-100 gap-2">
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center font-mono font-black text-base sm:text-lg shrink-0 ${
                  selectedDayDetail.isToday
                    ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20'
                    : selectedDayDetail.isHoliday
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-slate-100 text-slate-800'
                }`}>
                  {selectedDayDetail.dayNum}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base sm:text-lg font-black text-slate-800">
                      {selectedDayDetail.dayOfWeekName}، {selectedDayDetail.dayNum} {shamsiMonthNames[selectedMonth - 1]} {selectedYear}
                    </h3>
                    {selectedDayDetail.isToday && (
                      <span className="text-[10px] font-black bg-emerald-600 text-white px-2 py-0.5 rounded-full">امروز</span>
                    )}
                  </div>
                  <p className="text-[11px] sm:text-xs font-bold text-slate-400 mt-0.5">
                    {selectedDayDetail.isHoliday
                      ? selectedDayDetail.holidayTitle || 'تعطیل هفتگی (جمعه)'
                      : selectedDayDetail.isThursday
                      ? 'پنج‌شنبه (روز کاری)'
                      : 'روز کاری'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedDayDetail(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
              >
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4 my-5">
              {/* خلاصه کارکرد روز */}
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                <div className="p-2.5 sm:p-3 bg-emerald-50 rounded-2xl border border-emerald-100 text-center">
                  <span className="text-[10px] font-bold text-emerald-700 block">کارکرد کل</span>
                  <span className="text-xs sm:text-sm font-black text-emerald-900 font-mono mt-1 block">
                    {formatMinutesPersian(selectedDayDetail.totalWorkMinutes)}
                  </span>
                </div>

                <div className="p-2.5 sm:p-3 bg-sky-50 rounded-2xl border border-sky-100 text-center">
                  <span className="text-[10px] font-bold text-sky-700 block">حضور فیزیکی</span>
                  <span className="text-xs sm:text-sm font-black text-sky-900 font-mono mt-1 block">
                    {formatMinutesPersian(selectedDayDetail.physicalMinutes)}
                  </span>
                </div>

                <div className="p-2.5 sm:p-3 bg-indigo-50 rounded-2xl border border-indigo-100 text-center">
                  <span className="text-[10px] font-bold text-indigo-700 block">دورکاری</span>
                  <span className="text-xs sm:text-sm font-black text-indigo-900 font-mono mt-1 block">
                    {formatMinutesPersian(selectedDayDetail.remoteMinutes)}
                  </span>
                </div>
              </div>

              {selectedDayDetail.hasIncompleteIssue && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl flex items-center gap-2.5 text-rose-800 text-xs font-bold">
                  <AlertTriangle size={18} className="text-rose-600 shrink-0" />
                  <div>
                    <span className="font-black">هشدار تردد ناقص: </span>
                    {selectedDayDetail.issueText}
                  </div>
                </div>
              )}

              <div>
                <h4 className="text-xs font-black text-slate-700 mb-2 flex items-center gap-1.5">
                  <Clock size={15} className="text-emerald-600" />
                  ترددهای ثبت‌شده ({selectedDayDetail.logs.length} مورد):
                </h4>

                {selectedDayDetail.logs.length === 0 ? (
                  <div className="p-4 bg-slate-50 rounded-2xl text-center text-xs text-slate-400 font-bold border border-slate-100">
                    هیچ تردد فیزیکی برای این روز ثبت نشده است.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selectedDayDetail.logs.map((log, index) => {
                      const typeStr = (log.type || '').toUpperCase();
                      const isIn = typeStr === 'CLOCK_IN' || typeStr === 'ورود';
                      const isOut = typeStr === 'CLOCK_OUT' || typeStr === 'خروج';
                      const isPassStart = typeStr === 'HOURLY_LEAVE_START' || typeStr === 'شروع پاس';
                      const isPassEnd = typeStr === 'HOURLY_LEAVE_END' || typeStr === 'پایان پاس';

                      return (
                        <div
                          key={log.id || index}
                          className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200/60"
                        >
                          <div className="flex items-center gap-2">
                            <span className={`w-2.5 h-2.5 rounded-full ${
                              isIn ? 'bg-emerald-500' : isOut ? 'bg-rose-500' : 'bg-amber-500'
                            }`} />
                            <span className="text-xs font-black text-slate-800">
                              {isIn ? 'ورود' : isOut ? 'خروج' : isPassStart ? 'شروع پاس' : isPassEnd ? 'پایان پاس' : log.type}
                            </span>
                            {log.is_manual && (
                              <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-md">
                                دستی
                              </span>
                            )}
                          </div>
                          <span className="font-mono font-black text-xs text-slate-700 bg-white px-2.5 py-1 rounded-lg border border-slate-200">
                            {log.time}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {selectedDayDetail.requests.length > 0 && (
                <div>
                  <h4 className="text-xs font-black text-slate-700 mb-2 flex items-center gap-1.5">
                    <CheckCircle2 size={15} className="text-emerald-600" />
                    درخواست‌های تایید شده:
                  </h4>
                  <div className="space-y-2">
                    {selectedDayDetail.requests.map((r) => (
                      <div key={r.id} className="p-3 bg-emerald-50/70 border border-emerald-200/80 rounded-xl text-xs flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-black text-emerald-900 ml-2">
                            {r.type === 'DAILY_LEAVE' ? 'مرخصی روزانه' : r.type === 'REMOTE_WORK' ? 'دورکاری' : r.type === 'HOURLY_PASS' ? 'پاس ساعتی' : 'اصلاح تردد'}
                          </span>
                          <span className="text-slate-600 font-bold break-words">
                            {r.description?.replace(/\[[^\]]+\]/g, '').trim() || 'بدون توضیحات'}
                          </span>
                        </div>
                        <span className="font-mono font-black text-emerald-800 bg-white px-2 py-0.5 rounded-md border border-emerald-200 shrink-0">
                          {r.type === 'DAILY_LEAVE' ? `${r.amount} روز` : `${r.amount} ساعت`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-3.5 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => setSelectedDayDetail(null)}
                className="px-5 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black transition-colors"
              >
                بستن
              </button>

              {onOpenCorrectionModal && (
                <button
                  type="button"
                  onClick={() => {
                    const date = selectedDayDetail.dateStr;
                    setSelectedDayDetail(null);
                    onOpenCorrectionModal(date, LogType.CLOCK_IN);
                  }}
                  className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black transition-all shadow-md shadow-emerald-600/20"
                >
                  <Plus size={16} />
                  ثبت یا اصلاح تردد این روز
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default WorkCalendar;
