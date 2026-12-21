use crate::paths::{
    canonicalize_clean, display_name_from_rel, is_ignored_name, is_markdown_file, mtime_ms,
};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::time::Duration;

#[derive(Debug, Clone)]
struct IndexedDoc {
    rel_path: String,
    display_name: String,
    display_name_lower: String,
    rel_path_lower: String,
    content: String,
    content_lower: String,
    mtime_ms: u64,
}

#[derive(Debug, Default)]
struct IndexInner {
    docs: HashMap<String, IndexedDoc>,
    tombstones: Vec<String>,
}

#[derive(Debug, Default)]
struct RebuildSync {
    target_gen: u64,
    completed_gen: u64,
}

#[derive(Debug, Clone, Default)]
pub struct SearchIndex {
    inner: Arc<RwLock<IndexInner>>,
    rebuild_sync: Arc<(Mutex<RebuildSync>, Condvar)>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub display_name: String,
    pub folder: String,
    pub match_kind: String,
    pub snippet_prefix: String,
    pub snippet_match: String,
    pub snippet_suffix: String,
    pub mtime_ms: u64,
}

impl SearchIndex {
    pub fn rebuild(&self, vault: &str) -> Result<(), String> {
        let generation = self.begin_async_rebuild();
        self.finish_async_rebuild(vault, generation)
    }

    /// Marks a new vault generation as indexing and clears stale entries from the previous vault.
    pub fn begin_async_rebuild(&self) -> u64 {
        let generation = {
            let mut sync = self
                .rebuild_sync
                .0
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            sync.target_gen = sync.target_gen.saturating_add(1);
            sync.target_gen
        };
        if let Ok(mut guard) = self.inner.write() {
            guard.docs.clear();
            guard.tombstones.clear();
        }
        generation
    }

    pub fn clear(&self) {
        {
            let mut sync = self
                .rebuild_sync
                .0
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            sync.target_gen = sync.target_gen.saturating_add(1);
            sync.completed_gen = sync.target_gen;
        }
        if let Ok(mut guard) = self.inner.write() {
            guard.docs.clear();
            guard.tombstones.clear();
        }
        self.rebuild_sync.1.notify_all();
    }

    pub fn is_current_gen(&self, generation: u64) -> bool {
        self.rebuild_sync
            .0
            .lock()
            .map(|sync| sync.target_gen == generation)
            .unwrap_or(false)
    }

    /// Builds the full-text index off-lock and commits it only if `generation` is still the latest vault.
    pub fn finish_async_rebuild(&self, vault: &str, generation: u64) -> Result<(), String> {
        if !self.is_current_gen(generation) {
            return Ok(());
        }
        let build_result = canonicalize_clean(Path::new(vault)).map(|root| {
            let mut docs = HashMap::new();
            collect_docs(&root, "", &mut docs);
            docs
        });

        let mut sync = self
            .rebuild_sync
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if generation != sync.target_gen {
            return Ok(());
        }

        let res = match build_result {
            Ok(docs) => match self.inner.write() {
                Ok(mut guard) => {
                    let tombstones = std::mem::take(&mut guard.tombstones);
                    for (rel, doc) in docs {
                        let was_removed = tombstones.iter().any(|t| {
                            rel == *t
                                || rel
                                    .strip_prefix(t.as_str())
                                    .is_some_and(|rest| rest.starts_with('/'))
                        });
                        if !was_removed {
                            guard.docs.entry(rel).or_insert(doc);
                        }
                    }
                    Ok(())
                }
                Err(_) => Err("search index lock poisoned".to_string()),
            },
            Err(err) => Err(err),
        };

        if sync.completed_gen < generation {
            sync.completed_gen = generation;
        }
        self.rebuild_sync.1.notify_all();
        res
    }

    /// Waits for an in-flight background rebuild of the active vault to finish before querying.
    pub fn wait_ready(&self) {
        let (lock, cvar) = &*self.rebuild_sync;
        let mut sync = lock.lock().unwrap_or_else(|e| e.into_inner());
        let target = sync.target_gen;
        if sync.completed_gen >= target {
            return;
        }
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while sync.completed_gen < target {
            let Some(remaining) = deadline.checked_duration_since(std::time::Instant::now()) else {
                break;
            };
            let (next_sync, timeout) = cvar
                .wait_timeout(sync, remaining)
                .unwrap_or_else(|e| e.into_inner());
            sync = next_sync;
            if timeout.timed_out() {
                break;
            }
        }
    }

    pub fn index_dir(&self, abs_dir: &Path, rel_prefix: &str) {
        let mut found = HashMap::new();
        collect_docs(abs_dir, rel_prefix, &mut found);
        if let Ok(mut guard) = self.inner.write() {
            let folder_prefix = format!("{rel_prefix}/");
            guard.docs.retain(|k, _| {
                if k == rel_prefix || k.starts_with(&folder_prefix) {
                    found.contains_key(k)
                } else {
                    true
                }
            });
            for (k, v) in found {
                guard.tombstones.retain(|t| t != &k);
                guard.docs.insert(k, v);
            }
        }
    }

    pub fn collect_case_colliding_keys(&self, rel_path: &str) -> Vec<String> {
        let Ok(guard) = self.inner.read() else {
            return Vec::new();
        };
        let target_lower = rel_path.to_lowercase();
        let prefix_lower = format!("{target_lower}/");
        guard
            .docs
            .keys()
            .filter(|k| {
                if k.as_str() == rel_path {
                    return false;
                }
                let k_lower = k.to_lowercase();
                k_lower == target_lower || k_lower.starts_with(&prefix_lower)
            })
            .cloned()
            .collect()
    }

    pub fn upsert_doc(&self, rel_path: String, content: String, mtime_ms: u64) -> bool {
        if let Ok(mut guard) = self.inner.write() {
            guard.tombstones.retain(|t| t != &rel_path);
            let doc = build_indexed_doc(rel_path.clone(), content, mtime_ms);
            return guard.docs.insert(rel_path, doc).is_none();
        }
        false
    }

    pub fn get_doc_content(&self, rel_path: &str) -> Option<String> {
        let guard = self.inner.read().ok()?;
        guard.docs.get(rel_path).map(|d| d.content.clone())
    }

    pub fn collect_docs_under_path(&self, rel_path: &str) -> Vec<(String, String)> {
        let Ok(guard) = self.inner.read() else {
            return Vec::new();
        };
        let folder_prefix = format!("{rel_path}/");
        guard
            .docs
            .iter()
            .filter(|(k, _)| *k == rel_path || k.starts_with(&folder_prefix))
            .map(|(k, v)| (k.clone(), v.content.clone()))
            .collect()
    }

    pub fn remove_path(&self, rel_path: &str) {
        let building = self
            .rebuild_sync
            .0
            .lock()
            .map(|s| s.completed_gen < s.target_gen)
            .unwrap_or(false);
        if let Ok(mut guard) = self.inner.write() {
            if building {
                guard.tombstones.push(rel_path.to_string());
            }
            let folder_prefix = format!("{rel_path}/");
            guard
                .docs
                .retain(|k, _| k != rel_path && !k.starts_with(&folder_prefix));
        }
    }

    pub fn rename_path(&self, old_rel: &str, new_rel: &str) {
        if old_rel == new_rel {
            return;
        }
        let building = self
            .rebuild_sync
            .0
            .lock()
            .map(|s| s.completed_gen < s.target_gen)
            .unwrap_or(false);
        if let Ok(mut guard) = self.inner.write() {
            if building {
                guard.tombstones.push(old_rel.to_string());
            }
            let folder_prefix = format!("{old_rel}/");
            let affected: Vec<String> = guard
                .docs
                .keys()
                .filter(|k| *k == old_rel || k.starts_with(&folder_prefix))
                .cloned()
                .collect();

            for key in affected {
                if let Some(old_doc) = guard.docs.remove(&key) {
                    let updated_rel = if key == old_rel {
                        new_rel.to_string()
                    } else {
                        format!("{new_rel}{}", &key[old_rel.len()..])
                    };
                    let doc =
                        build_indexed_doc(updated_rel.clone(), old_doc.content, old_doc.mtime_ms);
                    guard.docs.insert(updated_rel, doc);
                }
            }
        }
    }

    pub fn search(&self, query: &str, limit: usize) -> Vec<SearchHit> {
        self.wait_ready();
        let Ok(guard) = self.inner.read() else {
            return Vec::new();
        };

        let trimmed = query.trim();
        if trimmed.is_empty() {
            let mut recent: Vec<&IndexedDoc> = guard.docs.values().collect();
            recent.sort_by(|a, b| {
                b.mtime_ms
                    .cmp(&a.mtime_ms)
                    .then_with(|| a.rel_path_lower.cmp(&b.rel_path_lower))
            });
            return recent
                .into_iter()
                .take(limit)
                .map(|doc| make_hit(doc, "recent", "", "", ""))
                .collect();
        }

        let terms: Vec<String> = trimmed
            .split_whitespace()
            .map(|t| t.to_lowercase())
            .filter(|t| !t.is_empty())
            .collect();
        if terms.is_empty() {
            return Vec::new();
        }

        let mut scored: Vec<(i32, &IndexedDoc, &'static str)> = Vec::new();
        let full_query_lower = trimmed.to_lowercase();

        for doc in guard.docs.values() {
            let all_match = terms
                .iter()
                .all(|term| doc.rel_path_lower.contains(term) || doc.content_lower.contains(term));
            if !all_match {
                continue;
            }

            let mut score = 0;
            let match_kind = if doc.display_name_lower == full_query_lower {
                score += 1000;
                "title"
            } else if doc.display_name_lower.starts_with(&full_query_lower) {
                score += 600;
                "title"
            } else if terms.iter().all(|t| doc.display_name_lower.contains(t)) {
                score += 400;
                "title"
            } else if terms.iter().all(|t| doc.rel_path_lower.contains(t)) {
                score += 200;
                "path"
            } else {
                score += 100;
                "content"
            };

            scored.push((score, doc, match_kind));
        }

        scored.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then_with(|| b.1.mtime_ms.cmp(&a.1.mtime_ms))
                .then_with(|| a.1.rel_path_lower.cmp(&b.1.rel_path_lower))
        });

        // Only build snippets for the top-K hits instead of allocating Vec<char> for every match.
        scored
            .into_iter()
            .take(limit)
            .map(|(_, doc, match_kind)| {
                let (prefix, matched, suffix) =
                    extract_snippet(&doc.content, &doc.content_lower, &terms);
                make_hit(doc, match_kind, &prefix, &matched, &suffix)
            })
            .collect()
    }
}

fn build_indexed_doc(rel_path: String, content: String, mtime_ms: u64) -> IndexedDoc {
    let display_name = display_name_from_rel(&rel_path);
    IndexedDoc {
        display_name_lower: display_name.to_lowercase(),
        rel_path_lower: rel_path.to_lowercase(),
        content_lower: content.to_lowercase(),
        rel_path,
        display_name,
        content,
        mtime_ms,
    }
}

fn collect_docs(dir: &Path, prefix: &str, out: &mut HashMap<String, IndexedDoc>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let os_name = entry.file_name();
        let Some(name) = os_name.to_str() else {
            continue;
        };
        if is_ignored_name(name) {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let abs = entry.path();
        let rel = if prefix.is_empty() {
            name.to_string()
        } else {
            format!("{prefix}/{name}")
        };
        if file_type.is_dir() {
            collect_docs(&abs, &rel, out);
        } else if file_type.is_file() && is_markdown_file(&abs) {
            if let Ok(content) = fs::read_to_string(&abs) {
                let clean = content.strip_prefix('\u{feff}').unwrap_or(&content);
                out.insert(
                    rel.clone(),
                    build_indexed_doc(rel, clean.to_string(), mtime_ms(&abs)),
                );
            }
        }
    }
}

fn make_hit(
    doc: &IndexedDoc,
    match_kind: &str,
    snippet_prefix: &str,
    snippet_match: &str,
    snippet_suffix: &str,
) -> SearchHit {
    let folder = match doc.rel_path.rsplit_once('/') {
        Some((dir, _)) => dir.to_string(),
        None => String::new(),
    };
    SearchHit {
        path: doc.rel_path.clone(),
        display_name: doc.display_name.clone(),
        folder,
        match_kind: match_kind.to_string(),
        snippet_prefix: snippet_prefix.to_string(),
        snippet_match: snippet_match.to_string(),
        snippet_suffix: snippet_suffix.to_string(),
        mtime_ms: doc.mtime_ms,
    }
}

fn extract_snippet(
    content: &str,
    content_lower: &str,
    terms: &[String],
) -> (String, String, String) {
    // Find earliest match among search terms in the lowercased body.
    let mut best: Option<(usize, usize)> = None;
    for term in terms {
        if let Some(pos) = content_lower.find(term.as_str()) {
            match best {
                Some((best_pos, _)) if pos >= best_pos => {}
                _ => best = Some((pos, term.len())),
            }
        }
    }

    let Some((match_start, match_len)) = best else {
        let preview: String = content
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && *line != "---")
            .take(2)
            .collect::<Vec<_>>()
            .join(" ");
        let truncated: String = preview.chars().take(110).collect();
        return (truncated, String::new(), String::new());
    };

    // Map byte offsets in `content_lower` back to exact char indices in `content`
    // so multi-char Unicode case-folding (e.g. `İ` -> `i\u{307}`) highlights the exact match.
    let match_end_bytes = match_start + match_len;
    let mut all_chars = Vec::new();
    let mut lower_byte_cursor = 0usize;
    let mut start_char_idx = None;
    let mut end_char_idx = None;

    for (char_idx, ch) in content.chars().enumerate() {
        all_chars.push(ch);
        let folded_bytes: usize = ch.to_lowercase().map(char::len_utf8).sum();
        let next_cursor = lower_byte_cursor + folded_bytes;

        if start_char_idx.is_none() && next_cursor > match_start {
            start_char_idx = Some(char_idx);
        }
        if end_char_idx.is_none() && next_cursor >= match_end_bytes {
            end_char_idx = Some(char_idx + 1);
        }
        lower_byte_cursor = next_cursor;
    }

    let safe_start = start_char_idx.unwrap_or(all_chars.len());
    let window_start = safe_start.saturating_sub(36);
    let match_end = end_char_idx.unwrap_or(all_chars.len()).max(safe_start);
    let window_end = (match_end + 64).min(all_chars.len());

    let clean_ws = |slice: &[char]| -> String {
        let mut s = String::with_capacity(slice.len());
        let mut prev_space = false;
        for &ch in slice {
            if ch.is_whitespace() {
                if !prev_space {
                    s.push(' ');
                    prev_space = true;
                }
            } else {
                s.push(ch);
                prev_space = false;
            }
        }
        s
    };

    let mut prefix = clean_ws(&all_chars[window_start..safe_start]);
    if window_start > 0 {
        prefix = format!("…{}", prefix.trim_start());
    }
    let matched = clean_ws(&all_chars[safe_start..match_end]);
    let mut suffix = clean_ws(&all_chars[match_end..window_end]);
    if window_end < all_chars.len() {
        suffix = format!("{}…", suffix.trim_end());
    }

    (prefix, matched, suffix)
}
