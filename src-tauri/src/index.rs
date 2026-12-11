use crate::paths::{
    canonicalize_clean, display_name_from_rel, is_ignored_name, is_markdown_file, mtime_ms,
};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{Arc, RwLock};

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
}

#[derive(Debug, Clone, Default)]
pub struct SearchIndex {
    inner: Arc<RwLock<IndexInner>>,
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
        let root = canonicalize_clean(Path::new(vault))?;
        let mut docs = HashMap::new();
        collect_docs(&root, "", &mut docs);

        let mut guard = self
            .inner
            .write()
            .map_err(|_| "search index lock poisoned".to_string())?;
        guard.docs = docs;
        Ok(())
    }

    pub fn index_dir(&self, abs_dir: &Path, rel_prefix: &str) {
        let mut found = HashMap::new();
        collect_docs(abs_dir, rel_prefix, &mut found);
        if let Ok(mut guard) = self.inner.write() {
            for (k, v) in found {
                guard.docs.insert(k, v);
            }
        }
    }

    pub fn upsert_doc(&self, rel_path: String, content: String, mtime_ms: u64) -> bool {
        if let Ok(mut guard) = self.inner.write() {
            let doc = build_indexed_doc(rel_path.clone(), content, mtime_ms);
            return guard.docs.insert(rel_path, doc).is_none();
        }
        false
    }

    pub fn remove_path(&self, rel_path: &str) {
        if let Ok(mut guard) = self.inner.write() {
            let folder_prefix = format!("{rel_path}/");
            guard
                .docs
                .retain(|k, _| k != rel_path && !k.starts_with(&folder_prefix));
        }
    }

    pub fn rename_path(&self, old_rel: &str, new_rel: &str) {
        if let Ok(mut guard) = self.inner.write() {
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
            let match_kind;
            if doc.display_name_lower == full_query_lower {
                score += 1000;
                match_kind = "title";
            } else if doc.display_name_lower.starts_with(&full_query_lower) {
                score += 600;
                match_kind = "title";
            } else if terms.iter().all(|t| doc.display_name_lower.contains(t)) {
                score += 400;
                match_kind = "title";
            } else if terms.iter().all(|t| doc.rel_path_lower.contains(t)) {
                score += 200;
                match_kind = "path";
            } else {
                score += 100;
                match_kind = "content";
            }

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

    // Map byte offsets safely using char indices on `content_lower`, then slice `content` by char counts
    // so Unicode case-folding length differences can never panic.
    let chars_before = content_lower[..match_start].chars().count();
    let chars_match = content_lower[match_start..match_start + match_len]
        .chars()
        .count();
    let all_chars: Vec<char> = content.chars().collect();

    let safe_start = chars_before.min(all_chars.len());
    let window_start = safe_start.saturating_sub(36);
    let match_end = (safe_start + chars_match).min(all_chars.len());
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn searches_english_and_short_cjk_terms() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("architecture.md"),
            "# Inkstone 架构\n\n纯 Markdown 与 砚台 知识库设计。\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("daily.md"),
            "# Daily Note\n\nRust in-memory search is fast.\n",
        )
        .unwrap();

        let index = SearchIndex::default();
        index.rebuild(dir.path().to_str().unwrap()).unwrap();

        // 2-char CJK term
        let cjk_hits = index.search("砚台", 10);
        assert_eq!(cjk_hits.len(), 1);
        assert_eq!(cjk_hits[0].path, "architecture.md");
        assert_eq!(cjk_hits[0].snippet_match, "砚台");

        // 1-char CJK term
        let single_cjk = index.search("架", 10);
        assert_eq!(single_cjk.len(), 1);

        // Multi-term English search
        let eng_hits = index.search("rust fast", 10);
        assert_eq!(eng_hits.len(), 1);
        assert_eq!(eng_hits[0].path, "daily.md");

        // Empty query returns recent files
        let recent = index.search("", 10);
        assert_eq!(recent.len(), 2);
    }

    #[test]
    fn updates_on_rename_and_remove() {
        let index = SearchIndex::default();
        index.upsert_doc("a/note.md".to_string(), "unique keyword".to_string(), 100);
        assert_eq!(index.search("unique", 10).len(), 1);

        index.rename_path("a", "b");
        let hits = index.search("unique", 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].path, "b/note.md");

        index.remove_path("b");
        assert!(index.search("unique", 10).is_empty());
    }

    #[test]
    fn handles_unicode_case_folding_expansion_without_panicking() {
        let index = SearchIndex::default();
        let content = format!("{}needle", "İ".repeat(50));
        index.upsert_doc("turkish.md".to_string(), content, 100);

        let hits = index.search("needle", 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].path, "turkish.md");
    }
}
