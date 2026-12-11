// surface-terminal / scene-io
// Headless scene ingestion for `surface-term --scene <src>`: a preset name,
// inline JSON, a .json file, or "-" (stdin: one JSON document, or NDJSON where
// each line is a whole scene and the last one wins). No browser involved.

import fs from "node:fs";
import { SCENE_SCHEMA, normalizeScene, presetKey } from "../braille-plots.mjs";

/** Does a parsed JSON object look like a scene (not an IR or a frame)? */
export function isScene(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  if (obj.schema) return obj.schema === SCENE_SCHEMA;
  return obj.type != null || obj.preset != null || Array.isArray(obj.panels);
}

/** Parse scene text: a JSON document or NDJSON (last non-empty line wins). */
export function parseSceneText(text, where = "scene") {
  const s = String(text).trim();
  if (!s) throw new Error(`${where}: empty`);
  try {
    return JSON.parse(s);
  } catch (err) {
    const lines = s.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length > 1) return JSON.parse(lines[lines.length - 1]);
    throw new Error(`${where}: ${err.message}`);
  }
}

/** Is `src` a file on disk (as opposed to a preset name or inline JSON)? */
export function sceneFile(src) {
  return src !== "-" && !/^\s*[[{"]/.test(src) && fs.existsSync(src) && fs.statSync(src).isFile();
}

/** Load a scene source synchronously (stdin "-" is read whole). Validates it. */
export function loadScene(src) {
  let scene;
  if (src === "-") scene = parseSceneText(fs.readFileSync(0, "utf8"), "stdin");
  else if (/^\s*[[{"]/.test(src)) scene = parseSceneText(src, "--scene");
  else if (sceneFile(src)) scene = parseSceneText(fs.readFileSync(src, "utf8"), src);
  else {
    if (/[/\\]|\.json$/i.test(src)) throw new Error(`scene file not found: ${src}`);
    presetKey(src); // throws with the list of presets
    scene = src;
  }
  normalizeScene(scene); // throws on a malformed scene
  return scene;
}

/** Parse "--hover c,r". */
export function parseHover(v) {
  const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(String(v));
  if (!m) throw new Error("--hover expects col,row (cells), e.g. 40,12");
  return [Number(m[1]), Number(m[2])];
}
