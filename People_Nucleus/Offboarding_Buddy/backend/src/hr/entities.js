/* JazzWorld's entities. HRBP access, HR uploads and every insight are scoped by
   these codes. Override with ENTITIES="CODE:Name,CODE:Name" when the list changes. */
const DEFAULT = "JAZZCASH:JazzCash,JAZZ_MOBILE:Jazz Mobile,ENTERPRISE:Enterprise,TEKNOSYS:Teknosys,JLV:JLV,JAZZSURE:JazzSure";

const ENTITIES = String(process.env.ENTITIES || DEFAULT)
  .split(",")
  .map(s => s.split(":").map(x => x.trim()))
  .filter(([code]) => code)
  .map(([code, name]) => ({ code: code.toUpperCase(), name: name || code }));

const entityName = code => (ENTITIES.find(e => e.code === code) || { name: code || "Unassigned" }).name;

/** An entity code from what someone typed: the code itself or the name ("Jazz Mobile"). */
function entityCodeOf(v) {
  const s = String(v || "").trim();
  if (!s) return null;
  const byCode = ENTITIES.find(e => e.code === s.toUpperCase().replace(/[^A-Z0-9]+/g, "_"));
  if (byCode) return byCode.code;
  const byName = ENTITIES.find(e => e.name.toLowerCase() === s.toLowerCase());
  return byName ? byName.code : null;
}

module.exports = { ENTITIES, entityName, entityCodeOf };
