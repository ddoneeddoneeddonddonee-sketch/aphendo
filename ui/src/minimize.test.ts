import assert from "node:assert/strict";
import { minimizeMode } from "./minimize.ts";

const all = { eaty: true, norty: true, weaty: true, sophie: true };
const none = { eaty: false, norty: false, weaty: false, sophie: false };

assert.equal(minimizeMode({ visible: false, characters: all }), "minimize");
assert.equal(minimizeMode({ visible: true, characters: all }), "hide");
assert.equal(minimizeMode({ visible: true, characters: { ...none, norty: true } }), "hide");
assert.equal(minimizeMode({ visible: true, characters: none }), "minimize");
console.log("minimize ok");
