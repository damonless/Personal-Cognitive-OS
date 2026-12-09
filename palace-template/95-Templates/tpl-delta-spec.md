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
const rawTitle = tp.file.title || "untitled";
const slug = rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const hasNonAscii = /[^\x00-\x7F]/.test(rawTitle);
const shortHash = fnv1a(rawTitle + "-" + dayStamp);
const prefix = "delta-spec";
const docId = (slug && !hasNonAscii ? `${prefix}-${slug}` : slug ? `${prefix}-${dayStamp}-${slug}-${shortHash}` : `${prefix}-${dayStamp}-${shortHash}`).slice(0, 128).replace(/-+$/, "");
-%>
---
id: <%= escYaml(docId) %>
type: delta-spec
title: "<%= escYaml(rawTitle) %>"
status: draft
updated: <%= isoDate %>
summary: "既有仓库增量需求规格与最小影响半径说明（<=120字）。"
tags: [delta-spec]
visibility: personal
editable: human-owned
---

# <%= rawTitle %>

## 1. 现状与根因

## 2. 增量契约与最小影响半径

## 3. 存量缺陷三级分流