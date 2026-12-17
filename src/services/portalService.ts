import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BLUEPRINT_LIMITS,
  type AssessmentPortal,
  type CbtAnswerKeyDoc,
  type CbtAnswerKeyEntry,
  type CbtQuestion,
  type CbtStudentAnswerValue,
  type CbtSubmission,
  type ExamEvent,
  type ExamParticipant,
  type ParsedWordQuestion,
  type ParticipantCheck,
  type StudentSession,
  type StudentSessionStatus,
} from '../types';
import {
  buildStudentSessionId,
  detectDeviceType,
  generateExamPassword,
  hashParticipantCheck,
  isValidPortalCode,
  normalizePortalCode,
  sanitizeAntiCheat,
  sanitizeLinks,
  sanitizeSchedule,
} from '../utils/examUtils';

const PORTALS_COLLECTION = 'portals';

export async function getPortalByCode(rawCode: string): Promise<AssessmentPortal | null> {
  const code = normalizePortalCode(rawCode);
  if (!isValidPortalCode(code)) {
    return null;
  }
  const path = `${PORTALS_COLLECTION}/${code}`;
  try {
    const snap = await getDoc(doc(db, PORTALS_COLLECTION, code));
    if (!snap.exists()) return null;
    return snap.data() as AssessmentPortal;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listTeacherPortals(ownerId: string): Promise<AssessmentPortal[]> {
  if (!ownerId) return [];
  try {
    const q = query(
      collection(db, PORTALS_COLLECTION),
      where('ownerId', '==', ownerId),
      limit(50),
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as AssessmentPortal);
    return items.sort((a, b) => a.code.localeCompare(b.code));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, PORTALS_COLLECTION);
  }
}

export async function savePortal(
  input: Omit<AssessmentPortal, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
): Promise<void> {
  const code = normalizePortalCode(input.code);
  if (!isValidPortalCode(code)) {
    throw new Error('Kode link pendek harus 3–32 karakter (huruf kecil, angka, tanda hubung - atau _).');
  }

  const cleanLinks = sanitizeLinks(input.links);
  if (cleanLinks.length === 0) {
    throw new Error('Tambahkan minimal 1 link soal yang valid.');
  }

  const path = `${PORTALS_COLLECTION}/${code}`;
  const docRef = doc(db, PORTALS_COLLECTION, code);

  if (isNew) {
    let existingSnap;
    try {
      existingSnap = await getDoc(docRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }

    if (existingSnap.exists()) {
      throw new Error(`Kode "${code}" sudah digunakan. Pilih kode pendek lain yang belum terpakai.`);
    }

    const createPayload = {
      code,
      ownerId: input.ownerId.slice(0, 128),
      schoolName: input.schoolName.trim().slice(0, BLUEPRINT_LIMITS.SCHOOL_NAME_MAX),
      schoolLevel: input.schoolLevel === 'SMA' ? 'SMA' : 'SMP',
      requireParticipantPassword: Boolean(input.requireParticipantPassword),
      title: input.title.trim().slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
      intro: input.intro.trim().slice(0, BLUEPRINT_LIMITS.INTRO_MAX),
      schoolLogoDataUrl: (input.schoolLogoDataUrl || '').slice(0, BLUEPRINT_LIMITS.LOGO_DATA_URL_MAX),
      links: cleanLinks,
      antiCheat: sanitizeAntiCheat(input.antiCheat),
      schedule: sanitizeSchedule(input.schedule),
      isActive: Boolean(input.isActive),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(docRef, createPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    return;
  }

  const updatePayload = {
    schoolName: input.schoolName.trim().slice(0, BLUEPRINT_LIMITS.SCHOOL_NAME_MAX),
    schoolLevel: input.schoolLevel === 'SMA' ? 'SMA' : 'SMP',
    requireParticipantPassword: Boolean(input.requireParticipantPassword),
    title: input.title.trim().slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
    intro: input.intro.trim().slice(0, BLUEPRINT_LIMITS.INTRO_MAX),
    schoolLogoDataUrl: (input.schoolLogoDataUrl || '').slice(0, BLUEPRINT_LIMITS.LOGO_DATA_URL_MAX),
    links: cleanLinks,
    antiCheat: sanitizeAntiCheat(input.antiCheat),
    schedule: sanitizeSchedule(input.schedule),
    isActive: Boolean(input.isActive),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(docRef, updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function togglePortalActive(code: string, isActive: boolean): Promise<void> {
  const path = `${PORTALS_COLLECTION}/${code}`;
  try {
    await updateDoc(doc(db, PORTALS_COLLECTION, code), {
      isActive,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function togglePortalParticipantPassword(
  code: string,
  requireParticipantPassword: boolean,
): Promise<void> {
  const path = `${PORTALS_COLLECTION}/${code}`;
  try {
    await updateDoc(doc(db, PORTALS_COLLECTION, code), {
      requireParticipantPassword,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePortal(code: string): Promise<void> {
  const path = `${PORTALS_COLLECTION}/${code}`;
  try {
    await deleteDoc(doc(db, PORTALS_COLLECTION, code));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function logExamEvent(
  portalCode: string,
  event: Omit<ExamEvent, 'id' | 'createdAt'>,
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  if (!isValidPortalCode(code)) return;

  const eventId = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const payload = {
    studentName: event.studentName.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NAME_MAX) || 'Siswa',
    studentClass: event.studentClass.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_CLASS_MAX),
    studentNumber: (event.studentNumber || '').trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NUMBER_MAX),
    subjectName: event.subjectName.trim().slice(0, BLUEPRINT_LIMITS.LINK_NAME_MAX) || 'Asesmen',
    eventType: event.eventType,
    detail: event.detail.trim().slice(0, BLUEPRINT_LIMITS.EVENT_DETAIL_MAX),
    violationCount: Math.min(100, Math.max(0, Math.round(event.violationCount))),
    deviceType: event.deviceType,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, PORTALS_COLLECTION, code, 'events', eventId), payload);
  } catch (error) {
    console.warn('Gagal mencatat log ujian:', error);
  }
}

export function subscribePortalEvents(
  portalCode: string,
  onData: (events: ExamEvent[]) => void,
  onError: (err: Error) => void,
): () => void {
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/events`;
  const q = query(
    collection(db, PORTALS_COLLECTION, code, 'events'),
    orderBy('createdAt', 'desc'),
    limit(100),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const events = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ExamEvent, 'id'>),
      }));
      onData(events);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function clearPortalEvents(portalCode: string, eventIds: string[]): Promise<void> {
  if (eventIds.length === 0) return;
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/events`;
  try {
    const batch = writeBatch(db);
    eventIds.slice(0, 100).forEach((id) => {
      batch.delete(doc(db, PORTALS_COLLECTION, code, 'events', id));
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Student Login Sessions & Reset Recovery ---

export type ClaimSessionResult =
  | {
      ok: true;
      session: StudentSession;
      wasReset: boolean;
    }
  | {
      ok: false;
      reason: 'already_logged_in';
      existingSession: StudentSession;
    };

export async function claimOrResumeStudentSession(
  portalCode: string,
  studentName: string,
  studentClass: string,
  deviceToken: string,
  studentNumber: string = '',
): Promise<ClaimSessionResult> {
  const code = normalizePortalCode(portalCode);
  const cleanName = studentName.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NAME_MAX);
  const cleanClass = studentClass.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_CLASS_MAX);
  const cleanNumber = studentNumber.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NUMBER_MAX);
  const sessionId = buildStudentSessionId(cleanName, cleanClass, cleanNumber);
  const sessionRef = doc(db, PORTALS_COLLECTION, code, 'sessions', sessionId);
  const path = `${PORTALS_COLLECTION}/${code}/sessions/${sessionId}`;
  const deviceType = detectDeviceType();

  let snap;
  try {
    snap = await getDoc(sessionRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!snap.exists()) {
    const newSession: StudentSession = {
      sessionId,
      studentName: cleanName,
      studentClass: cleanClass,
      studentNumber: cleanNumber,
      activeDeviceToken: deviceToken.slice(0, 64),
      deviceType,
      status: 'online',
      currentSubjectName: '',
      completedLinkIds: [],
      violationCount: 0,
      loginCount: 1,
      lastDetail: 'Masuk portal asesmen',
    };

    try {
      await setDoc(sessionRef, {
        ...newSession,
        loginAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }

    return { ok: true, session: newSession, wasReset: false };
  }

  const existing = snap.data() as StudentSession;
  const isUnclaimedOrReset = !existing.activeDeviceToken || existing.status === 'reset';
  const isSameDevice = existing.activeDeviceToken === deviceToken;

  if (!isUnclaimedOrReset && !isSameDevice) {
    return {
      ok: false,
      reason: 'already_logged_in',
      existingSession: existing,
    };
  }

  const wasReset = existing.activeDeviceToken === '' || existing.status === 'reset';
  const nextLoginCount = Math.min(500, (existing.loginCount || 1) + (wasReset ? 1 : 0));
  const nextCompleted = Array.isArray(existing.completedLinkIds)
    ? existing.completedLinkIds.slice(0, 25)
    : [];
  const finalNumber = cleanNumber || existing.studentNumber || '';

  const updated: StudentSession = {
    ...existing,
    studentNumber: finalNumber,
    activeDeviceToken: deviceToken.slice(0, 64),
    deviceType,
    status: existing.status === 'locked' ? 'locked' : 'online',
    completedLinkIds: nextCompleted,
    loginCount: nextLoginCount,
    lastDetail: wasReset
      ? 'Login ulang berhasil setelah reset pengawas (data tersimpan)'
      : 'Melanjutkan sesi di perangkat ini',
  };

  try {
    await updateDoc(sessionRef, {
      activeDeviceToken: updated.activeDeviceToken,
      deviceType: updated.deviceType,
      status: updated.status,
      currentSubjectName: updated.currentSubjectName || '',
      studentNumber: finalNumber,
      completedLinkIds: updated.completedLinkIds,
      violationCount: updated.violationCount || 0,
      loginCount: updated.loginCount,
      lastDetail: updated.lastDetail,
      lastSeenAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return { ok: true, session: updated, wasReset };
}

export async function updateStudentSessionState(
  portalCode: string,
  sessionId: string,
  deviceToken: string,
  patch: {
    status: StudentSessionStatus;
    currentSubjectName: string;
    completedLinkIds: string[];
    violationCount: number;
    lastDetail: string;
    loginCount: number;
    studentNumber?: string;
  },
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  if (!isValidPortalCode(code) || !sessionId) return;
  const sessionRef = doc(db, PORTALS_COLLECTION, code, 'sessions', sessionId);
  const updateBody: Record<string, unknown> = {
    activeDeviceToken: deviceToken.slice(0, 64),
    deviceType: detectDeviceType(),
    status: patch.status,
    currentSubjectName: patch.currentSubjectName.slice(0, BLUEPRINT_LIMITS.LINK_NAME_MAX),
    completedLinkIds: patch.completedLinkIds.slice(0, 25),
    violationCount: Math.min(100, Math.max(0, Math.round(patch.violationCount))),
    loginCount: Math.min(500, Math.max(1, Math.round(patch.loginCount))),
    lastDetail: patch.lastDetail.slice(0, BLUEPRINT_LIMITS.EVENT_DETAIL_MAX),
    lastSeenAt: serverTimestamp(),
  };
  if (patch.studentNumber !== undefined) {
    updateBody.studentNumber = patch.studentNumber.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NUMBER_MAX);
  }
  try {
    await updateDoc(sessionRef, updateBody);
  } catch (error) {
    console.warn('Gagal memperbarui status sesi siswa:', error);
  }
}

export function subscribeSingleStudentSession(
  portalCode: string,
  sessionId: string,
  onChange: (session: StudentSession | null) => void,
): () => void {
  const code = normalizePortalCode(portalCode);
  const sessionRef = doc(db, PORTALS_COLLECTION, code, 'sessions', sessionId);
  return onSnapshot(
    sessionRef,
    (snap) => {
      onChange(snap.exists() ? (snap.data() as StudentSession) : null);
    },
    (error) => {
      console.warn('Session listener warning:', error);
    },
  );
}

export function subscribePortalSessions(
  portalCode: string,
  onData: (sessions: StudentSession[]) => void,
  onError: (err: Error) => void,
): () => void {
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/sessions`;
  const q = query(
    collection(db, PORTALS_COLLECTION, code, 'sessions'),
    orderBy('lastSeenAt', 'desc'),
    limit(100),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => d.data() as StudentSession);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function resetStudentSessionLogin(
  portalCode: string,
  sessionId: string,
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/sessions/${sessionId}`;
  try {
    await updateDoc(doc(db, PORTALS_COLLECTION, code, 'sessions', sessionId), {
      activeDeviceToken: '',
      status: 'reset',
      currentSubjectName: '',
      lastDetail: 'Login di-reset pengawas (progres soal tetap tersimpan)',
      lastSeenAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStudentSession(
  portalCode: string,
  sessionId: string,
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/sessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, PORTALS_COLLECTION, code, 'sessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- CBT Native Questions, Teacher-Only Answer Keys & Submissions ---

function sanitizeQuestionForFirestore(
  q: Omit<CbtQuestion, 'updatedAt'>,
  orderIndex: number,
  examId: string,
) {
  const isJodoh = q.type === 'JODOH';
  const rawPairs = (q.pairs || []).slice(0, 10);
  const matchOptions = isJodoh
    ? Array.from(
        new Set(
          [
            ...rawPairs.map((pr) => String(pr.right || '').trim().slice(0, 500)),
            ...(q.matchOptions || []).map((opt) => String(opt || '').trim().slice(0, 500)),
          ].filter(Boolean),
        ),
      )
        .sort((a, b) => a.localeCompare(b, 'id'))
        .slice(0, 15)
    : undefined;

  const baseDoc: Record<string, unknown> = {
    id: q.id.slice(0, 64),
    examId: examId.slice(0, 64),
    orderIndex: Math.max(0, Math.min(500, Math.round(orderIndex))),
    type: q.type,
    prompt: (q.prompt || '').slice(0, 5000),
    stemImages: (q.stemImages || []).filter(Boolean).slice(0, 4),
    options: (q.options || []).slice(0, 6).map((opt) => {
      const clean: { label: string; text: string; imageDataUrl?: string } = {
        label: String(opt.label || '').slice(0, 4),
        text: String(opt.text || '').slice(0, 1000),
      };
      if (opt.imageDataUrl) {
        clean.imageDataUrl = opt.imageDataUrl;
      }
      return clean;
    }),
    statements: (q.statements || []).slice(0, 10).map((st, idx) => ({
      id: String(st.id || `s_${idx + 1}`).slice(0, 32),
      text: String(st.text || '').slice(0, 1000),
    })),
    pairs: rawPairs.map((pr, idx) => ({
      id: String(pr.id || `p_${idx + 1}`).slice(0, 32),
      left: String(pr.left || '').slice(0, 500),
      right: isJodoh ? '' : String(pr.right || '').slice(0, 500),
    })),
    points: Math.max(0, Math.min(1000, Number(q.points) || 1)),
    updatedAt: serverTimestamp(),
  };

  if (isJodoh && matchOptions) {
    baseDoc.matchOptions = matchOptions;
  }

  return baseDoc as Record<string, unknown> & { id: string; type: CbtQuestion['type']; points: number };
}

function sanitizeAnswerKeyEntry(entry: CbtAnswerKeyEntry): CbtAnswerKeyEntry {
  const clean: CbtAnswerKeyEntry = {
    type: entry.type,
    points: Math.max(0, Math.min(1000, Number(entry.points) || 1)),
  };
  if (entry.correctOption !== undefined) {
    clean.correctOption = String(entry.correctOption).slice(0, 4);
  }
  if (entry.correctOptions !== undefined) {
    clean.correctOptions = entry.correctOptions.map((s) => String(s).slice(0, 4));
  }
  if (entry.correctStatements !== undefined) {
    clean.correctStatements = entry.correctStatements.map((s) => (s === 'S' ? 'S' : 'B'));
  }
  if (entry.correctPairs !== undefined) {
    const cleanPairs: Record<string, string> = {};
    Object.entries(entry.correctPairs).forEach(([k, v]) => {
      cleanPairs[String(k).slice(0, 32)] = String(v || '').slice(0, 500);
    });
    clean.correctPairs = cleanPairs;
  }
  if (entry.correctText !== undefined) {
    clean.correctText = String(entry.correctText).slice(0, 2000);
  }
  return clean;
}

export async function loadExamQuestions(
  portalCode: string,
  examId: string,
): Promise<CbtQuestion[]> {
  const code = normalizePortalCode(portalCode);
  if (!isValidPortalCode(code) || !examId) return [];
  const path = `${PORTALS_COLLECTION}/${code}/questions`;
  try {
    const q = query(
      collection(db, PORTALS_COLLECTION, code, 'questions'),
      where('examId', '==', examId),
      limit(250),
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as CbtQuestion);
    return items.sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function loadExamAnswerKeys(
  portalCode: string,
  examId: string,
): Promise<CbtAnswerKeyDoc | null> {
  const code = normalizePortalCode(portalCode);
  if (!isValidPortalCode(code) || !examId) return null;
  const path = `${PORTALS_COLLECTION}/${code}/answerKeys/${examId}`;
  try {
    const snap = await getDoc(doc(db, PORTALS_COLLECTION, code, 'answerKeys', examId));
    return snap.exists() ? (snap.data() as CbtAnswerKeyDoc) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveExamQuestionsAndKeys(
  portalCode: string,
  examId: string,
  items: ParsedWordQuestion[],
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  if (!isValidPortalCode(code) || !examId) {
    throw new Error('Kode portal atau ID mata pelajaran tidak valid.');
  }
  const cleanExamId = examId.trim().slice(0, 64);
  const limited = items.slice(0, 200);
  const path = `${PORTALS_COLLECTION}/${code}/questions`;

  try {
    // Load existing question IDs for this exam so deleted ones are removed
    const existingQ = query(
      collection(db, PORTALS_COLLECTION, code, 'questions'),
      where('examId', '==', cleanExamId),
      limit(250),
    );
    const existingSnap = await getDocs(existingQ);
    const nextIds = new Set(limited.map((it) => it.question.id));

    type BatchOp = { type: 'set' | 'delete'; ref: ReturnType<typeof doc>; data?: Record<string, unknown> };
    const ops: BatchOp[] = [];

    existingSnap.docs.forEach((d) => {
      if (!nextIds.has(d.id)) {
        ops.push({
          type: 'delete',
          ref: doc(db, PORTALS_COLLECTION, code, 'questions', d.id),
        });
      }
    });

    const keysMap: Record<string, CbtAnswerKeyEntry> = {};
    limited.forEach((it, idx) => {
      const qData = sanitizeQuestionForFirestore(it.question, idx, cleanExamId);
      ops.push({
        type: 'set',
        ref: doc(db, PORTALS_COLLECTION, code, 'questions', qData.id),
        data: qData,
      });
      let nextAnswerKey: CbtAnswerKeyEntry = {
        ...it.answerKey,
        type: qData.type,
        points: qData.points,
      };
      if (qData.type === 'JODOH') {
        const mergedPairs: Record<string, string> = { ...(it.answerKey.correctPairs || {}) };
        (it.question.pairs || []).forEach((pr, pIdx) => {
          const pId = String(pr.id || `p_${pIdx + 1}`).slice(0, 32);
          if (pr.right && pr.right.trim()) {
            mergedPairs[pId] = pr.right.trim();
          }
        });
        nextAnswerKey = { ...nextAnswerKey, correctPairs: mergedPairs };
      }
      keysMap[qData.id] = sanitizeAnswerKeyEntry(nextAnswerKey);
    });

    ops.push({
      type: 'set',
      ref: doc(db, PORTALS_COLLECTION, code, 'answerKeys', cleanExamId),
      data: {
        examId: cleanExamId,
        keys: keysMap,
        updatedAt: serverTimestamp(),
      },
    });

    // Firestore writeBatch limit is 500 operations; chunk safely at 400
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      ops.slice(i, i + 400).forEach((op) => {
        if (op.type === 'delete') {
          batch.delete(op.ref);
        } else if (op.data) {
          batch.set(op.ref, op.data);
        }
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function submitCbtExam(
  portalCode: string,
  input: {
    examId: string;
    examName: string;
    sessionId: string;
    studentName: string;
    studentClass: string;
    studentNumber?: string;
    answers: Record<string, CbtStudentAnswerValue>;
    elapsedSeconds: number;
    violationCount: number;
    deviceType: 'desktop' | 'mobile';
  },
): Promise<string> {
  const code = normalizePortalCode(portalCode);
  const subId = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `${PORTALS_COLLECTION}/${code}/submissions/${subId}`;

  // Strip undefined properties from answers map
  const cleanAnswers: Record<string, CbtStudentAnswerValue> = {};
  Object.entries(input.answers || {}).forEach(([qId, val]) => {
    if (!val) return;
    const entry: CbtStudentAnswerValue = {};
    if (val.selectedOption !== undefined) entry.selectedOption = String(val.selectedOption);
    if (val.selectedOptions !== undefined) entry.selectedOptions = [...val.selectedOptions];
    if (val.statementChoices !== undefined) entry.statementChoices = { ...val.statementChoices };
    if (val.pairMatches !== undefined) entry.pairMatches = { ...val.pairMatches };
    if (val.textAnswer !== undefined) entry.textAnswer = String(val.textAnswer).slice(0, 4000);
    cleanAnswers[qId.slice(0, 64)] = entry;
  });

  const payload = {
    examId: input.examId.trim().slice(0, 64),
    examName: input.examName.trim().slice(0, BLUEPRINT_LIMITS.LINK_NAME_MAX) || 'CBT',
    sessionId: input.sessionId.slice(0, 80),
    studentName: input.studentName.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NAME_MAX) || 'Siswa',
    studentClass: input.studentClass.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_CLASS_MAX),
    studentNumber: (input.studentNumber || '').trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NUMBER_MAX),
    answers: cleanAnswers,
    manualScores: {},
    elapsedSeconds: Math.max(0, Math.min(86400, Math.round(input.elapsedSeconds))),
    violationCount: Math.max(0, Math.min(100, Math.round(input.violationCount))),
    deviceType: input.deviceType,
    submittedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, PORTALS_COLLECTION, code, 'submissions', subId), payload);
    return subId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribePortalSubmissions(
  portalCode: string,
  onData: (submissions: CbtSubmission[]) => void,
  onError: (err: Error) => void,
): () => void {
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/submissions`;
  const q = query(
    collection(db, PORTALS_COLLECTION, code, 'submissions'),
    orderBy('submittedAt', 'desc'),
    limit(200),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CbtSubmission, 'id'>),
      }));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function saveSubmissionManualScores(
  portalCode: string,
  submissionId: string,
  manualScores: Record<string, number>,
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/submissions/${submissionId}`;
  const cleanScores: Record<string, number> = {};
  Object.entries(manualScores).forEach(([qId, score]) => {
    if (typeof score === 'number' && !Number.isNaN(score) && score >= 0) {
      cleanScores[qId.slice(0, 64)] = Math.min(1000, Math.round(score * 100) / 100);
    }
  });
  try {
    await updateDoc(doc(db, PORTALS_COLLECTION, code, 'submissions', submissionId), {
      manualScores: cleanScores,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCbtSubmission(
  portalCode: string,
  submissionId: string,
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/submissions/${submissionId}`;
  try {
    await deleteDoc(doc(db, PORTALS_COLLECTION, code, 'submissions', submissionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Exam Participants, Password Check & Cards ---

export async function verifyParticipantLogin(
  portalCode: string,
  studentNumber: string,
  password: string,
): Promise<ParticipantCheck | null> {
  const code = normalizePortalCode(portalCode);
  if (!isValidPortalCode(code)) return null;
  const checkId = await hashParticipantCheck(code, studentNumber, password);
  if (!checkId) return null;
  const path = `${PORTALS_COLLECTION}/${code}/participantChecks/${checkId}`;
  try {
    const snap = await getDoc(doc(db, PORTALS_COLLECTION, code, 'participantChecks', checkId));
    if (!snap.exists()) return null;
    return snap.data() as ParticipantCheck;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribePortalParticipants(
  portalCode: string,
  onData: (participants: ExamParticipant[]) => void,
  onError: (err: Error) => void,
): () => void {
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/participants`;
  const q = query(
    collection(db, PORTALS_COLLECTION, code, 'participants'),
    orderBy('studentNumber', 'asc'),
    limit(500),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => d.data() as ExamParticipant);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function upsertPortalParticipant(
  portalCode: string,
  input: {
    id?: string;
    studentName: string;
    studentClass: string;
    studentNumber: string;
    room: string;
    password: string;
    previousCheckHash?: string;
  },
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  if (!isValidPortalCode(code)) {
    throw new Error('Kode portal tidak valid.');
  }

  const participantId =
    (input.id || `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`)
      .trim()
      .slice(0, 64);
  const studentName = input.studentName.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NAME_MAX);
  const studentClass = input.studentClass.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_CLASS_MAX);
  const studentNumber = input.studentNumber.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NUMBER_MAX);
  const room = input.room.trim().slice(0, BLUEPRINT_LIMITS.PARTICIPANT_ROOM_MAX);
  const password = input.password.trim().slice(0, BLUEPRINT_LIMITS.PARTICIPANT_PASSWORD_MAX);

  if (!studentName) {
    throw new Error('Nama peserta wajib diisi.');
  }

  const checkHash =
    studentNumber && password
      ? await hashParticipantCheck(code, studentNumber, password)
      : '';

  const path = `${PORTALS_COLLECTION}/${code}/participants/${participantId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, PORTALS_COLLECTION, code, 'participants', participantId), {
      id: participantId,
      studentName,
      studentClass,
      studentNumber,
      room,
      password,
      checkHash,
      updatedAt: serverTimestamp(),
    });

    if (input.previousCheckHash && input.previousCheckHash !== checkHash) {
      batch.delete(doc(db, PORTALS_COLLECTION, code, 'participantChecks', input.previousCheckHash));
    }

    if (checkHash) {
      batch.set(doc(db, PORTALS_COLLECTION, code, 'participantChecks', checkHash), {
        checkId: checkHash,
        participantId,
        studentName,
        studentClass,
        studentNumber,
        room,
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function importPortalParticipants(
  portalCode: string,
  rows: Array<{
    studentName: string;
    studentClass: string;
    studentNumber: string;
    room: string;
    password: string;
  }>,
): Promise<number> {
  const code = normalizePortalCode(portalCode);
  if (!isValidPortalCode(code)) {
    throw new Error('Kode portal tidak valid.');
  }
  const cleanRows = rows
    .map((r) => ({
      studentName: r.studentName.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NAME_MAX),
      studentClass: r.studentClass.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_CLASS_MAX),
      studentNumber: r.studentNumber.trim().slice(0, BLUEPRINT_LIMITS.STUDENT_NUMBER_MAX),
      room: r.room.trim().slice(0, BLUEPRINT_LIMITS.PARTICIPANT_ROOM_MAX),
      password: r.password.trim().slice(0, BLUEPRINT_LIMITS.PARTICIPANT_PASSWORD_MAX),
    }))
    .filter((r) => r.studentName.length > 0)
    .slice(0, 400);

  if (cleanRows.length === 0) return 0;

  type BatchOp = {
    ref: ReturnType<typeof doc>;
    data: Record<string, unknown>;
  };
  const ops: BatchOp[] = [];
  const baseTs = Date.now().toString(36);

  for (let i = 0; i < cleanRows.length; i += 1) {
    const r = cleanRows[i];
    const participantId = `p_${baseTs}_${i}_${Math.random().toString(36).slice(2, 5)}`;
    const checkHash =
      r.studentNumber && r.password
        ? await hashParticipantCheck(code, r.studentNumber, r.password)
        : '';

    ops.push({
      ref: doc(db, PORTALS_COLLECTION, code, 'participants', participantId),
      data: {
        id: participantId,
        studentName: r.studentName,
        studentClass: r.studentClass,
        studentNumber: r.studentNumber,
        room: r.room,
        password: r.password,
        checkHash,
        updatedAt: serverTimestamp(),
      },
    });

    if (checkHash) {
      ops.push({
        ref: doc(db, PORTALS_COLLECTION, code, 'participantChecks', checkHash),
        data: {
          checkId: checkHash,
          participantId,
          studentName: r.studentName,
          studentClass: r.studentClass,
          studentNumber: r.studentNumber,
          room: r.room,
        },
      });
    }
  }

  const path = `${PORTALS_COLLECTION}/${code}/participants`;
  try {
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      ops.slice(i, i + 400).forEach((op) => {
        batch.set(op.ref, op.data);
      });
      await batch.commit();
    }
    return cleanRows.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePortalParticipant(
  portalCode: string,
  participant: ExamParticipant,
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  const path = `${PORTALS_COLLECTION}/${code}/participants/${participant.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, PORTALS_COLLECTION, code, 'participants', participant.id));
    if (participant.checkHash) {
      batch.delete(doc(db, PORTALS_COLLECTION, code, 'participantChecks', participant.checkHash));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function regenerateAllParticipantPasswords(
  portalCode: string,
  participants: ExamParticipant[],
): Promise<void> {
  const code = normalizePortalCode(portalCode);
  if (!isValidPortalCode(code) || participants.length === 0) return;
  const path = `${PORTALS_COLLECTION}/${code}/participants`;

  type Op =
    | { type: 'set'; ref: ReturnType<typeof doc>; data: Record<string, unknown> }
    | { type: 'delete'; ref: ReturnType<typeof doc> };

  const ops: Op[] = [];
  for (const p of participants) {
    const newPass = generateExamPassword(6);
    const newHash = p.studentNumber
      ? await hashParticipantCheck(code, p.studentNumber, newPass)
      : '';

    ops.push({
      type: 'set',
      ref: doc(db, PORTALS_COLLECTION, code, 'participants', p.id),
      data: {
        id: p.id,
        studentName: p.studentName,
        studentClass: p.studentClass,
        studentNumber: p.studentNumber,
        room: p.room,
        password: newPass,
        checkHash: newHash,
        updatedAt: serverTimestamp(),
      },
    });

    if (p.checkHash && p.checkHash !== newHash) {
      ops.push({
        type: 'delete',
        ref: doc(db, PORTALS_COLLECTION, code, 'participantChecks', p.checkHash),
      });
    }

    if (newHash) {
      ops.push({
        type: 'set',
        ref: doc(db, PORTALS_COLLECTION, code, 'participantChecks', newHash),
        data: {
          checkId: newHash,
          participantId: p.id,
          studentName: p.studentName,
          studentClass: p.studentClass,
          studentNumber: p.studentNumber,
          room: p.room,
        },
      });
    }
  }

  try {
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      ops.slice(i, i + 400).forEach((op) => {
        if (op.type === 'delete') batch.delete(op.ref);
        else batch.set(op.ref, op.data);
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
