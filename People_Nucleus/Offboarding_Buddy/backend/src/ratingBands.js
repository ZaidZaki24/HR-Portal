/* One meaning for an area rating (1-10), shared by the API and every console view
   (frontend/src/components/admin/ratingBands.js mirrors it):
     1-4  low       a real problem
     5-6  mixed
     7-10 positive
   An interview is at risk when it carries a disclosure or any area is rated low. */
const LOW_MAX = 4;
const MIXED_MAX = 6;

const band = rating => (typeof rating !== "number" ? null : rating <= LOW_MAX ? "low" : rating <= MIXED_MAX ? "mixed" : "positive");
const isAtRisk = (interview, ratings) => Boolean(interview.isFlagged) || ratings.some(r => typeof r.rating === "number" && r.rating <= LOW_MAX);

module.exports = { LOW_MAX, MIXED_MAX, band, isAtRisk };
