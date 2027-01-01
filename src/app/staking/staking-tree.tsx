import styles from "./staking.module.css";

const trunk = "M13 227 C98 221 141 200 205 181 C272 161 297 129 334 119 C348 115 362 117 375 117";
const feeders = [
  "M164 194 C216 177 231 127 253 92 C281 50 333 49 366 60 C393 69 404 76 404 88",
  "M235 170 C287 157 318 176 357 182 C388 187 404 166 404 146",
  "M291 146 C328 161 357 204 415 199 C463 195 488 164 475 139 C467 123 449 116 433 117"
];
const canopy = [
  "M111 212 C103 191 79 180 65 155 M89 183 Q69 186 53 173 M152 197 Q150 166 129 148 M147 176 Q160 158 159 138",
  "M204 174 C200 140 181 124 176 95 Q170 77 178 61 M189 134 Q164 129 151 111 M177 103 Q191 86 190 72",
  "M241 115 C227 87 237 60 215 37 M231 73 Q208 73 194 59 M259 84 Q282 76 289 55 M276 76 Q278 53 268 38",
  "M313 55 Q324 33 314 12 M323 51 Q353 31 366 17 M349 28 Q353 17 349 7 M359 58 Q389 42 418 47 M392 48 Q405 29 426 27",
  "M423 198 Q448 213 464 228 M457 187 C480 184 504 175 522 157 M493 175 Q505 150 499 132 M478 149 Q499 137 520 136 M474 138 Q477 113 493 102",
  "M324 178 Q328 205 358 219 M345 213 Q340 225 344 237 M365 182 Q371 205 390 213 M279 171 Q273 199 254 214 M268 200 Q244 201 234 217"
];

const limbs = [
  "M23 16 C37 15 42 38 67 37 Q84 35 100 35 M53 34 Q55 16 67 10 M73 37 Q78 48 91 50",
  "M23 50 C40 45 40 19 62 23 Q82 27 100 35 M53 27 Q42 13 47 6 M69 24 Q80 17 92 20",
  "M23 39 C41 54 57 46 68 38 Q85 27 100 35 M45 48 Q52 60 65 61 M69 38 Q68 26 78 20",
  "M23 60 C49 55 55 27 75 28 Q92 29 100 35 M54 44 Q42 32 49 21 M80 28 Q85 16 93 14",
  "M23 20 C52 13 48 50 75 45 Q88 42 100 35 M59 39 Q72 20 86 15 M71 44 Q77 56 90 59"
];

export function StakingCanopy() {
  return (
    <svg className={styles.canopy} viewBox="0 0 560 252" fill="none" aria-hidden="true" focusable="false">
      <path className={styles.treeTrunk} d={trunk} />
      {canopy.map(path => <path key={path} className={styles.treeTwigs} d={path} />)}
      {feeders.map(path => <path key={path} className={styles.treeTrunk} d={path} />)}
      <path className={styles.treePulse} pathLength="100" d={trunk} />
      {feeders.map((path, index) => <path key={path} className={`${styles.treePulse} ${styles.treeEcho}`} pathLength="100" d={path} style={{ animationDelay: `${index * -2 - 1.5}s` }} />)}
      <circle className={styles.crownRing} cx="404" cy="117" r="29" />
      <circle className={styles.crownOrbit} cx="404" cy="117" r="29" pathLength="100" />
      <circle className={styles.crownSeed} cx="404" cy="117" r="9" />
    </svg>
  );
}

export function StakingLimb({ index }: { index: number }) {
  return (
    <svg className={styles.limb} viewBox="0 0 100 70" preserveAspectRatio="none" fill="none" aria-hidden="true" focusable="false">
      <path className={styles.treeTwigs} d={limbs[index]} />
      <path className={styles.treePulse} pathLength="100" d={limbs[index]} />
      <circle cx="98" cy="35" r="2" className={styles.limbTip} />
    </svg>
  );
}
