//! Sentence splitting, HTML/XML/Markdown stripping, and pure-Rust JSON leaf extraction.

use std::fs;
use std::path::Path;
use t13_grace_core::content_tag::{
    decode_html_xml_entities, strip_to_basic_plain_text, SplatContentTag,
};

use super::record::CurriculumRecord;

const ABBREVS: &[&str] = &[
    "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "vs", "etc", "e.g", "i.e", "st",
];

pub fn split_paragraphs(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for line in text.lines() {
        if line.trim().is_empty() {
            let s = cur.trim().to_string();
            if !s.is_empty() {
                out.push(s);
            }
            cur.clear();
        } else {
            if !cur.is_empty() {
                cur.push(' ');
            }
            cur.push_str(line.trim());
        }
    }
    let s = cur.trim().to_string();
    if !s.is_empty() {
        out.push(s);
    }
    out
}

pub fn split_sentences(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let n = chars.len();
    let mut out = Vec::new();
    let mut start = 0usize;
    let mut i = 0usize;
    while i < n {
        let ch = chars[i];
        if ch == '.' || ch == '!' || ch == '?' {
            // Skip ellipses "..."
            if ch == '.' && i + 1 < n && chars[i + 1] == '.' {
                while i + 1 < n && chars[i + 1] == '.' {
                    i += 1;
                }
                i += 1;
                continue;
            }
            // Skip decimals like 3.14
            if ch == '.'
                && i > 0
                && i + 1 < n
                && chars[i - 1].is_ascii_digit()
                && chars[i + 1].is_ascii_digit()
            {
                i += 1;
                continue;
            }
            // Skip common abbreviations
            if ch == '.' {
                let mut ws = i;
                while ws > start && (chars[ws - 1].is_ascii_alphabetic() || chars[ws - 1] == '.') {
                    ws -= 1;
                }
                let word: String = chars[ws..i].iter().collect::<String>().to_ascii_lowercase();
                if ABBREVS.contains(&word.as_str()) {
                    i += 1;
                    continue;
                }
            }
            let mut end = i + 1;
            while end < n && matches!(chars[end], '"' | '\'' | ')' | ']' | '\u{201D}' | '\u{2019}')
            {
                end += 1;
            }
            if end == n || chars[end].is_whitespace() {
                let seg: String = chars[start..end].iter().collect();
                let trimmed = seg.trim().to_string();
                if !trimmed.is_empty() {
                    out.push(trimmed);
                }
                start = end;
                while start < n && chars[start].is_whitespace() {
                    start += 1;
                }
                i = start;
                continue;
            }
        }
        i += 1;
    }
    if start < n {
        let seg: String = chars[start..].iter().collect();
        let trimmed = seg.trim().to_string();
        if !trimmed.is_empty() {
            out.push(trimmed);
        }
    }
    out
}

pub fn extract_plain_text(path_hint: Option<&str>, raw: &str) -> (SplatContentTag, String) {
    let tag = SplatContentTag::detect(path_hint, raw);
    let plain = strip_to_basic_plain_text(tag, raw).unwrap_or_else(|| {
        if tag.file_type.is_markup() {
            let mut out = String::with_capacity(raw.len());
            let mut in_tag = false;
            for ch in raw.chars() {
                match ch {
                    '<' => in_tag = true,
                    '>' => in_tag = false,
                    c if !in_tag => out.push(c),
                    _ => {}
                }
            }
            out
        } else {
            raw.to_string()
        }
    });
    (tag, decode_html_xml_entities(&plain))
}

/// Minimal tolerant pure-Rust JSON walker returning `(json_path, leaf_string)` pairs.
pub fn json_string_leaves(input: &str) -> Vec<(String, String)> {
    let mut p = JsonWalker {
        bytes: input.as_bytes(),
        pos: 0,
        leaves: Vec::new(),
    };
    p.skip_ws();
    p.parse_value("$");
    p.leaves
}

struct JsonWalker<'a> {
    bytes: &'a [u8],
    pos: usize,
    leaves: Vec<(String, String)>,
}

impl<'a> JsonWalker<'a> {
    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn parse_string(&mut self) -> Option<String> {
        self.skip_ws();
        if self.peek()? != b'"' {
            return None;
        }
        self.pos += 1;
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            self.pos += 1;
            if b == b'"' {
                return Some(out);
            }
            if b == b'\\' && self.pos < self.bytes.len() {
                let esc = self.bytes[self.pos];
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\u{0008}'),
                    b'f' => out.push('\u{000C}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' if self.pos + 4 <= self.bytes.len() => {
                        let hex = std::str::from_utf8(&self.bytes[self.pos..self.pos + 4]).ok()?;
                        if let Ok(cp) = u32::from_str_radix(hex, 16) {
                            if let Some(c) = char::from_u32(cp) {
                                out.push(c);
                            }
                        }
                        self.pos += 4;
                    }
                    other => out.push(other as char),
                }
            } else if b < 0x80 {
                out.push(b as char);
            } else {
                // Multi-byte UTF-8 sequence
                let start = self.pos - 1;
                let width = if b & 0xE0 == 0xC0 {
                    2
                } else if b & 0xF0 == 0xE0 {
                    3
                } else if b & 0xF8 == 0xF0 {
                    4
                } else {
                    1
                };
                let end = (start + width).min(self.bytes.len());
                if let Ok(s) = std::str::from_utf8(&self.bytes[start..end]) {
                    out.push_str(s);
                }
                self.pos = end;
            }
        }
        Some(out)
    }

    fn parse_value(&mut self, path: &str) {
        self.skip_ws();
        match self.peek() {
            Some(b'"') => {
                if let Some(s) = self.parse_string() {
                    if !s.trim().is_empty() {
                        self.leaves.push((path.to_string(), s));
                    }
                }
            }
            Some(b'{') => {
                self.pos += 1;
                self.skip_ws();
                while self.pos < self.bytes.len() && self.peek() != Some(b'}') {
                    let Some(k) = self.parse_string() else { break };
                    self.skip_ws();
                    if self.peek() == Some(b':') {
                        self.pos += 1;
                    }
                    let child = format!("{path}.{k}");
                    self.parse_value(&child);
                    self.skip_ws();
                    if self.peek() == Some(b',') {
                        self.pos += 1;
                        self.skip_ws();
                    } else {
                        break;
                    }
                }
                if self.peek() == Some(b'}') {
                    self.pos += 1;
                }
            }
            Some(b'[') => {
                self.pos += 1;
                self.skip_ws();
                let mut idx = 0usize;
                while self.pos < self.bytes.len() && self.peek() != Some(b']') {
                    let child = format!("{path}[{idx}]");
                    self.parse_value(&child);
                    idx += 1;
                    self.skip_ws();
                    if self.peek() == Some(b',') {
                        self.pos += 1;
                        self.skip_ws();
                    } else {
                        break;
                    }
                }
                if self.peek() == Some(b']') {
                    self.pos += 1;
                }
            }
            Some(_) => {
                // Number, bool, null: consume until delimiter
                while self.pos < self.bytes.len()
                    && !matches!(
                        self.bytes[self.pos],
                        b',' | b'}' | b']' | b' ' | b'\n' | b'\r' | b'\t'
                    )
                {
                    self.pos += 1;
                }
            }
            None => {}
        }
    }
}

fn extract_epub_chapters(path: &Path) -> Result<Vec<(String, String)>, String> {
    use std::io::Read;
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|error| error.to_string())?;
    let container_name = "META-INF/container.xml";
    let mut container = String::new();
    archive
        .by_name(container_name)
        .map_err(|error| error.to_string())?
        .read_to_string(&mut container)
        .map_err(|error| error.to_string())?;
    let opf_path = xml_attr_value(&container, "rootfile", "full-path")
        .ok_or("EPUB container.xml has no rootfile full-path")?;
    let mut opf = String::new();
    archive
        .by_name(&opf_path)
        .map_err(|error| error.to_string())?
        .read_to_string(&mut opf)
        .map_err(|error| error.to_string())?;
    let opf_dir = std::path::Path::new(&opf_path)
        .parent()
        .unwrap_or_else(|| Path::new(""))
        .to_string_lossy()
        .replace('\\', "/");
    let mut manifest = std::collections::HashMap::new();
    for tag in xml_start_tags(&opf, "item") {
        if let (Some(id), Some(href), Some(media_type)) = (
            xml_attr_value(tag, "item", "id"),
            xml_attr_value(tag, "item", "href"),
            xml_attr_value(tag, "item", "media-type"),
        ) {
            if media_type.contains("xhtml") || media_type.contains("html") {
                manifest.insert(id, href);
            }
        }
    }
    let mut chapters = Vec::new();
    for tag in xml_start_tags(&opf, "itemref") {
        let Some(idref) = xml_attr_value(tag, "itemref", "idref") else {
            continue;
        };
        let Some(href) = manifest.get(&idref) else {
            continue;
        };
        let member = if opf_dir.is_empty() {
            href.clone()
        } else {
            format!("{opf_dir}/{}", href)
        };
        let mut raw = String::new();
        let member_file = archive
            .by_name(&member)
            .map_err(|error| format!("EPUB chapter {member}: {error}"))?;
        member_file
            .take(2 * 1024 * 1024)
            .read_to_string(&mut raw)
            .map_err(|error| format!("EPUB chapter {member}: {error}"))?;
        let (_, plain) = extract_plain_text(Some(&member), &raw);
        if !plain.trim().is_empty() {
            chapters.push((format!("{}#{}", path.display(), member), plain));
        }
    }
    Ok(chapters)
}

fn xml_start_tags<'a>(xml: &'a str, name: &str) -> Vec<&'a str> {
    let needle = format!("<{name}");
    let mut tags = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find(&needle) {
        let slice = &rest[start..];
        let boundary = slice.as_bytes().get(needle.len()).copied();
        if !matches!(boundary, Some(b' ' | b'\t' | b'\r' | b'\n' | b'>' | b'/')) {
            rest = &slice[needle.len()..];
            continue;
        }
        if let Some(end) = slice.find('>') {
            tags.push(&slice[..=end]);
            rest = &slice[end + 1..];
        } else {
            break;
        }
    }
    tags
}

fn xml_attr_value(xml: &str, element: &str, attribute: &str) -> Option<String> {
    let needle_element = format!("<{element}");
    let mut cursor = 0;
    let start = loop {
        let found = xml[cursor..].find(&needle_element)? + cursor;
        let boundary = xml.as_bytes().get(found + needle_element.len()).copied();
        if matches!(boundary, Some(b' ' | b'\t' | b'\r' | b'\n' | b'>' | b'/')) {
            break found;
        }
        cursor = found + needle_element.len();
    };
    let end = xml[start..].find('>')? + start;
    let tag = &xml[start..end];
    let needle = format!("{attribute}=");
    let offset = tag.find(&needle)? + needle.len();
    let quoted = tag[offset..].trim_start();
    let quote = quoted.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let tail = &quoted[quote.len_utf8()..];
    let end_quote = tail.find(quote)?;
    Some(tail[..end_quote].to_string())
}

fn ingest_plain_source(
    recs: &mut Vec<CurriculumRecord>,
    counters: &mut [usize; 3],
    per_tier: usize,
    src: String,
    raw: &str,
) {
    let (tag, plain) = extract_plain_text(Some(&src), raw);
    let src_lc = src.to_ascii_lowercase();
    let dom_tag = if src_lc.contains("gutenberg")
        || src_lc.contains("book")
        || src_lc.contains("novel")
        || src_lc.contains(".epub#")
    {
        "plain_text/literature_prose/utf8".to_string()
    } else {
        format!("plain_text/{}/utf8", tag.language.as_str())
    };
    for sent in split_sentences(&plain) {
        if counters[0] >= per_tier {
            break;
        }
        let wc = sent.split_whitespace().count();
        if wc >= 3 && wc <= 20 {
            recs.push(CurriculumRecord {
                id: format!("lang_t1_{}", counters[0]),
                tier: 1,
                domain: "language".to_string(),
                modality: "text".to_string(),
                group_id: None,
                text: sent,
                asset: None,
                content_tag: dom_tag.clone(),
                source: src.clone(),
            });
            counters[0] += 1;
        }
    }
    for para in split_paragraphs(&plain) {
        if counters[1] >= per_tier {
            break;
        }
        if para.split_whitespace().count() >= 12 {
            recs.push(CurriculumRecord {
                id: format!("lang_t2_{}", counters[1]),
                tier: 2,
                domain: "language".to_string(),
                modality: "text".to_string(),
                group_id: None,
                text: para.chars().take(600).collect(),
                asset: None,
                content_tag: dom_tag.clone(),
                source: src.clone(),
            });
            counters[1] += 1;
        }
    }
    if counters[2] < per_tier {
        recs.push(CurriculumRecord {
            id: format!("lang_t3_{}", counters[2]),
            tier: 3,
            domain: "language".to_string(),
            modality: "text".to_string(),
            group_id: None,
            text: raw.chars().take(1200).collect(),
            asset: None,
            content_tag: format!(
                "{}/{}/{}",
                tag.file_type.as_str(),
                tag.language.as_str(),
                tag.encoding.as_str()
            ),
            source: src,
        });
        counters[2] += 1;
    }
}

pub fn ingest_text_roots(roots: &[std::path::PathBuf], per_tier: usize) -> Vec<CurriculumRecord> {
    let mut files = Vec::new();
    for root in roots {
        collect_files(root, &mut files);
    }
    let mut recs = Vec::new();
    let mut c_t1 = 0usize;
    let mut c_t2 = 0usize;
    let mut c_t3 = 0usize;
    for path in files {
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext == "epub" {
            if let Ok(chapters) = extract_epub_chapters(&path) {
                let mut counters = [c_t1, c_t2, c_t3];
                for (source, chapter) in chapters {
                    ingest_plain_source(&mut recs, &mut counters, per_tier, source, &chapter);
                }
                c_t1 = counters[0];
                c_t2 = counters[1];
                c_t3 = counters[2];
            }
            continue;
        }
        let Ok(file) = fs::File::open(&path) else {
            continue;
        };
        let mut buf = Vec::new();
        use std::io::Read;
        let _ = file.take(2 * 1024 * 1024).read_to_end(&mut buf);
        let raw = String::from_utf8_lossy(&buf).into_owned();
        if raw.is_empty() {
            continue;
        }
        let src = path.display().to_string();
        if ext == "json" {
            for (jpath, leaf) in json_string_leaves(&raw) {
                let words = leaf.split_whitespace().count();
                if words <= 20 && c_t1 < per_tier {
                    recs.push(CurriculumRecord {
                        id: format!("lang_t1_{c_t1}"),
                        tier: 1,
                        domain: "language".to_string(),
                        modality: "text".to_string(),
                        group_id: None,
                        text: leaf,
                        asset: None,
                        content_tag: "plain_text/json_leaf/utf8".to_string(),
                        source: format!("{src}#{jpath}"),
                    });
                    c_t1 += 1;
                } else if words > 20 && c_t2 < per_tier {
                    recs.push(CurriculumRecord {
                        id: format!("lang_t2_{c_t2}"),
                        tier: 2,
                        domain: "language".to_string(),
                        modality: "text".to_string(),
                        group_id: None,
                        text: leaf,
                        asset: None,
                        content_tag: "plain_text/json_leaf/utf8".to_string(),
                        source: format!("{src}#{jpath}"),
                    });
                    c_t2 += 1;
                }
            }
            if c_t3 < per_tier {
                let snippet: String = raw.chars().take(1200).collect();
                recs.push(CurriculumRecord {
                    id: format!("lang_t3_{c_t3}"),
                    tier: 3,
                    domain: "language".to_string(),
                    modality: "text".to_string(),
                    group_id: None,
                    text: snippet,
                    asset: None,
                    content_tag: "json/structured/utf8".to_string(),
                    source: src,
                });
                c_t3 += 1;
            }
            continue;
        }
        let mut counters = [c_t1, c_t2, c_t3];
        ingest_plain_source(&mut recs, &mut counters, per_tier, src, &raw);
        c_t1 = counters[0];
        c_t2 = counters[1];
        c_t3 = counters[2];
        if c_t1 >= per_tier && c_t2 >= per_tier && c_t3 >= per_tier {
            break;
        }
    }
    recs
}

fn collect_files(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_files(&p, out);
        } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            if matches!(
                ext.to_ascii_lowercase().as_str(),
                "txt" | "md" | "html" | "htm" | "xhtml" | "xml" | "json" | "epub"
            ) {
                out.push(p);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn sentence_splitter_handles_abbrevs_and_decimals() {
        let s = split_sentences("Dr. Smith measured 3.14 units. Wait... did it work? Yes!");
        assert_eq!(s.len(), 3);
        assert!(s[0].starts_with("Dr. Smith"));
        assert!(s[2] == "Yes!");
    }

    #[test]
    fn json_leaves_nested_and_escaped() {
        let j = r#"{"a": "hello \"world\"", "b": [1, {"c": "three balls"}]}"#;
        let leaves = json_string_leaves(j);
        assert_eq!(leaves.len(), 2);
        assert_eq!(leaves[0].0, "$.a");
        assert_eq!(leaves[0].1, "hello \"world\"");
        assert_eq!(leaves[1].0, "$.b[1].c");
        assert_eq!(leaves[1].1, "three balls");
    }

    #[test]
    fn html_entities_stripped_to_plain_text() {
        let (_, plain) = extract_plain_text(Some("a.html"), "<p>Tom &amp; Jerry &lt;3</p>");
        assert!(plain.contains("Tom & Jerry <3"));
        assert!(!plain.contains("<p>"));
    }

    #[test]
    fn epub_reader_preserves_spine_order_and_source_locations() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("grace_reader_{nonce}.epub"));
        let mut writer = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        writer
            .start_file("META-INF/container.xml", options)
            .unwrap();
        writer
            .write_all(
                br#"<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>"#,
            )
            .unwrap();
        writer.start_file("OPS/book.opf", options).unwrap();
        writer
            .write_all(
                br#"<package><manifest>
                <item id="one" href="one.xhtml" media-type="application/xhtml+xml"/>
                <item id="two" href="two.xhtml" media-type="application/xhtml+xml"/>
                </manifest><spine><itemref idref="two"/><itemref idref="one"/></spine></package>"#,
            )
            .unwrap();
        writer.start_file("OPS/one.xhtml", options).unwrap();
        writer
            .write_all(
                b"<html><body><p>First source paragraph about narrative facets.</p></body></html>",
            )
            .unwrap();
        writer.start_file("OPS/two.xhtml", options).unwrap();
        writer
            .write_all(b"<html><body><p>Second chapter about Portolan wiring.</p></body></html>")
            .unwrap();
        writer.finish().unwrap();

        let chapters = extract_epub_chapters(&path).unwrap();
        assert_eq!(chapters.len(), 2);
        assert!(chapters[0].0.ends_with("OPS/two.xhtml"));
        assert!(chapters[0].1.contains("Second chapter"));
        assert!(chapters[1].1.contains("First source"));
        let _ = fs::remove_file(path);
    }
}
