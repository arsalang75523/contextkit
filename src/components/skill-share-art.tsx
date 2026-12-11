import React from "react";
import { brandPalette as ink } from "../lib/brand-palette";

export type SkillShareArtData = {
  name: string;
  description: string;
  category: string;
  version: string;
  testCount: number;
  validationScore: number;
  priceUsd: number;
};

const label = { fontSize: 17, letterSpacing: 2, color: ink.muted };
const column = { display: "flex", flexDirection: "column" } as const;
// Satori only honors lineClamp on explicitly block-level text nodes.
const clamped = { display: "block", overflow: "hidden", wordBreak: "break-word" } as const;
const persian: Record<string, string> = {
  ا: "a", آ: "aa", ب: "b", پ: "p", ت: "t", ث: "s", ج: "j", چ: "ch", ح: "h",
  خ: "kh", د: "d", ذ: "z", ر: "r", ز: "z", ژ: "zh", س: "s", ش: "sh", ص: "s",
  ض: "z", ط: "t", ظ: "z", ع: "'", غ: "gh", ف: "f", ق: "q", ک: "k", ك: "k",
  گ: "g", ل: "l", م: "m", ن: "n", و: "v", ه: "h", ی: "y", ي: "y", ء: "'",
};

// The bundled Next OG font is Latin-only. Unsupported text normally triggers a
// remote font/emoji lookup. Use readable decompositions, then Unicode notation.
function plateText(raw: string, limit: number) {
  const text = (raw || "").trim().replace(/\s+/gu, " ").normalize("NFC");
  const supported = /^[\x20-\x7e\u00a0-\u00ff\u0131\u0152\u0153\u2013\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026\u20ac]$/u;
  let result = "";
  for (const char of text) {
    if (/[\p{Cc}\p{Cf}\ufe0e\ufe0f]/u.test(char)) continue;
    const latin = char.normalize("NFKD").replace(/\p{M}/gu, "");
    result += supported.test(char) ? char : persian[char] ?? (/^[\x20-\x7e]*$/u.test(latin)
      ? latin : ` U+${char.codePointAt(0)!.toString(16).toUpperCase()} `);
    if (result.length > limit) return result.slice(0, limit).trimEnd() + "…";
  }
  return result.trim().replace(/ +/g, " ");
}

function signature(text: string) {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  return hash >>> 0;
}

function RavenPlate({ seed }: { seed: number }) {
  // Incise a different set of tapered feather barbs in each catalog plate.
  const barbs = Array.from({ length: 8 }, (_, i) => {
    const x = 102 + i * 11;
    const sweep = 12 + ((seed >>> (i * 4)) & 15) * 2;
    return <path key={i} fill={ink.surface} d={`M${x} ${215 + i * 1.1} q${sweep} -24 ${sweep + 15} -62 q-5 36 -${sweep + 15} 62Z`} />;
  });
  return (
    <svg width="340" height="306" viewBox="0 0 340 306">
      <path d="M1 23V1h22m294 0h22v22M1 283v22h22m294 0h22v-22" fill="none" stroke={ink.borderTint} strokeWidth="1.5" />
      <circle cx="170" cy="153" r="123" fill="none" stroke={ink.border} />
      <path d="M37 153h19m228 0h19M170 20v18m0 230v18" stroke={ink.borderTint} />
      <path fill={ink.cobalt} d="M32 110C34 85 66 79 108 76C126 75 132 59 160 57C190 52 221 62 238 83L230 80Q254 100 266 124L257 119Q273 139 276 156C239 170 222 196 211 227C228 199 252 179 281 169Q288 190 287 210C249 254 178 279 100 244L110 229L94 237C99 213 144 196 148 161Q140 173 124 178Q141 160 132 137L128 148Q126 120 99 115C73 109 47 101 32 110Z" />
      <path d="M34 104Q62 82 151 96Q79 88 34 104Z" fill={ink.surface} />
      {barbs}
      <circle cx="162" cy="84" r="7.5" fill={ink.surface} />
      <circle cx="162" cy="84" r="6" fill={ink.error} />
      <circle cx="162" cy="84" r="3.2" fill={ink.cobalt} />
    </svg>
  );
}

function metric(value: number) {
  return Number.isFinite(value) && value >= 0 ? String(value) : null;
}

function Metric({ title, value }: { title: string; value: string }) {
  return (
    <div style={{ ...column, width: 369, paddingLeft: 24, borderLeft: `2px solid ${ink.border}` }}>
      <div style={label}>{title}</div>
      <div style={{ fontSize: Math.min(39, 540 / value.length), lineHeight: 1.25 }}>{value}</div>
    </div>
  );
}

export function SkillShareArt({ skill }: { skill: SkillShareArtData }) {
  const name = plateText(skill.name, 150) || "Untitled skill";
  const description = plateText(skill.description, 230);
  const version = plateText(skill.version, 24);
  const score = metric(skill.validationScore);
  const price = metric(skill.priceUsd);
  const seed = signature(JSON.stringify([skill.name, skill.category, skill.version]));
  return (
    <div style={{ ...column, width: 1200, height: 630, padding: "32px 46px", backgroundColor: ink.surface, color: ink.foreground }}>
      <div style={{ display: "flex", alignItems: "center", height: 59, borderBottom: `2px solid ${ink.foreground}`, paddingBottom: 16 }}>
        <div style={{ fontSize: 31, letterSpacing: -1.5, color: ink.cobalt }}>ContextKit</div>
        <div style={{ ...label, marginLeft: 20, borderLeft: `1px solid ${ink.borderTint}`, paddingLeft: 20 }}>SKILL MARKETPLACE</div>
        {version && <div style={{ marginLeft: "auto", fontSize: 20, color: ink.muted }}>{`Version  ${version}`}</div>}
      </div>
      <div style={{ display: "flex", height: 400, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ ...column, width: 723 }}>
          <div style={{ display: "flex", alignItems: "center", marginBottom: 18 }}>
            <div style={{ width: 31, height: 4, backgroundColor: ink.cobalt, marginRight: 12 }} />
            <div style={{ ...clamped, maxWidth: 672, fontSize: 22, color: ink.cobalt, lineClamp: 1 }}>{plateText(skill.category, 56) || "Agent skill"}</div>
          </div>
          <div style={{ ...clamped, fontSize: name.length > 32 ? 57 : 74, lineHeight: 1.08, letterSpacing: -2.5, lineClamp: 2 }}>{name}</div>
          {description && <div style={{ ...clamped, width: 683, marginTop: 20, color: ink.muted, fontSize: 25, lineHeight: 1.32, lineClamp: 2 }}>{description}</div>}
        </div>
        <RavenPlate seed={seed} />
      </div>
      <div style={{ display: "flex", flex: 1, alignItems: "center", borderTop: `2px solid ${ink.foreground}`, backgroundColor: ink.background }}>
        <Metric title="TESTS" value={metric(skill.testCount) ?? "—"} />
        <Metric title="VALIDATION" value={score === null ? "—" : `${score}/100`} />
        <Metric title="PRICE / CLONE" value={price === null ? "—" : `${price} USDC`} />
      </div>
    </div>
  );
}
