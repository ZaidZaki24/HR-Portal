// SQLite (via Prisma) has no native Json column type here, so JSON-ish fields
// are stored as text. These helpers keep the stringify/parse at the edges.

function toJson(v) {
  return v === undefined || v === null ? null : JSON.stringify(v);
}

function fromJson(v, fallback) {
  if (v == null) return fallback;
  try {
    return JSON.parse(v);
  } catch (e) {
    return fallback;
  }
}

module.exports = { toJson, fromJson };
