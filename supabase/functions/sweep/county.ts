// Best-effort county (maakond) from free text: titles, addresses, notices.

const COUNTIES = [
  "Harju", "Hiiu", "Ida-Viru", "Jõgeva", "Järva", "Lääne", "Lääne-Viru", "Põlva",
  "Pärnu", "Rapla", "Saare", "Tartu", "Valga", "Viljandi", "Võru",
];

// Towns and municipalities that often appear without the county name.
const PLACES: [RegExp, string][] = [
  [/\b(tallinn|maardu|keila|saue|harku|rae|viimsi|kiili|saku|kose|anija|raasiku|jõelähtme|kuusalu|lääne-harju|paldiski)/i, "Harju"],
  [/\b(narva|kohtla-järve|jõhvi|sillamäe|toila|alutaguse|lüganuse|kiviõli|kohtla|narva-jõesuu)/i, "Ida-Viru"],
  [/\b(tartu|elva|kambja|kastre|luunja|nõo|peipsiääre|tartu vald|ülenurme)/i, "Tartu"],
  [/\b(pärnu|sindi|audru|tori|saarde|häädemeeste|lääneranna|põhja-pärnumaa|kihnu)/i, "Pärnu"],
  [/\b(rakvere|tapa|kunda|haljala|kadrina|vinni|viru-nigula|väike-maarja|tamsalu)/i, "Lääne-Viru"],
  [/\b(viljandi|mulgi|põhja-sakala|karksi)/i, "Viljandi"],
  [/\b(võru|antsla|rõuge|setomaa)/i, "Võru"],
  [/\b(valga|otepää|tõrva)/i, "Valga"],
  [/\b(põlva|kanepi|räpina)/i, "Põlva"],
  [/\b(jõgeva|mustvee|põltsamaa)/i, "Jõgeva"],
  [/\b(paide|türi|järva vald|järva-jaani)/i, "Järva"],
  [/\b(rapla|kohila|märjamaa|kehtna)/i, "Rapla"],
  [/\b(haapsalu|lääne-nigula|vormsi)/i, "Lääne"],
  [/\b(kuressaare|saaremaa|muhu|ruhnu)/i, "Saare"],
  [/\b(kärdla|hiiumaa)/i, "Hiiu"],
];

export function county(...texts: (string | null | undefined)[]): string | null {
  const t = texts.filter(Boolean).join(" \n ");
  if (!t) return null;
  // Explicit "X maakond" / "Xmaa" wins; longest names first so Lääne-Viru beats Lääne.
  for (const c of [...COUNTIES].sort((a, b) => b.length - a.length)) {
    const stem = c.toLowerCase();
    if (new RegExp(`${stem}\\s*(maakond|maakonnas|maakonna)`, "i").test(t)) return c;
  }
  for (const [re, c] of PLACES) if (re.test(t)) return c;
  return null;
}
