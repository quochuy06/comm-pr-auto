import fs from "node:fs";
import { buildHoang } from "./members/hoang.mjs";
import { buildHoangG1 } from "./members/hoang-g1.mjs";
import { buildVideoScript } from "./members/hoang-video-script.mjs";
import { buildVideoGeneration } from "./members/hoang-video-generation.mjs";
buildHoang();
buildHoangG1();
buildVideoScript();
buildVideoGeneration();
for (const member of ["huy", "bao", "phuc"]) {
  const file = new URL(`./members/${member}.mjs`, import.meta.url);
  if (fs.existsSync(file)) (await import(file.href)).build();
}

import { buildG3Workflows } from "./members/g3-workflows.mjs";
buildG3Workflows();

import { buildVideoEffectiveness } from "./members/bao-video-effectiveness.mjs";
buildVideoEffectiveness();

import { buildBackup } from "./members/huy-backup.mjs";
buildBackup();
