import {
  BLUEPRINT_LIMITS,
  DEFAULT_CBT_SETTINGS,
  DEFAULT_EXAM_SCHEDULE,
  type AntiCheatConfig,
  type ExamLink,
  type ExamMode,
  type ExamSchedule,
} from '../types';

export const DAY_OPTIONS: { day: number; short: string; label: string }[] = [
  { day: 1, short: 'Sen', label: 'Senin' },
  { day: 2, short: 'Sel', label: 'Selasa' },
  { day: 3, short: 'Rab', label: 'Rabu' },
  { day: 4, short: 'Kam', label: 'Kamis' },
  { day: 5, short: 'Jum', label: 'Jumat' },
  { day: 6, short: 'Sab', label: 'Sabtu' },
  { day: 0, short: 'Min', label: 'Minggu' },
];

export function normalizePortalCode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, BLUEPRINT_LIMITS.CODE_MAX);
}

export function isValidPortalCode(code: string): boolean {
  return (
    code.length >= BLUEPRINT_LIMITS.CODE_MIN &&
    code.length <= BLUEPRINT_LIMITS.CODE_MAX &&
    BLUEPRINT_LIMITS.CODE_REGEX.test(code)
  );
}

export function buildShortUrl(code: string): string {
  if (typeof window === 'undefined') return `/?k=${code}`;
  return `${window.location.origin}/?k=${encodeURIComponent(code)}`;
}

export function extractPortalCodeFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const queryCode = params.get('k') || params.get('kode') || params.get('code');
  if (queryCode) {
    const clean = normalizePortalCode(queryCode);
    if (isValidPortalCode(clean)) return clean;
  }

  const pathMatch = window.location.pathname.match(/^\/(?:u|s|ujian)\/([a-zA-Z0-9_-]{3,32})\/?$/);
  if (pathMatch?.[1]) {
    const clean = normalizePortalCode(pathMatch[1]);
    if (isValidPortalCode(clean)) return clean;
  }

  return null;
}

export function normalizeExamUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function toEmbeddedExamUrl(rawUrl: string): string {
  const normalized = normalizeExamUrl(rawUrl);
  try {
    const parsed = new URL(normalized);
    if (
      parsed.hostname.includes('docs.google.com') &&
      parsed.pathname.includes('/forms/')
    ) {
      if (!parsed.searchParams.has('embedded')) {
        parsed.searchParams.set('embedded', 'true');
      }
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return normalized;
  }
}

export function isShortGoogleFormUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(normalizeExamUrl(rawUrl));
    return parsed.hostname === 'forms.gle';
  } catch {
    return false;
  }
}

export function detectDeviceType(): 'desktop' | 'mobile' {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isTouchSmall = typeof window !== 'undefined' && window.innerWidth <= 820 && 'ontouchstart' in window;
  return isMobileUa || isTouchSmall ? 'mobile' : 'desktop';
}

export async function hashProctorPin(pin: string, portalCode: string): Promise<string> {
  const cleanPin = pin.trim();
  if (!cleanPin) return '';
  const encoder = new TextEncoder();
  const data = encoder.encode(`browkoli:${portalCode}:${cleanPin}`);
  const digest = await window.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function compressSchoolLogo(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File harus berupa gambar (PNG, JPG, WebP, atau SVG).');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file logo sekolah.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar logo tidak dapat diproses.'));
      img.onload = () => {
        const maxSize = 220;
        let { width, height } = img;
        if (width > maxSize || height > maxSize) {
          const ratio = Math.min(maxSize / width, maxSize / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Browser tidak mendukung pemrosesan gambar.'));
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let result = canvas.toDataURL('image/webp', 0.86);
        if (!result.startsWith('data:image/webp') || result.length > BLUEPRINT_LIMITS.LOGO_DATA_URL_MAX) {
          result = canvas.toDataURL('image/png');
        }
        if (result.length > BLUEPRINT_LIMITS.LOGO_DATA_URL_MAX) {
          result = canvas.toDataURL('image/jpeg', 0.78);
        }
        if (result.length > BLUEPRINT_LIMITS.LOGO_DATA_URL_MAX) {
          reject(new Error('Ukuran logo masih terlalu besar setelah dikompresi. Gunakan gambar di bawah 2MB.'));
          return;
        }
        resolve(result);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export async function compressQuestionImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File harus berupa gambar (PNG, JPG, WebP).');
  }
  const MAX_BYTES = 160000;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar soal.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak dapat diproses.'));
      img.onload = () => {
        const maxDim = 960;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Browser tidak mendukung pemrosesan gambar.'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let result = canvas.toDataURL('image/webp', 0.82);
        if (!result.startsWith('data:image/webp') || result.length > MAX_BYTES) {
          result = canvas.toDataURL('image/jpeg', 0.78);
        }
        if (result.length > MAX_BYTES) {
          result = canvas.toDataURL('image/jpeg', 0.55);
        }
        if (result.length > MAX_BYTES) {
          reject(new Error('Ukuran gambar soal terlalu besar setelah dikompresi. Gunakan gambar lebih kecil.'));
          return;
        }
        resolve(result);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function sanitizeLinks(links: ExamLink[]): ExamLink[] {
  return links
    .slice(0, BLUEPRINT_LIMITS.LINKS_MAX)
    .map((item, idx) => {
      const mode: ExamMode = item.mode === 'cbt' ? 'cbt' : 'gform';
      const url =
        mode === 'cbt'
          ? 'cbt://native'
          : normalizeExamUrl(item.url).slice(0, BLUEPRINT_LIMITS.LINK_URL_MAX);
      const base: ExamLink = {
        id: (item.id || `soal-${idx + 1}`).trim().slice(0, 64),
        name: item.name.trim().slice(0, BLUEPRINT_LIMITS.LINK_NAME_MAX),
        url,
        mode,
      };
      if (mode === 'cbt') {
        const s = item.cbtSettings || DEFAULT_CBT_SETTINGS;
        base.cbtSettings = {
          shuffleQuestions: Boolean(s.shuffleQuestions),
          shuffleOptions: Boolean(s.shuffleOptions),
          durationMinutes: Math.min(300, Math.max(0, Math.round(Number(s.durationMinutes) || 0))),
        };
      }
      return base;
    })
    .filter((item) => item.name.length > 0 && (item.mode === 'cbt' || item.url.length >= 8));
}

export function sanitizeAntiCheat(ac: AntiCheatConfig): AntiCheatConfig {
  return {
    maxViolations: Math.min(20, Math.max(1, Math.round(ac.maxViolations))),
    mobileGraceSeconds: Math.min(15, Math.max(0, Math.round(ac.mobileGraceSeconds))),
    requireFullscreen: Boolean(ac.requireFullscreen),
    blockCopyPaste: Boolean(ac.blockCopyPaste),
    proctorPinHash: (ac.proctorPinHash || '').slice(0, 128),
  };
}

export function sanitizeSchedule(sc?: ExamSchedule): ExamSchedule {
  const source = sc || DEFAULT_EXAM_SCHEDULE;
  const uniqueDays = Array.from(
    new Set(
      (source.allowedDays || [])
        .map((d) => Number(d))
        .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
    ),
  ).slice(0, 7);

  return {
    enabled: Boolean(source.enabled),
    startDate: (source.startDate || '').trim().slice(0, 10),
    endDate: (source.endDate || '').trim().slice(0, 10),
    startTime: (source.startTime || '').trim().slice(0, 5),
    endTime: (source.endTime || '').trim().slice(0, 5),
    allowedDays: uniqueDays,
  };
}

export function formatIndonesianDate(dateStr: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatScheduleSummary(schedule?: ExamSchedule): string {
  if (!schedule || !schedule.enabled) {
    return 'Terbuka setiap saat (tanpa pembatasan jadwal)';
  }
  const dayNames = DAY_OPTIONS.filter((o) =>
    schedule.allowedDays.includes(o.day),
  ).map((o) => o.short);
  const daysText =
    dayNames.length === 7
      ? 'Setiap Hari'
      : dayNames.length > 0
        ? dayNames.join(', ')
        : 'Tidak ada hari dipilih';

  const dateText =
    schedule.startDate && schedule.endDate
      ? schedule.startDate === schedule.endDate
        ? formatIndonesianDate(schedule.startDate)
        : `${formatIndonesianDate(schedule.startDate)} – ${formatIndonesianDate(schedule.endDate)}`
      : schedule.startDate
        ? `Mulai ${formatIndonesianDate(schedule.startDate)}`
        : schedule.endDate
          ? `Hingga ${formatIndonesianDate(schedule.endDate)}`
          : 'Semua tanggal';

  const timeText =
    schedule.startTime && schedule.endTime
      ? `${schedule.startTime}–${schedule.endTime}`
      : schedule.startTime
        ? `Mulai ${schedule.startTime}`
        : schedule.endTime
          ? `Hingga ${schedule.endTime}`
          : '24 Jam';

  return `${daysText} · ${dateText} · Pukul ${timeText}`;
}

export interface ScheduleEvaluation {
  allowed: boolean;
  status: 'open' | 'before_date' | 'after_date' | 'wrong_day' | 'before_time' | 'after_time';
  reason: string;
}

export function evaluateScheduleAccess(
  schedule?: ExamSchedule,
  now: Date = new Date(),
): ScheduleEvaluation {
  if (!schedule || !schedule.enabled) {
    return { allowed: true, status: 'open', reason: '' };
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const nowTime = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const todayDay = now.getDay();

  if (schedule.startDate && todayStr < schedule.startDate) {
    return {
      allowed: false,
      status: 'before_date',
      reason: `Jadwal ujian belum dibuka. Tanggal mulai akses: ${formatIndonesianDate(schedule.startDate)}.`,
    };
  }

  if (schedule.endDate && todayStr > schedule.endDate) {
    return {
      allowed: false,
      status: 'after_date',
      reason: `Masa pelaksanaan ujian telah berakhir pada ${formatIndonesianDate(schedule.endDate)}.`,
    };
  }

  if (schedule.allowedDays.length > 0 && !schedule.allowedDays.includes(todayDay)) {
    const allowedLabels = DAY_OPTIONS.filter((o) =>
      schedule.allowedDays.includes(o.day),
    )
      .map((o) => o.label)
      .join(', ');
    return {
      allowed: false,
      status: 'wrong_day',
      reason: `Hari ini tidak termasuk jadwal akses ujian. Hari yang diizinkan: ${allowedLabels}.`,
    };
  }

  if (schedule.startTime && nowTime < schedule.startTime) {
    return {
      allowed: false,
      status: 'before_time',
      reason: `Sesi ujian hari ini dibuka pukul ${schedule.startTime}. Saat ini pukul ${nowTime}.`,
    };
  }

  if (schedule.endTime && nowTime > schedule.endTime) {
    return {
      allowed: false,
      status: 'after_time',
      reason: `Sesi ujian hari ini telah ditutup pada pukul ${schedule.endTime}. Saat ini pukul ${nowTime}.`,
    };
  }

  return { allowed: true, status: 'open', reason: '' };
}

export function buildStudentSessionId(
  studentName: string,
  studentClass: string,
  studentNumber: string = '',
): string {
  const cleanName = studentName.trim().toLowerCase();
  const cleanClass = studentClass.trim().toLowerCase();
  const cleanNumber = studentNumber.trim().toLowerCase();
  const raw = cleanNumber ? `${cleanName}|${cleanClass}|${cleanNumber}` : `${cleanName}|${cleanClass}`;

  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hashHex = (hash >>> 0).toString(36);
  const nameSlug = cleanName
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  const classSlug = cleanClass
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 14);
  const numSlug = cleanNumber
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 14);

  const combined = ['s', nameSlug || 'siswa', classSlug, numSlug, hashHex]
    .filter(Boolean)
    .join('_');
  return combined.slice(0, 80);
}

export async function hashParticipantCheck(
  portalCode: string,
  studentNumber: string,
  password: string,
): Promise<string> {
  const cleanCode = normalizePortalCode(portalCode);
  const cleanNum = studentNumber.trim().toUpperCase();
  const cleanPass = password.trim();
  if (!cleanCode || !cleanNum || !cleanPass) return '';
  const encoder = new TextEncoder();
  const data = encoder.encode(`browkoli-participant:${cleanCode}:${cleanNum}:${cleanPass}`);
  const digest = await window.crypto.subtle.digest('SHA-256', data);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `chk_${hex}`;
}

export function generateExamPassword(length = 6): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export function getOrCreateDeviceToken(portalCode: string): string {
  const key = `browkoli_devtoken_${portalCode}`;
  try {
    const existing = localStorage.getItem(key);
    if (existing && existing.length >= 8 && existing.length <= 64) {
      return existing;
    }
    const created = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, created);
    return created;
  } catch {
    return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}
