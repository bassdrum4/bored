--- bored-pristine/src/games/content/krillion/rules.mjs
+++ bored-main/src/games/content/krillion/rules.mjs
@@ -60,17 +60,31 @@
   return null;
 }
 // Try every separator so names that contain "and" remain valid countries.
-function borderPairKeys(value) {
-  const text = String(value), keys = [];
-  const country = part => {
-    const key = bare(part);
-    return /^(?:us|usa|unitedstatesofamerica)$/.test(key) ? 'unitedstates' : key;
-  };
+const countryKey = part => {
+  const key = bare(part);
+  return /^(?:us|usa|unitedstatesofamerica)$/.test(key) ? 'unitedstates' : key;
+};
+function borderPairSides(value) {
+  const text = String(value), sides = [];
   for (const join of text.matchAll(/\s*[,;&]\s*|\s+and\s+/gi)) {
-    const a = country(text.slice(0, join.index)), b = country(text.slice(join.index + join[0].length));
-    if (a && b && a !== b) keys.push([a,b].sort().join(':'));
+    const a = countryKey(text.slice(0, join.index)), b = countryKey(text.slice(join.index + join[0].length));
+    if (a && b && a !== b) sides.push([a, b]);
+  }
+  return sides;
+}
+function borderPairKeys(value) {
+  return borderPairSides(value).map(([a, b]) => [a, b].sort().join(':'));
+}
+// Does the question itself name this country? Used by the one-country border
+// question below, whose sheet still lists pairs ("Iraq and Iran").
+function promptNamesCountry(promptText, key) {
+  const words = String(promptText).toLowerCase().match(/[a-z0-9]+/g) || [];
+  for (let i = 0; i < words.length; i++) {
+    for (let n = 1; n <= 4 && i + n <= words.length; n++) {
+      if (countryKey(words.slice(i, i + n).join(' ')) === key) return true;
+    }
   }
-  return keys;
+  return false;
 }
 export function matchAnswer(input, answers, promptText = '') {
   const key = bare(input);
@@ -88,6 +102,19 @@
     if (reordered) return { ...reordered.a, correction: false };
     if (pair.size) return null;
   }
+  // A question that asks for ONE country bordering a named one ("Name a
+  // country that has a land border with Iraq") can come with a sheet that only
+  // lists pairs. A single answer is right when a pair joins it to the country
+  // the question asks about. The two-country question above keeps rejecting a
+  // lone country.
+  if (/\bname (?:a|one) (?:single )?country\b/i.test(promptText) && /\bborder|neighbo/i.test(promptText)) {
+    for (const e of entries) {
+      for (const [a, b] of borderPairSides(e.word)) {
+        const other = a === key ? b : b === key ? a : null;
+        if (other && promptNamesCountry(promptText, other)) return { ...e.a, correction: true };
+      }
+    }
+  }
   // A plain plural is the same answer, not a different one.
   if (key.length > 4 && key.endsWith('s')) {
     const singular = entries.find(e => e.key === key.slice(0, -1));
--- bored-pristine/src/games/content/poke-idle.html
+++ bored-main/src/games/content/poke-idle.html
@@ -2426,7 +2426,7 @@
 // does. One at a time, it adds whoever cuts the clock used most (each species once, one Mega and one Gigantamax at most,
 // Story's League rules where they apply). It only suggests: nothing changes until you tap Use this team.
 const SUGGEST_KINDS = new Set(["gym", "champ", "rival", "quest", "summit", "darkest", "daily", "raid", "dungeon", "hof"]);
-const SUGGEST_CHAPTERS = new Set(["admin", "rival", "legend", "bound", "hunt", "liberate", "crown"]);
+const NO_SUGGEST_CHAPTERS = new Set(["rescue", "finale", "penguin", "red", "scene"]);
 // The place as startLoc would get it: a chapter row runs as a Story fight.
 const suggestLoc = loc => loc.kind === "chapter" ? { kind: "story", r: loc.r, k: 0, x: loc.x } : { kind: loc.kind, r: loc.r, k: loc.k || 0, ...(loc.q ? { q: loc.q } : {}), ...(loc.x ? { x: loc.x } : {}) };
 // Runs fn with S.loc at that place (its level cap is what the numbers read), then puts it back.
@@ -2435,7 +2435,10 @@
 // a Story fight in phases (those break for a new team), and not a Story scene.
 function canSuggest(it) {
   if (!S.party.length && !Object.keys(S.box).length) return false;
-  if (it.kind === "chapter") { const c = CHAPTER[it.x]; return !!c && SUGGEST_CHAPTERS.has(c.type) && unlocked(it); }
+  if (it.kind === "chapter") {
+    const c = CHAPTER[it.x];
+    return !!c && !NO_SUGGEST_CHAPTERS.has(c.type) && (c.type !== "pick" || !!S.story?.picks?.[c.r]) && unlocked(it);
+  }
   return SUGGEST_KINDS.has(it.kind) && unlocked(it);
 }
 // What the Box can field: each Pokémon in the form it's in, and its Megas and Gigantamax where you have the stone or soup.
