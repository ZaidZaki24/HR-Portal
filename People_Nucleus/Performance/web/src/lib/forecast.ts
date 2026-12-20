import { z } from "zod";

import type { components } from "@/lib/api/schema";

import { apiSchema, requiredText } from "./form-rules";
import { formatPercent } from "./format";

/**
 * The Scorecard Forecast Agent on the screens (plan R2-3C; plain BRD
 * sections 7 and 11; A-138 to A-149). Every figure (likely value, range,
 * run-rate needed, projected score, the track record's error) is the API's,
 * worked out by the backend and shown as sent: nothing here adds, rounds or
 * projects. Its figures are never used for pay; Finance's official forecast
 * remains the reference number.
 */

export type Forecast = components["schemas"]["ForecastOut"];
export type LineForecast = components["schemas"]["LineForecastOut"];
export type TrackRow = components["schemas"]["TrackRowOut"];
export type NoteDraft = components["schemas"]["NoteDraftOut"];
export type Note = components["schemas"]["NoteOut"];
export type NoteList = components["schemas"]["NoteList"];
type NoteBody = components["schemas"]["NoteIn"];
type Band = NonNullable<LineForecast["band"]>;

/** Section 7's reminder, shown with every forecast and note. */
export const REFERENCE_TEXT =
  "A forecast, never used for pay. Finance's official forecast remains the reference number.";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "March 2027" for month 3. */
export function monthLabel(month: number, planYear: number): string {
  return `${MONTHS[month - 1] ?? ""} ${planYear}`.trim();
}

/** A measure's band (A-142) as words, never colour alone. */
const BAND_LABELS: Record<Band, string> = {
  on_track: "On track",
  at_risk: "At risk",
  off_track: "Off track",
};

export function bandLabel(band: LineForecast["band"]): string {
  return band ? BAND_LABELS[band] : "No band: levels missing";
}

/** The status tone a band uses beside its words (`StatusLabel` tones). */
export function bandTone(
  band: LineForecast["band"],
): "success" | "warning" | "danger" | "muted" {
  if (band === "on_track") return "success";
  if (band === "at_risk") return "warning";
  if (band === "off_track") return "danger";
  return "muted";
}

/** A value in its unit: "108 PKR m". */
export function unitText(value: string, unit: string | null): string {
  return unit ? `${value} ${unit}` : value;
}

/** The range (A-141): "99 to 117 PKR m", or the one value when it is a point. */
export function rangeText(line: Pick<LineForecast, "low" | "high" | "unit">) {
  return line.low === line.high
    ? unitText(line.low, line.unit)
    : unitText(`${line.low} to ${line.high}`, line.unit);
}

/** What each month left must bring for a level; at most, when lower is better. */
export function neededText(
  value: string | null,
  line: Pick<LineForecast, "unit" | "better">,
): string {
  if (value === null) return "";
  const amount = `${unitText(value, line.unit)} a month`;
  return line.better === "lower" ? `At most ${amount}` : amount;
}

/** Which pattern the forecast used (A-140), in words. */
export function patternText(
  line: Pick<LineForecast, "pattern" | "pattern_from">,
): string {
  return line.pattern === "last_year"
    ? `Adjusted for last year's months${line.pattern_from ? ` (${line.pattern_from})` : ""}`
    : "Even months: the plain year-to-date run-rate";
}

/** How the line's year is counted (A-139). */
export function countedText(counted: LineForecast["year_counted"]): string {
  return counted === "average" ? "Average of the months" : "Sum of the months";
}

/** The projected score (A-147): "109.6%, range 100% to 120%". */
export function projectedText(forecast: Forecast): string {
  const score = forecast.projected_score;
  if (!score) {
    return `Not projected: ${forecast.lines_forecast} of ${forecast.line_count} lines have a credit.`;
  }
  return score.low_percent === score.high_percent
    ? formatPercent(score.likely_percent)
    : `${formatPercent(score.likely_percent)}, range ${formatPercent(score.low_percent)} to ${formatPercent(score.high_percent)}`;
}

/** One kept forecast against the final score, in words (A-145). */
export function trackOutcome(row: TrackRow): string {
  if (row.final_percent === null) return "Final score not locked yet";
  if (row.likely_percent === null) return "No projected score was made";
  return row.in_range ? "Within the range" : "Outside the range";
}

/** The error in points, signed as the backend sent it: "+11.6 points". */
export function errorText(row: TrackRow): string {
  if (row.error_points === null) return "";
  const value = row.error_points;
  return `${value.startsWith("-") || value === "0" ? value : `+${value}`} points`;
}

// ---- the ELT note (A-143) ----------------------------------------------------------------

export const NOTE_MAX = 4000;

export const NOTE_LABELS = { text: "The note" } as const;

/** The note form asks only for the text; the month and the draft it started
 * from go with the action. The backend checks the month is closed. */
export const noteSchema = apiSchema<Pick<NoteBody, "text">>()(
  z.object({ text: requiredText(NOTE_MAX) }),
);
