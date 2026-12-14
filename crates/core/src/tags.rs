//! Tags written in text as `#早上` (docs/design/tags.md#加标签): in what is typed in the quick add bar,
//! and in what is searched for. A twin of apps/web/src/domain/tags.ts; both are checked against
//! fixtures/tags.json.

use std::collections::BTreeMap;

use crate::model::{Attachment, Tag, TagStyle, Task};

/// How many tasks have a tag, and how many of those are open.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Uses {
    pub all: usize,
    pub open: usize,
}

/// The user's tags (docs/design/tags.md#标签是什么): those on `tasks`, the ones they see, and those
/// `styles` has, the most used first, as `tagsOf` in apps/web/src/domain/tags.ts.
pub fn used<'a>(tasks: impl IntoIterator<Item = &'a Task>, styles: &'a [TagStyle]) -> Vec<(&'a Tag, Uses)> {
    let mut uses: BTreeMap<&Tag, Uses> = styles.iter().map(|s| (&s.name, Uses::default())).collect();
    for t in tasks {
        for g in &t.tags {
            let u = uses.entry(g).or_default();
            u.all += 1;
            u.open += usize::from(t.done_at.is_none());
        }
    }
    let mut used: Vec<_> = uses.into_iter().collect();
    used.sort_by_key(|&(name, u)| (std::cmp::Reverse(u.all), name));
    used
}

/// Whether `c` may not be in a tag, and so ends one written in text (docs/design/tags.md#标点).
pub fn ends_tag(c: char) -> bool {
    c.is_whitespace()
        || c.is_control()
        || c.is_ascii_punctuation() && !matches!(c, '_' | '-')
        || matches!(
            c,
            '\u{3000}'..='\u{303F}'
                | '\u{FF01}'..='\u{FF0F}'
                | '\u{FF1A}'..='\u{FF20}'
                | '\u{FF3B}'..='\u{FF40}'
                | '\u{FF5B}'..='\u{FF65}'
                | '\u{2010}'..='\u{2027}'
                | '\u{B7}'
        )
}

/// Whether a `#` after `before` may start a tag written in text: at the start or after a blank; right
/// after what is not ASCII, as in `牛奶#家务`, but not in a link, a word with `://` or `www.` in it, as
/// `https://example.com/文档#安装`; not right after ASCII, as in `C#` or `a.com/#top`. A twin of `opens`
/// in apps/web/src/domain/text.ts.
fn opens(before: &[char]) -> bool {
    let word = &before[before.iter().rposition(|c| c.is_whitespace()).map_or(0, |i| i + 1)..];
    let has = |s: &str| word.windows(s.chars().count()).any(|w| w.iter().copied().eq(s.chars()));
    word.last().is_none_or(|c| !c.is_ascii() && !has("://") && !has("www."))
}

/// What sets apart what is written in a title, as 早上 in `#早上，买菜`: it goes with it at the start or the
/// end, and one of two around it.
const SEPARATORS: [char; 7] = [',', '，', '、', ';', '；', ':', '：'];

/// `text` without the tags written in it, trimmed, and those tags, each once, in order. A tag is
/// written with `#` or `＃`, and goes with the blanks before it, or at the start those after it, and at
/// the start or the end with the separators setting it apart, one of two between; a `#` right after
/// ASCII, or before what is no tag, stays.
pub fn take_tags(text: &str) -> (String, Vec<Tag>) {
    let chars: Vec<char> = text.chars().collect();
    let (mut rest, mut tags) = (String::new(), Vec::new());
    let mut i = 0;
    while i < chars.len() {
        if matches!(chars[i], '#' | '＃') && opens(&chars[..i]) {
            let end = (i + 1..chars.len()).find(|&j| ends_tag(chars[j])).unwrap_or(chars.len());
            if let Ok(tag) = Tag::try_from(chars[i + 1..end].iter().collect::<String>()) {
                rest.truncate(rest.trim_end().len());
                if !tags.contains(&tag) {
                    tags.push(tag);
                }
                i = end;
                let blanks = (i..chars.len()).find(|&j| !chars[j].is_whitespace()).unwrap_or(chars.len());
                if rest.is_empty() {
                    while chars.get(i).is_some_and(|c| c.is_whitespace() || SEPARATORS.contains(c)) {
                        i += 1;
                    }
                } else if rest.ends_with(SEPARATORS) && chars.get(blanks).is_some_and(|c| SEPARATORS.contains(c)) {
                    i = blanks;
                    while chars.get(i).is_some_and(|c| SEPARATORS.contains(c)) {
                        i += 1;
                    }
                }
                if chars[i..].iter().all(|c| c.is_whitespace()) {
                    rest.truncate(rest.trim_end_matches(|c: char| c.is_whitespace() || SEPARATORS.contains(&c)).len());
                }
                continue;
            }
        }
        rest.push(chars[i]);
        i += 1;
    }
    (rest.trim().to_owned(), tags)
}

/// What a search looks for (docs/design/tags.md#搜索): tasks with each of the tags written in it as
/// `#早上`, whose title, description or the name of one of their attachments has the rest, any case
/// (docs/ui/attachments.md#搜索附件).
pub struct Query {
    tags: Vec<Tag>,
    text: String,
}

impl Query {
    pub fn new(query: &str) -> Query {
        let (text, tags) = take_tags(query);
        Query { tags, text: text.to_lowercase() }
    }

    pub fn is_empty(&self) -> bool {
        self.tags.is_empty() && self.text.is_empty()
    }

    /// Whether task `t`, with its `attachments`, is found.
    pub fn finds(&self, t: &Task, attachments: &[&Attachment]) -> bool {
        self.tags.iter().all(|g| t.tags.contains(g))
            && (self.has(t.title.as_str()) || self.has(t.description.as_str()) || attachments.iter().any(|a| self.names(a)))
    }

    /// Whether attachment `a`'s name has the text looked for; none does when only tags are.
    pub fn names(&self, a: &Attachment) -> bool {
        !self.text.is_empty() && self.has(a.name.as_str())
    }

    fn has(&self, s: &str) -> bool {
        s.to_lowercase().contains(&self.text)
    }
}
