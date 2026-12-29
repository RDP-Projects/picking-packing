// Tidies spaces and turns curly quotes, long dashes and accents into plain letters.
export const plain = (v: unknown) => String(v ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2010-\u2015]/g, "-")
  .normalize("NFKD").replace(/[\u0300-\u036f\u200b-\u200f\ufeff]/g, "").replace(/\s+/g, " ").trim();
