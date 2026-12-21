use serde::{Deserialize, Serialize};
use similar::{ChangeTag, InlineChangeOptions, TextDiff};

pub(crate) const DEFAULT_DIFF_CONTEXT_LINES: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiffLineKind {
    Context,
    Delete,
    Insert,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffInlineSegment {
    pub text: String,
    pub emphasized: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: DiffLineKind,
    pub old_line_no: Option<usize>,
    pub new_line_no: Option<usize>,
    pub segments: Vec<DiffInlineSegment>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub old_start: usize,
    pub old_lines: usize,
    pub new_start: usize,
    pub new_lines: usize,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextDiffResult {
    pub added_lines: usize,
    pub removed_lines: usize,
    pub identical: bool,
    pub line_ending_changed: bool,
    pub hunks: Vec<DiffHunk>,
}

pub fn compute_text_diff(old_text: &str, new_text: &str, context_lines: usize) -> TextDiffResult {
    let old_has_crlf = old_text.contains("\r\n");
    let new_has_crlf = new_text.contains("\r\n");

    let norm_old = if old_has_crlf {
        old_text.replace("\r\n", "\n")
    } else {
        old_text.to_string()
    };
    let norm_new = if new_has_crlf {
        new_text.replace("\r\n", "\n")
    } else {
        new_text.to_string()
    };
    let line_ending_changed = if norm_old == norm_new {
        old_text != new_text
    } else {
        old_has_crlf != new_has_crlf
    };

    if norm_old == norm_new {
        return TextDiffResult {
            added_lines: 0,
            removed_lines: 0,
            identical: !line_ending_changed,
            line_ending_changed,
            hunks: Vec::new(),
        };
    }

    let diff = TextDiff::from_lines(norm_old.as_str(), norm_new.as_str());
    let mut inline_opts = InlineChangeOptions::new();
    inline_opts.semantic_cleanup(true);

    let mut added_lines = 0usize;
    let mut removed_lines = 0usize;
    let mut hunks = Vec::new();

    for group in diff.grouped_ops(context_lines) {
        let Some(first_op) = group.first() else {
            continue;
        };
        let Some(last_op) = group.last() else {
            continue;
        };

        let old_start = first_op.old_range().start + 1;
        let old_end = last_op.old_range().end;
        let new_start = first_op.new_range().start + 1;
        let new_end = last_op.new_range().end;

        let mut lines = Vec::new();
        for op in &group {
            for change in diff.iter_inline_changes_with_options(op, inline_opts) {
                let kind = match change.tag() {
                    ChangeTag::Equal => DiffLineKind::Context,
                    ChangeTag::Delete => {
                        removed_lines += 1;
                        DiffLineKind::Delete
                    }
                    ChangeTag::Insert => {
                        added_lines += 1;
                        DiffLineKind::Insert
                    }
                };

                let mut segments: Vec<DiffInlineSegment> = Vec::new();
                for (emphasized, value) in change.iter_strings_lossy() {
                    let clean = value.strip_suffix('\n').unwrap_or(&value);
                    if clean.is_empty() {
                        continue;
                    }
                    if let Some(prev) = segments.last_mut() {
                        if prev.emphasized == emphasized {
                            prev.text.push_str(clean);
                            continue;
                        }
                    }
                    segments.push(DiffInlineSegment {
                        text: clean.to_string(),
                        emphasized,
                    });
                }

                lines.push(DiffLine {
                    kind,
                    old_line_no: change.old_index().map(|i| i + 1),
                    new_line_no: change.new_index().map(|i| i + 1),
                    segments,
                });
            }
        }

        hunks.push(DiffHunk {
            old_start,
            old_lines: old_end.saturating_sub(first_op.old_range().start),
            new_start,
            new_lines: new_end.saturating_sub(first_op.new_range().start),
            lines,
        });
    }

    TextDiffResult {
        added_lines,
        removed_lines,
        identical: false,
        line_ending_changed,
        hunks,
    }
}
