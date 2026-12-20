/**
 * SCORM run-time adapter.
 *
 * A SCO looks for its LMS by walking up `window.parent` until it finds an object
 * called `API` (SCORM 1.2) or `API_1484_11` (SCORM 2004). Installing both on the
 * player window is therefore all that is required for either generation of
 * package to bind — no iframe messaging, no shim inside the course.
 *
 * This module is deliberately framework-free so the behaviour can be reasoned
 * about (and tested) independently of React.
 */

export type ScormVersion = "1.2" | "2004";

export interface RuntimeLogEntry {
  at: number;
  call: string;
  detail?: string;
  result: string;
  error?: number;
}

export interface RuntimeOptions {
  version: ScormVersion;
  learnerId: string;
  learnerName: string;
  masteryScore?: number;
  /** CMI values from a previous session, for resume. */
  initial?: Record<string, string>;
  onPersist: (cmi: Record<string, string>, reason: "init" | "commit" | "terminate") => void;
  onLog: (entry: RuntimeLogEntry) => void;
  /** Fires whenever the SCO writes, so the UI can mirror live state. */
  onChange?: (cmi: Record<string, string>) => void;
}

const ERR = {
  none: 0,
  general: 101,
  notInitialised: 301,
  invalidArgument: 201,
  notImplemented: 401,
  readOnly: 403,
  writeOnly: 404,
  typeMismatch: 405,
} as const;

const ERROR_STRINGS: Record<number, string> = {
  0: "No error",
  101: "General exception",
  201: "Invalid argument error",
  301: "Not initialized",
  401: "Not implemented error",
  403: "Element is read only",
  404: "Element is write only",
  405: "Incorrect data type",
};

/** Read-only elements: writes are rejected with 403, as the spec requires. */
const READ_ONLY = new Set([
  "cmi.core.student_id",
  "cmi.core.student_name",
  "cmi.core.credit",
  "cmi.core.entry",
  "cmi.core.total_time",
  "cmi.core.lesson_mode",
  "cmi.launch_data",
  "cmi.student_data.mastery_score",
  "cmi.learner_id",
  "cmi.learner_name",
  "cmi.credit",
  "cmi.entry",
  "cmi.mode",
  "cmi.total_time",
  "cmi.scaled_passing_score",
  "cmi.max_time_allowed",
]);

const CHILDREN: Record<string, string> = {
  "cmi.core._children":
    "student_id,student_name,lesson_location,credit,lesson_status,entry,score,total_time,lesson_mode,exit,session_time",
  "cmi.core.score._children": "raw,min,max",
  "cmi.score._children": "scaled,raw,min,max",
  "cmi.objectives._children": "id,score,status",
  "cmi.student_data._children": "mastery_score,max_time_allowed,time_limit_action",
  "cmi.interactions._children":
    "id,objectives,time,type,correct_responses,weighting,student_response,result,latency",
  "cmi._children": "",
};

/* --------------------------- Time formatting ----------------------- */

/** SCORM 1.2 CMITimespan — HHHH:MM:SS.SS */
export function formatTimespan12(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${sec
    .toFixed(2)
    .padStart(5, "0")}`;
}

/** SCORM 2004 ISO-8601 duration — PT1H30M12S */
export function formatDuration2004(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.round((s % 60) * 100) / 100;
  let out = "PT";
  if (h) out += `${h}H`;
  if (m) out += `${m}M`;
  if (sec || (!h && !m)) out += `${sec}S`;
  return out;
}

export function parseTimeToSeconds(raw: string | undefined): number {
  if (!raw) return 0;
  const iso = raw.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/i);
  if (iso && (iso[1] || iso[2] || iso[3] || iso[4])) {
    return (
      Number(iso[1] ?? 0) * 86400 +
      Number(iso[2] ?? 0) * 3600 +
      Number(iso[3] ?? 0) * 60 +
      Number(iso[4] ?? 0)
    );
  }
  const hms = raw.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
  return 0;
}

/* ----------------------------- Data model -------------------------- */

/** True when a previous attempt left something to come back to. */
function isResuming(opts: RuntimeOptions): boolean {
  return Boolean(
    opts.initial?.["cmi.core.lesson_location"] ||
      opts.initial?.["cmi.location"] ||
      opts.initial?.["cmi.suspend_data"],
  );
}

function defaults(opts: RuntimeOptions): Record<string, string> {
  const resuming = isResuming(opts);

  if (opts.version === "1.2") {
    return {
      "cmi.core.student_id": opts.learnerId,
      "cmi.core.student_name": opts.learnerName,
      "cmi.core.lesson_status": "not attempted",
      "cmi.core.lesson_location": "",
      "cmi.core.credit": "credit",
      "cmi.core.entry": resuming ? "resume" : "ab-initio",
      "cmi.core.score.raw": "",
      "cmi.core.score.min": "0",
      "cmi.core.score.max": "100",
      "cmi.core.total_time": "0000:00:00.00",
      "cmi.core.lesson_mode": "normal",
      "cmi.core.exit": "",
      "cmi.core.session_time": "0000:00:00.00",
      "cmi.suspend_data": "",
      "cmi.launch_data": "",
      "cmi.comments": "",
      "cmi.objectives._count": "0",
      "cmi.interactions._count": "0",
      ...(opts.masteryScore !== undefined
        ? { "cmi.student_data.mastery_score": String(opts.masteryScore) }
        : {}),
    };
  }

  return {
    "cmi.learner_id": opts.learnerId,
    "cmi.learner_name": opts.learnerName,
    "cmi.completion_status": "not attempted",
    "cmi.success_status": "unknown",
    "cmi.location": "",
    "cmi.credit": "credit",
    "cmi.entry": resuming ? "resume" : "ab-initio",
    "cmi.score.scaled": "",
    "cmi.score.raw": "",
    "cmi.score.min": "0",
    "cmi.score.max": "100",
    "cmi.progress_measure": "",
    "cmi.total_time": "PT0H0M0S",
    "cmi.mode": "normal",
    "cmi.exit": "",
    "cmi.session_time": "PT0H0M0S",
    "cmi.suspend_data": "",
    "cmi.launch_data": "",
    "cmi.objectives._count": "0",
    "cmi.interactions._count": "0",
    ...(opts.masteryScore !== undefined
      ? { "cmi.scaled_passing_score": String(opts.masteryScore / 100) }
      : {}),
  };
}

/* ------------------------------ Adapter ---------------------------- */

interface Adapter {
  cmi: Record<string, string>;
  initialised: boolean;
  terminated: boolean;
  lastError: number;
  api12: Record<string, (...args: string[]) => string>;
  api2004: Record<string, (...args: string[]) => string>;
}

export function createAdapter(opts: RuntimeOptions): Adapter {
  const cmi: Record<string, string> = { ...defaults(opts), ...(opts.initial ?? {}) };
  // Session-scoped and LMS-owned fields must never be inherited from the
  // previous attempt — `entry` in particular, which the stored CMI carries as
  // "ab-initio" from the first attempt and would otherwise mask the resume.
  const entry = isResuming(opts) ? "resume" : "ab-initio";
  if (opts.version === "1.2") {
    cmi["cmi.core.session_time"] = "0000:00:00.00";
    cmi["cmi.core.exit"] = "";
    cmi["cmi.core.entry"] = entry;
    cmi["cmi.core.student_id"] = opts.learnerId;
    cmi["cmi.core.student_name"] = opts.learnerName;
  } else {
    cmi["cmi.session_time"] = "PT0H0M0S";
    cmi["cmi.exit"] = "";
    cmi["cmi.entry"] = entry;
    cmi["cmi.learner_id"] = opts.learnerId;
    cmi["cmi.learner_name"] = opts.learnerName;
  }

  const state: Adapter = {
    cmi,
    initialised: false,
    terminated: false,
    lastError: ERR.none,
    api12: {},
    api2004: {},
  };

  let sessionStart = 0;

  const log = (call: string, result: string, detail?: string, error?: number) =>
    opts.onLog({ at: Date.now(), call, detail, result, error });

  const sessionSeconds = () =>
    sessionStart ? (Date.now() - sessionStart) / 1000 : 0;

  /** Adds the elapsed session onto total_time, as the LMS is required to do. */
  const rollUpTime = () => {
    const sessionKey =
      opts.version === "1.2" ? "cmi.core.session_time" : "cmi.session_time";
    const totalKey = opts.version === "1.2" ? "cmi.core.total_time" : "cmi.total_time";

    // Prefer the SCO's own session_time; fall back to wall clock if it never set one.
    const reported = parseTimeToSeconds(state.cmi[sessionKey]);
    const elapsed = reported > 0 ? reported : sessionSeconds();
    if (reported === 0) {
      state.cmi[sessionKey] =
        opts.version === "1.2" ? formatTimespan12(elapsed) : formatDuration2004(elapsed);
    }
    const total = parseTimeToSeconds(state.cmi[totalKey]) + elapsed;
    state.cmi[totalKey] =
      opts.version === "1.2" ? formatTimespan12(total) : formatDuration2004(total);
  };

  const initialize = (label: string) => (arg = "") => {
    if (state.initialised) {
      state.lastError = ERR.general;
      log(label, "false", "already initialised", state.lastError);
      return "false";
    }
    state.initialised = true;
    state.terminated = false;
    state.lastError = ERR.none;
    sessionStart = Date.now();
    log(label, "true", arg || undefined);
    // Initialisation is the only reliable signal that a learner actually opened
    // the course, so it is what an attempt is counted from.
    opts.onPersist({ ...state.cmi }, "init");
    opts.onChange?.({ ...state.cmi });
    return "true";
  };

  const getValue = (label: string) => (element = "") => {
    if (!state.initialised || state.terminated) {
      state.lastError = ERR.notInitialised;
      log(label, "", element, state.lastError);
      return "";
    }
    if (!element) {
      state.lastError = ERR.invalidArgument;
      log(label, "", element, state.lastError);
      return "";
    }
    if (element in CHILDREN) {
      state.lastError = ERR.none;
      log(label, CHILDREN[element], element);
      return CHILDREN[element];
    }
    // Keep the session clock current for SCOs that poll it.
    if (element === "cmi.core.session_time" || element === "cmi.session_time") {
      const secs = sessionSeconds();
      const value =
        opts.version === "1.2" ? formatTimespan12(secs) : formatDuration2004(secs);
      state.lastError = ERR.none;
      log(label, value, element);
      return value;
    }
    const value = state.cmi[element];
    if (value === undefined) {
      // Unknown-but-plausible elements return empty with no error rather than
      // failing the course — real LMS behaviour, and far more forgiving of the
      // long tail of authoring tools.
      state.lastError = element.startsWith("cmi.") ? ERR.none : ERR.notImplemented;
      log(label, "", element, state.lastError);
      return "";
    }
    state.lastError = ERR.none;
    log(label, value, element);
    return value;
  };

  const setValue = (label: string) => (element = "", value = "") => {
    if (!state.initialised || state.terminated) {
      state.lastError = ERR.notInitialised;
      log(label, "false", `${element} = ${value}`, state.lastError);
      return "false";
    }
    if (!element) {
      state.lastError = ERR.invalidArgument;
      log(label, "false", element, state.lastError);
      return "false";
    }
    if (READ_ONLY.has(element)) {
      state.lastError = ERR.readOnly;
      log(label, "false", `${element} is read-only`, state.lastError);
      return "false";
    }
    state.cmi[element] = String(value);
    // Keep the array counters honest for interactions and objectives.
    const arrayMatch = element.match(/^(cmi\.(?:interactions|objectives))\.(\d+)\./);
    if (arrayMatch) {
      const [, root, index] = arrayMatch;
      const count = Math.max(Number(state.cmi[`${root}._count`] ?? 0), Number(index) + 1);
      state.cmi[`${root}._count`] = String(count);
    }
    state.lastError = ERR.none;
    log(label, "true", `${element} = ${value}`);
    opts.onChange?.({ ...state.cmi });
    return "true";
  };

  const commit = (label: string) => (arg = "") => {
    if (!state.initialised || state.terminated) {
      state.lastError = ERR.notInitialised;
      log(label, "false", arg || undefined, state.lastError);
      return "false";
    }
    state.lastError = ERR.none;
    opts.onPersist({ ...state.cmi }, "commit");
    log(label, "true", arg || undefined);
    return "true";
  };

  const finish = (label: string) => (arg = "") => {
    if (!state.initialised || state.terminated) {
      state.lastError = ERR.notInitialised;
      log(label, "false", arg || undefined, state.lastError);
      return "false";
    }
    rollUpTime();
    state.terminated = true;
    state.lastError = ERR.none;
    opts.onPersist({ ...state.cmi }, "terminate");
    log(label, "true", arg || undefined);
    opts.onChange?.({ ...state.cmi });
    return "true";
  };

  const getLastError = () => String(state.lastError);
  const getErrorString = (code = "") =>
    ERROR_STRINGS[Number(code)] ?? "Unknown error code";
  const getDiagnostic = (code = "") =>
    code ? `${code}: ${getErrorString(code)}` : ERROR_STRINGS[state.lastError] ?? "";

  state.api12 = {
    LMSInitialize: initialize("LMSInitialize"),
    LMSFinish: finish("LMSFinish"),
    LMSGetValue: getValue("LMSGetValue"),
    LMSSetValue: setValue("LMSSetValue"),
    LMSCommit: commit("LMSCommit"),
    LMSGetLastError: getLastError,
    LMSGetErrorString: getErrorString,
    LMSGetDiagnostic: getDiagnostic,
  };

  state.api2004 = {
    Initialize: initialize("Initialize"),
    Terminate: finish("Terminate"),
    GetValue: getValue("GetValue"),
    SetValue: setValue("SetValue"),
    Commit: commit("Commit"),
    GetLastError: getLastError,
    GetErrorString: getErrorString,
    GetDiagnostic: getDiagnostic,
  };

  return state;
}

/**
 * Publishes the adapter on the given window under both discovery names and
 * returns a teardown function.
 */
export function installScormApi(
  target: Window & typeof globalThis,
  opts: RuntimeOptions,
): { adapter: Adapter; uninstall: () => void } {
  const adapter = createAdapter(opts);
  const w = target as unknown as Record<string, unknown>;

  const previous12 = w.API;
  const previous2004 = w.API_1484_11;

  // SCORM 1.2 packages look for `API`; 2004 packages look for `API_1484_11`.
  // Both are published regardless of the manifest version, because a handful of
  // real-world packages declare one and call the other.
  w.API = adapter.api12;
  w.API_1484_11 = adapter.api2004;

  return {
    adapter,
    uninstall: () => {
      if (previous12 === undefined) delete w.API;
      else w.API = previous12;
      if (previous2004 === undefined) delete w.API_1484_11;
      else w.API_1484_11 = previous2004;
    },
  };
}
