export type ExamMode = 'gform' | 'cbt';

export type SchoolLevel = 'SMP' | 'SMA';

export interface CbtSettings {
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  durationMinutes: number; // 0 = mengikuti jadwal/tanpa timer batas
}

export const DEFAULT_CBT_SETTINGS: CbtSettings = {
  shuffleQuestions: true,
  shuffleOptions: true,
  durationMinutes: 60,
};

export interface ExamLink {
  id: string;
  name: string;
  url: string;
  mode?: ExamMode;
  cbtSettings?: CbtSettings;
}

export interface AntiCheatConfig {
  maxViolations: number;
  mobileGraceSeconds: number;
  requireFullscreen: boolean;
  blockCopyPaste: boolean;
  proctorPinHash: string;
}

export interface ExamSchedule {
  enabled: boolean;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  allowedDays: number[]; // 0 (Minggu) .. 6 (Sabtu)
}

export const DEFAULT_EXAM_SCHEDULE: ExamSchedule = {
  enabled: false,
  startDate: '',
  endDate: '',
  startTime: '07:00',
  endTime: '17:00',
  allowedDays: [1, 2, 3, 4, 5, 6],
};

export interface AssessmentPortal {
  code: string;
  ownerId: string;
  schoolName: string;
  schoolLevel?: SchoolLevel;
  requireParticipantPassword?: boolean;
  title: string;
  intro: string;
  schoolLogoDataUrl: string;
  links: ExamLink[];
  antiCheat: AntiCheatConfig;
  schedule?: ExamSchedule;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ExamEventType =
  | 'start'
  | 'brief_interruption'
  | 'violation'
  | 'locked'
  | 'completed';

export interface ExamEvent {
  id?: string;
  studentName: string;
  studentClass: string;
  studentNumber?: string;
  subjectName: string;
  eventType: ExamEventType;
  detail: string;
  violationCount: number;
  deviceType: 'desktop' | 'mobile';
  createdAt?: unknown;
}

export type StudentSessionStatus =
  | 'online'
  | 'in_exam'
  | 'locked'
  | 'completed'
  | 'reset';

export interface StudentSession {
  sessionId: string;
  studentName: string;
  studentClass: string;
  studentNumber?: string;
  activeDeviceToken: string;
  deviceType: 'desktop' | 'mobile';
  status: StudentSessionStatus;
  currentSubjectName: string;
  completedLinkIds: string[];
  violationCount: number;
  loginCount: number;
  lastDetail: string;
  loginAt?: unknown;
  lastSeenAt?: unknown;
}

export interface StudentProgress {
  studentName: string;
  studentClass: string;
  studentNumber?: string;
  dndConfirmed: boolean;
  completedLinkIds: string[];
  loggedInSessionId?: string;
}

export interface ExamParticipant {
  id: string;
  studentName: string;
  studentClass: string;
  studentNumber: string;
  room: string;
  password: string;
  checkHash: string;
  updatedAt?: unknown;
}

export interface ParticipantCheck {
  checkId: string;
  participantId: string;
  studentName: string;
  studentClass: string;
  studentNumber: string;
  room: string;
}

// --- CBT Native Question Types ---
export type CbtQuestionType =
  | 'PG'     // Pilihan Ganda Tunggal
  | 'PGK'    // PG Kompleks (SMP = Multi Jawaban; SMA = Pernyataan 1,2,3,4 -> A..E)
  | 'MULTI'  // Multi Jawaban (bisa dipakai di SMP maupun SMA)
  | 'SA'     // Sebab–Akibat (Pernyataan & Alasan -> A..E)
  | 'BS'     // Benar / Salah (multi-pernyataan)
  | 'JODOH'  // Menjodohkan
  | 'ISIAN'  // Isian Singkat
  | 'URAIAN'; // Esai / Uraian

export const SMA_PGK_OPTIONS: { label: string; text: string }[] = [
  { label: 'A', text: 'Pernyataan 1, 2, dan 3 benar' },
  { label: 'B', text: 'Pernyataan 1 dan 3 benar' },
  { label: 'C', text: 'Pernyataan 2 dan 4 benar' },
  { label: 'D', text: 'Pernyataan 4 benar' },
  { label: 'E', text: 'Semua pernyataan benar' },
];

export const SA_OPTIONS: { label: string; text: string }[] = [
  { label: 'A', text: 'Pernyataan benar, alasan benar, dan keduanya menunjukkan hubungan sebab-akibat.' },
  { label: 'B', text: 'Pernyataan benar, alasan benar, tetapi keduanya tidak menunjukkan hubungan sebab-akibat.' },
  { label: 'C', text: 'Pernyataan benar, tetapi alasan salah.' },
  { label: 'D', text: 'Pernyataan salah, tetapi alasan benar.' },
  { label: 'E', text: 'Pernyataan dan alasan salah' },
];

export const SMA_PGK_INSTRUCTION =
  'Petunjuk Khusus: Pilih jawaban yang sesuai berdasarkan kebenaran pernyataan.';

export const SA_INSTRUCTION =
  'Petunjuk Khusus: Tentukan pilihan yang benar berdasarkan hubungan sebab-akibat.';

export const MULTI_ANSWER_INSTRUCTION =
  'Petunjuk Khusus: Pilih semua jawaban yang benar (dapat memilih lebih dari satu pilihan).';

export interface CbtOption {
  label: string; // 'A', 'B', 'C', 'D', 'E'
  text: string;
  imageDataUrl?: string;
}

export interface CbtStatement {
  id: string;
  text: string;
}

export interface CbtPair {
  id: string;
  left: string;
  right: string;
}

// Public question document (NO answer keys!)
export interface CbtQuestion {
  id: string;
  examId: string;
  orderIndex: number;
  type: CbtQuestionType;
  prompt: string;
  stemImages: string[];
  options: CbtOption[];
  statements: CbtStatement[];
  pairs: CbtPair[];
  matchOptions?: string[];
  points: number;
  updatedAt?: unknown;
}

// Teacher-only answer key entry stored in /answerKeys/{examId}
export interface CbtAnswerKeyEntry {
  type: CbtQuestionType;
  correctOption?: string;       // PG / PGK SMA / SA: 'B'
  correctOptions?: string[];    // PGK SMP / MULTI: ['A', 'C', 'D']
  correctStatements?: ('B' | 'S')[]; // BS: ['B', 'S', 'B']
  correctPairs?: Record<string, string>; // JODOH: { pairId: rightText }
  correctText?: string;         // ISIAN / URAIAN rubric
  points: number;
}

export interface CbtAnswerKeyDoc {
  examId: string;
  keys: Record<string, CbtAnswerKeyEntry>;
  updatedAt?: unknown;
}

export interface CbtStudentAnswerValue {
  selectedOption?: string;            // PG / PGK SMA / SA
  selectedOptions?: string[];         // PGK SMP / MULTI
  statementChoices?: Record<string, 'B' | 'S'>; // BS
  pairMatches?: Record<string, string>; // JODOH: { pairId: chosenRightText }
  textAnswer?: string;                // ISIAN / URAIAN
}

export interface CbtSubmission {
  id?: string;
  examId: string;
  examName: string;
  sessionId: string;
  studentName: string;
  studentClass: string;
  studentNumber?: string;
  answers: Record<string, CbtStudentAnswerValue>;
  manualScores: Record<string, number>;
  elapsedSeconds: number;
  violationCount: number;
  deviceType: 'desktop' | 'mobile';
  submittedAt?: unknown;
}

export interface ParsedWordQuestion {
  question: Omit<CbtQuestion, 'updatedAt'>;
  answerKey: CbtAnswerKeyEntry;
}

export const BLUEPRINT_LIMITS = {
  CODE_MIN: 3,
  CODE_MAX: 32,
  CODE_REGEX: /^[a-z0-9][a-z0-9_-]{2,31}$/,
  SCHOOL_NAME_MAX: 120,
  TITLE_MAX: 140,
  INTRO_MAX: 2500,
  LOGO_DATA_URL_MAX: 180000,
  LINKS_MAX: 25,
  LINK_NAME_MAX: 100,
  LINK_URL_MAX: 1000,
  STUDENT_NAME_MAX: 80,
  STUDENT_CLASS_MAX: 40,
  STUDENT_NUMBER_MAX: 40,
  PARTICIPANT_ROOM_MAX: 40,
  PARTICIPANT_PASSWORD_MAX: 32,
  EVENT_DETAIL_MAX: 300,
} as const;
