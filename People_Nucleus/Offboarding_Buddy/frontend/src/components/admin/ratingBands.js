/* One meaning for an area rating (1-10) in every console view, the same as the
   API's (backend/src/ratingBands.js):
     1-4  low, 5-6 mixed, 7-10 positive.
   An average is banded the same way (6.5 is mixed, 7.0 positive). An interview
   is at risk when it carries a disclosure or any area is rated low. */
export const LOW_MAX = 4;
export const POSITIVE_MIN = 7;

export function band(rating) {
  if (rating === null || rating === undefined || Number.isNaN(Number(rating))) return null;
  const r = Number(rating);
  return r <= LOW_MAX ? "low" : r < POSITIVE_MIN ? "mixed" : "positive";
}

export const BAND_META = {
  low: { label: "Low", tone: "rose" },
  mixed: { label: "Mixed", tone: "amber" },
  positive: { label: "Positive", tone: "emerald" }
};

export const bandMeta = rating => BAND_META[band(rating)] || { label: "Not rated", tone: "zinc" };
