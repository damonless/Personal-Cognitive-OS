<%*
const escYaml = (v) => String(v ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const fnv1a = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0").slice(0, 6);
};
const dayStamp = tp.date.now("YYYYMMDD");
const isoDate = tp.date.now("YYYY-MM-DD");
const rawFolder = tp.file.folder(false) || tp.file.title || "project";
const slug = rawFolder.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const hasNonAscii = /[^\x00-\x7F]/.test(rawFolder);
const shortHash = fnv1a(rawFolder + "-" + dayStamp);
const docId = (slug && !hasNonAscii ? `project-state-${slug}` : slug ? `project-state-${dayStamp}-${slug}-${shortHash}` : `project-state-${dayStamp}-${shortHash}`).slice(0, 128).replace(/-+$/, "");
-%>
---
id: <%= escYaml(docId) %>
type: project-state
title: "<%= escYaml(rawFolder) %> — PROJECT_STATE"
status: active
updated: <%= isoDate %>
summary: "单项目活态状态枢纽（<=120行）。"
tags: [project-state]
visibility: personal
editable: human-owned
---

# PROJECT_STATE

## 1. 当前基线与里程碑

## 2. 活跃硬约束与未解阻塞

## 3. 下一步唯一动作