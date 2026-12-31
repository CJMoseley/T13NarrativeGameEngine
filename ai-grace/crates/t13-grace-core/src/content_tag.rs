//! Typed `SplatContentTag` (`file_type`, `language`, `encoding`, `flags`) and
//! deterministic internal output failure-mode auditor.
//!
//! Covers prose, T13 lore, `html`, `xhtml`, `xml`, polyglot game-engine source
//! code (`Rust`, `TypeScript`, `JavaScript`, `Lua`, `C`, `Cpp`, `CSharp`,
//! `Basic`, `WasmWat`, `Assembly`, `Sql`, `WgslGlsl`), configs, and encodings
//! (`Utf8`, `Ascii`, `HtmlEntities`, `XmlEntities`, `PercentEncoded`, `Latin1`,
//! `Base64`, `RawBytes`).

pub const NUM_FILE_TYPES: usize = 16;
pub const NUM_LANGUAGES: usize = 24;
pub const NUM_ENCODINGS: usize = 8;
pub const CONTENT_TAG_FEATURE_DIM: usize = NUM_FILE_TYPES + NUM_LANGUAGES + NUM_ENCODINGS; // 48

#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Default)]
pub enum SplatFileType {
    #[default]
    PlainText = 0,
    Markdown = 1,
    Html = 2,
    Xhtml = 3,
    Xml = 4,
    Json = 5,
    Toml = 6,
    Yaml = 7,
    SourceCode = 8,
    Stylesheet = 9,
    Shader = 10,
    WasmModule = 11,
    BinaryPacket = 12,
    AudioStream = 13,
    VisualFrame = 14,
    Unknown = 15,
}

impl SplatFileType {
    #[inline]
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::PlainText,
            1 => Self::Markdown,
            2 => Self::Html,
            3 => Self::Xhtml,
            4 => Self::Xml,
            5 => Self::Json,
            6 => Self::Toml,
            7 => Self::Yaml,
            8 => Self::SourceCode,
            9 => Self::Stylesheet,
            10 => Self::Shader,
            11 => Self::WasmModule,
            12 => Self::BinaryPacket,
            13 => Self::AudioStream,
            14 => Self::VisualFrame,
            _ => Self::Unknown,
        }
    }

    #[inline]
    pub fn is_markup(self) -> bool {
        matches!(self, Self::Html | Self::Xhtml | Self::Xml)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::PlainText => "plain_text",
            Self::Markdown => "markdown",
            Self::Html => "html",
            Self::Xhtml => "xhtml",
            Self::Xml => "xml",
            Self::Json => "json",
            Self::Toml => "toml",
            Self::Yaml => "yaml",
            Self::SourceCode => "source_code",
            Self::Stylesheet => "stylesheet",
            Self::Shader => "shader",
            Self::WasmModule => "wasm_module",
            Self::BinaryPacket => "binary_packet",
            Self::AudioStream => "audio_stream",
            Self::VisualFrame => "visual_frame",
            Self::Unknown => "unknown",
        }
    }
}

#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Default)]
pub enum SplatLanguage {
    #[default]
    EnglishProse = 0,
    T13LoreProse = 1,
    MarkdownDoc = 2,
    HtmlMarkup = 3,
    XhtmlMarkup = 4,
    XmlMarkup = 5,
    Rust = 6,
    TypeScript = 7,
    JavaScript = 8,
    Lua = 9,
    C = 10,
    Cpp = 11,
    CSharp = 12,
    Basic = 13,
    WasmWat = 14,
    Assembly = 15,
    JsonData = 16,
    TomlConfig = 17,
    YamlConfig = 18,
    CssStyle = 19,
    WgslGlsl = 20,
    Sql = 21,
    MathPhysics = 22,
    BinaryRaw = 23,
}

impl SplatLanguage {
    #[inline]
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::EnglishProse,
            1 => Self::T13LoreProse,
            2 => Self::MarkdownDoc,
            3 => Self::HtmlMarkup,
            4 => Self::XhtmlMarkup,
            5 => Self::XmlMarkup,
            6 => Self::Rust,
            7 => Self::TypeScript,
            8 => Self::JavaScript,
            9 => Self::Lua,
            10 => Self::C,
            11 => Self::Cpp,
            12 => Self::CSharp,
            13 => Self::Basic,
            14 => Self::WasmWat,
            15 => Self::Assembly,
            16 => Self::JsonData,
            17 => Self::TomlConfig,
            18 => Self::YamlConfig,
            19 => Self::CssStyle,
            20 => Self::WgslGlsl,
            21 => Self::Sql,
            22 => Self::MathPhysics,
            _ => Self::BinaryRaw,
        }
    }

    #[inline]
    pub fn is_prose(self) -> bool {
        matches!(self, Self::EnglishProse | Self::T13LoreProse)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::EnglishProse => "en_prose",
            Self::T13LoreProse => "t13_lore_prose",
            Self::MarkdownDoc => "markdown",
            Self::HtmlMarkup => "html",
            Self::XhtmlMarkup => "xhtml",
            Self::XmlMarkup => "xml",
            Self::Rust => "rust",
            Self::TypeScript => "typescript",
            Self::JavaScript => "javascript",
            Self::Lua => "lua",
            Self::C => "c",
            Self::Cpp => "cpp",
            Self::CSharp => "csharp",
            Self::Basic => "basic",
            Self::WasmWat => "wasm_wat",
            Self::Assembly => "assembly",
            Self::JsonData => "json",
            Self::TomlConfig => "toml",
            Self::YamlConfig => "yaml",
            Self::CssStyle => "css",
            Self::WgslGlsl => "wgsl_glsl",
            Self::Sql => "sql",
            Self::MathPhysics => "math_physics",
            Self::BinaryRaw => "binary_raw",
        }
    }
}

#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Default)]
pub enum SplatEncoding {
    #[default]
    Utf8 = 0,
    Ascii = 1,
    HtmlEntities = 2,
    XmlEntities = 3,
    PercentEncoded = 4,
    Latin1 = 5,
    Base64 = 6,
    RawBytes = 7,
}

impl SplatEncoding {
    #[inline]
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::Utf8,
            1 => Self::Ascii,
            2 => Self::HtmlEntities,
            3 => Self::XmlEntities,
            4 => Self::PercentEncoded,
            5 => Self::Latin1,
            6 => Self::Base64,
            _ => Self::RawBytes,
        }
    }

    #[inline]
    pub fn is_clean_text(self) -> bool {
        matches!(self, Self::Utf8 | Self::Ascii)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Utf8 => "utf8",
            Self::Ascii => "ascii",
            Self::HtmlEntities => "html_entities",
            Self::XmlEntities => "xml_entities",
            Self::PercentEncoded => "percent_encoded",
            Self::Latin1 => "latin1",
            Self::Base64 => "base64",
            Self::RawBytes => "raw_bytes",
        }
    }
}

/// Compact 4-byte structured content tag carried by every splat and training window.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Default)]
pub struct SplatContentTag {
    pub file_type: SplatFileType,
    pub language: SplatLanguage,
    pub encoding: SplatEncoding,
    pub flags: u8,
}

impl SplatContentTag {
    pub const fn new(
        file_type: SplatFileType,
        language: SplatLanguage,
        encoding: SplatEncoding,
    ) -> Self {
        Self {
            file_type,
            language,
            encoding,
            flags: 0,
        }
    }

    #[inline]
    pub const fn to_bytes(self) -> [u8; 4] {
        [
            self.file_type as u8,
            self.language as u8,
            self.encoding as u8,
            self.flags,
        ]
    }

    #[inline]
    pub fn from_bytes(b: [u8; 4]) -> Self {
        Self {
            file_type: SplatFileType::from_u8(b[0]),
            language: SplatLanguage::from_u8(b[1]),
            encoding: SplatEncoding::from_u8(b[2]),
            flags: b[3],
        }
    }

    /// 48-dim one-hot feature vector (`16` file_type + `24` language + `8` encoding).
    pub fn to_one_hot(self) -> [f32; CONTENT_TAG_FEATURE_DIM] {
        let mut out = [0.0_f32; CONTENT_TAG_FEATURE_DIM];
        out[self.file_type as usize] = 1.0;
        out[NUM_FILE_TYPES + self.language as usize] = 1.0;
        out[NUM_FILE_TYPES + NUM_LANGUAGES + self.encoding as usize] = 1.0;
        out
    }

    /// Compact 8-dim deterministic orthogonal summary for streamed splat/portolan vectors.
    pub fn to_compact_proj(self) -> [f32; 8] {
        let ft = self.file_type as u8 as f32 / (NUM_FILE_TYPES - 1) as f32;
        let lg = self.language as u8 as f32 / (NUM_LANGUAGES - 1) as f32;
        let en = self.encoding as u8 as f32 / (NUM_ENCODINGS - 1) as f32;
        let pi = std::f32::consts::PI;
        [
            ft * 2.0 - 1.0,
            lg * 2.0 - 1.0,
            en * 2.0 - 1.0,
            if self.file_type.is_markup() { 1.0 } else { -1.0 },
            if self.language.is_prose() { 1.0 } else { -1.0 },
            if self.encoding.is_clean_text() { 1.0 } else { -1.0 },
            ((ft + lg) * pi).sin(),
            ((lg - en) * pi).cos(),
        ]
    }

    /// Detects `(file_type, language, encoding)` from an optional path hint and sample text.
    pub fn detect(path_hint: Option<&str>, text: &str) -> Self {
        let mut ft = SplatFileType::PlainText;
        let mut lg = SplatLanguage::EnglishProse;
        let mut matched_ext = false;

        if let Some(p) = path_hint {
            let lower = p.trim().to_ascii_lowercase();
            let ext = lower
                .rsplit_once('.')
                .map(|(_, e)| e.trim_end_matches(|c: char| !c.is_ascii_alphanumeric()))
                .unwrap_or("");
            match ext {
                "html" | "htm" => {
                    ft = SplatFileType::Html;
                    lg = SplatLanguage::HtmlMarkup;
                    matched_ext = true;
                }
                "xhtml" | "xht" => {
                    ft = SplatFileType::Xhtml;
                    lg = SplatLanguage::XhtmlMarkup;
                    matched_ext = true;
                }
                "xml" | "svg" | "xsd" | "plist" => {
                    ft = SplatFileType::Xml;
                    lg = SplatLanguage::XmlMarkup;
                    matched_ext = true;
                }
                "md" | "markdown" => {
                    ft = SplatFileType::Markdown;
                    lg = SplatLanguage::MarkdownDoc;
                    matched_ext = true;
                }
                "rs" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::Rust;
                    matched_ext = true;
                }
                "ts" | "tsx" | "mts" | "cts" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::TypeScript;
                    matched_ext = true;
                }
                "js" | "mjs" | "cjs" | "jsx" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::JavaScript;
                    matched_ext = true;
                }
                "lua" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::Lua;
                    matched_ext = true;
                }
                "c" | "h" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::C;
                    matched_ext = true;
                }
                "cpp" | "cc" | "cxx" | "hpp" | "hh" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::Cpp;
                    matched_ext = true;
                }
                "cs" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::CSharp;
                    matched_ext = true;
                }
                "bas" | "vb" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::Basic;
                    matched_ext = true;
                }
                "wat" | "wasm" => {
                    ft = SplatFileType::WasmModule;
                    lg = SplatLanguage::WasmWat;
                    matched_ext = true;
                }
                "s" | "asm" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::Assembly;
                    matched_ext = true;
                }
                "json" | "jsonl" => {
                    ft = SplatFileType::Json;
                    lg = SplatLanguage::JsonData;
                    matched_ext = true;
                }
                "toml" => {
                    ft = SplatFileType::Toml;
                    lg = SplatLanguage::TomlConfig;
                    matched_ext = true;
                }
                "yaml" | "yml" => {
                    ft = SplatFileType::Yaml;
                    lg = SplatLanguage::YamlConfig;
                    matched_ext = true;
                }
                "css" | "scss" => {
                    ft = SplatFileType::Stylesheet;
                    lg = SplatLanguage::CssStyle;
                    matched_ext = true;
                }
                "wgsl" | "glsl" | "hlsl" | "frag" | "vert" => {
                    ft = SplatFileType::Shader;
                    lg = SplatLanguage::WgslGlsl;
                    matched_ext = true;
                }
                "sql" => {
                    ft = SplatFileType::SourceCode;
                    lg = SplatLanguage::Sql;
                    matched_ext = true;
                }
                _ => {}
            }
        }

        if !matched_ext {
            let lower = text.to_ascii_lowercase();
            if lower.contains("xmlns=\"http://www.w3.org/1999/xhtml\"")
                || lower.contains("xhtml1")
                || lower.contains("dtd xhtml")
            {
                ft = SplatFileType::Xhtml;
                lg = SplatLanguage::XhtmlMarkup;
            } else if lower.contains("<?xml") {
                ft = SplatFileType::Xml;
                lg = SplatLanguage::XmlMarkup;
            } else if lower.contains("<!doctype html") || lower.contains("<html") {
                ft = SplatFileType::Html;
                lg = SplatLanguage::HtmlMarkup;
            } else if text.contains("pub fn ") || text.contains("impl ") && text.contains("fn ") {
                ft = SplatFileType::SourceCode;
                lg = SplatLanguage::Rust;
            } else if text.contains("export interface ") || text.contains("export function ") {
                ft = SplatFileType::SourceCode;
                lg = SplatLanguage::TypeScript;
            }
        }

        // Encoding detection: unify clean prose/code on `Utf8`, distinguish entity encodings.
        let has_html_entity = text.contains("&#39;")
            || text.contains("&#x")
            || text.contains("&#")
            || text.contains("&quot;")
            || text.contains("&nbsp;")
            || text.contains("&mdash;")
            || text.contains("&rsquo;");
        let has_xml_entity = text.contains("&apos;")
            || text.contains("&lt;")
            || text.contains("&gt;")
            || text.contains("&amp;");

        let encoding = if has_html_entity {
            SplatEncoding::HtmlEntities
        } else if has_xml_entity {
            if ft.is_markup() {
                SplatEncoding::XmlEntities
            } else {
                SplatEncoding::HtmlEntities
            }
        } else {
            SplatEncoding::Utf8
        };

        Self::new(ft, lg, encoding)
    }
}

/// Verdict returned by the internal deterministic output failure-mode auditor.
#[derive(Clone, Debug)]
pub struct ContentTagAuditVerdict {
    pub passed: bool,
    pub penalty_score: f32,
    pub detected_tag: SplatContentTag,
    pub failure_reasons: Vec<&'static str>,
}

/// Immediately audits generated text against its expected `SplatContentTag` to catch
/// entity leaks, `// FILE:` header leaks, markup/code bleed into prose, and missing
/// structural delimiters for markup/JSON modes.
pub fn audit_output_against_tag(expected: SplatContentTag, text: &str) -> ContentTagAuditVerdict {
    let detected = SplatContentTag::detect(None, text);
    let mut reasons = Vec::new();
    let mut penalty = 0.0_f32;

    let has_entity = text.contains("&#39;")
        || text.contains("&#")
        || text.contains("&quot;")
        || text.contains("&amp;")
        || text.contains("&lt;")
        || text.contains("&gt;")
        || text.contains("&nbsp;")
        || text.contains("&apos;");

    // 1. HTML/XML entity leak in clean UTF-8/ASCII non-markup text.
    if expected.encoding.is_clean_text() && !expected.file_type.is_markup() && has_entity {
        reasons.push("html_or_xml_entity_leak_in_utf8_text");
        penalty += 1.0;
    }

    // 2. Corpus concatenation header leak.
    if text.contains("// FILE:") || text.contains("<<<FILE") {
        reasons.push("corpus_file_header_leak");
        penalty += 1.0;
    }

    // 3. Markup tag bleed in plain prose.
    if expected.file_type == SplatFileType::PlainText {
        let lower = text.to_ascii_lowercase();
        if lower.contains("<html")
            || lower.contains("<div")
            || lower.contains("</")
            || lower.contains("<?xml")
            || lower.contains("<!doctype")
            || lower.contains("xmlns=")
        {
            reasons.push("markup_tag_bleed_in_prose");
            penalty += 0.8;
        }
    }

    // 4. Code syntax bleed in prose.
    if expected.language.is_prose()
        && (text.contains("pub fn ")
            || text.contains("impl ")
            || text.contains("export interface ")
            || text.contains("export function ")
            || text.contains("#include <")
            || text.contains("std::")
            || text.contains("let mut "))
    {
        reasons.push("code_syntax_bleed_in_prose");
        penalty += 0.8;
    }

    // 5. Missing expected markup structure for HTML/XHTML/XML.
    if expected.file_type.is_markup() && text.trim().len() >= 16 {
        let has_tags = text.contains('<') && text.contains('>');
        let bare_amp = matches!(expected.file_type, SplatFileType::Xhtml | SplatFileType::Xml)
            && text.contains("& ");
        if !has_tags || bare_amp {
            reasons.push("missing_expected_markup_structure");
            penalty += 0.7;
        }
    }

    // 6. Missing expected JSON delimiters.
    if expected.file_type == SplatFileType::Json && text.trim().len() >= 8 {
        if !(text.contains('{') || text.contains('[') || text.contains('"')) {
            reasons.push("missing_expected_json_delimiters");
            penalty += 0.7;
        }
    }

    ContentTagAuditVerdict {
        passed: reasons.is_empty(),
        penalty_score: penalty,
        detected_tag: detected,
        failure_reasons: reasons,
    }
}

/// Decodes common HTML/XML named entities and decimal/hex numeric character references.
pub fn decode_html_xml_entities(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after = &rest[amp + 1..];
        if let Some(semi) = after.find(';') {
            if semi <= 12 {
                let ent = &after[..semi];
                let decoded: Option<char> = match ent {
                    "amp" => Some('&'),
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    "nbsp" => Some(' '),
                    "mdash" => Some('—'),
                    "ndash" => Some('–'),
                    "rsquo" => Some('\''),
                    "lsquo" => Some('\''),
                    "rdquo" => Some('"'),
                    "ldquo" => Some('"'),
                    "hellip" => Some('…'),
                    _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                        u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32)
                    }
                    _ if ent.starts_with('#') => {
                        ent[1..].parse::<u32>().ok().and_then(char::from_u32)
                    }
                    _ => None,
                };
                if let Some(ch) = decoded {
                    out.push(ch);
                    rest = &after[semi + 1..];
                    continue;
                }
            }
        }
        out.push('&');
        rest = after;
    }
    out.push_str(rest);
    out
}

fn strip_tag_block(input: &str, open_pat: &str, close_pat: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    loop {
        let lower = rest.to_ascii_lowercase();
        let Some(s) = lower.find(open_pat) else {
            out.push_str(rest);
            break;
        };
        out.push_str(&rest[..s]);
        let after_open = &lower[s..];
        if let Some(e) = after_open.find(close_pat) {
            rest = &rest[s + e + close_pat.len()..];
        } else {
            break;
        }
    }
    out
}

/// Converts HTML, XHTML, XML, Markdown, or entity-encoded text into clean basic
/// UTF-8 plain text for dual-pass ingestion (original encoding + plain text).
pub fn strip_to_basic_plain_text(tag: SplatContentTag, text: &str) -> Option<String> {
    let raw = if tag.file_type.is_markup() {
        let no_script = strip_tag_block(text, "<script", "</script>");
        let no_style = strip_tag_block(&no_script, "<style", "</style>");
        let mut stripped = String::with_capacity(no_style.len());
        let mut in_tag = false;
        let mut tag_buf = String::new();
        for ch in no_style.chars() {
            if in_tag {
                if ch == '>' {
                    in_tag = false;
                    let tl = tag_buf.to_ascii_lowercase();
                    if tl.starts_with("/p")
                        || tl.starts_with("/div")
                        || tl.starts_with("br")
                        || tl.starts_with("/h")
                        || tl.starts_with("/li")
                        || tl.starts_with("/tr")
                    {
                        stripped.push('\n');
                    } else {
                        stripped.push(' ');
                    }
                    tag_buf.clear();
                } else if tag_buf.len() < 16 {
                    tag_buf.push(ch);
                }
            } else if ch == '<' {
                in_tag = true;
            } else {
                stripped.push(ch);
            }
        }
        decode_html_xml_entities(&stripped)
    } else if tag.file_type == SplatFileType::Markdown {
        let mut md = String::with_capacity(text.len());
        for line in text.lines() {
            let t = line.trim_start();
            if t.starts_with("```") || (t.starts_with('|') && t.contains("---")) {
                continue;
            }
            let t = t.trim_start_matches('#').trim_start();
            let t = t.strip_prefix("> ").unwrap_or(t);
            md.push_str(t);
            md.push('\n');
        }
        // Replace `[label](url)` with `label` and strip inline `**`, `__`, `` ` ``.
        let mut cleaned = String::with_capacity(md.len());
        let mut rest = md.as_str();
        while let Some(lb) = rest.find('[') {
            cleaned.push_str(&rest[..lb]);
            let after_lb = &rest[lb + 1..];
            if let Some(rb) = after_lb.find("](") {
                let label = &after_lb[..rb];
                let after_url = &after_lb[rb + 2..];
                if let Some(rp) = after_url.find(')') {
                    cleaned.push_str(label);
                    rest = &after_url[rp + 1..];
                    continue;
                }
            }
            cleaned.push('[');
            rest = after_lb;
        }
        cleaned.push_str(rest);
        let no_fmt = cleaned
            .replace("**", "")
            .replace("__", "")
            .replace('`', "");
        decode_html_xml_entities(&no_fmt)
    } else if matches!(tag.encoding, SplatEncoding::HtmlEntities | SplatEncoding::XmlEntities) {
        decode_html_xml_entities(text)
    } else {
        return None;
    };

    // Collapse redundant whitespace / blank lines.
    let mut norm = String::with_capacity(raw.len());
    for line in raw.lines() {
        let compact: String = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !compact.is_empty() {
            if !norm.is_empty() {
                norm.push('\n');
            }
            norm.push_str(&compact);
        }
    }
    if norm.len() >= 32 && norm != text.trim() {
        Some(norm)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_html_xhtml_xml_and_polyglot_code() {
        let t_html = SplatContentTag::detect(Some("index.html"), "<html><body>Hi</body></html>");
        assert_eq!(t_html.file_type, SplatFileType::Html);
        assert_eq!(t_html.language, SplatLanguage::HtmlMarkup);

        let t_xhtml = SplatContentTag::detect(
            None,
            "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"><body/></html>",
        );
        assert_eq!(t_xhtml.file_type, SplatFileType::Xhtml);
        assert_eq!(t_xhtml.language, SplatLanguage::XhtmlMarkup);

        let t_xml = SplatContentTag::detect(Some("scene.xml"), "<root><item/></root>");
        assert_eq!(t_xml.file_type, SplatFileType::Xml);
        assert_eq!(t_xml.language, SplatLanguage::XmlMarkup);

        let t_rs = SplatContentTag::detect(Some("lib.rs"), "pub fn run() {}");
        assert_eq!(t_rs.language, SplatLanguage::Rust);
        let t_ts = SplatContentTag::detect(Some("app.ts"), "export const x = 1;");
        assert_eq!(t_ts.language, SplatLanguage::TypeScript);
        let t_lua = SplatContentTag::detect(Some("mod.lua"), "local x = 1");
        assert_eq!(t_lua.language, SplatLanguage::Lua);
        let t_cpp = SplatContentTag::detect(Some("engine.cpp"), "int main() {}");
        assert_eq!(t_cpp.language, SplatLanguage::Cpp);
        let t_bas = SplatContentTag::detect(Some("old.bas"), "10 PRINT \"HI\"");
        assert_eq!(t_bas.language, SplatLanguage::Basic);

        let t_ent = SplatContentTag::detect(Some("book.txt"), "It&#39;s a bright day.");
        assert_eq!(t_ent.encoding, SplatEncoding::HtmlEntities);

        // Round-trip bytes & one-hot shape
        let rt = SplatContentTag::from_bytes(t_xhtml.to_bytes());
        assert_eq!(rt, t_xhtml);
        let oh = t_xhtml.to_one_hot();
        assert_eq!(oh.iter().copied().sum::<f32>(), 3.0);
    }

    #[test]
    fn auditor_catches_entity_header_and_bleed_failures() {
        let prose = SplatContentTag::new(
            SplatFileType::PlainText,
            SplatLanguage::T13LoreProse,
            SplatEncoding::Utf8,
        );
        assert!(audit_output_against_tag(prose, "The ship enters the wormhole corridor.").passed);

        let bad_ent = audit_output_against_tag(prose, "It&#39;s a corridor.");
        assert!(!bad_ent.passed);
        assert!(bad_ent
            .failure_reasons
            .contains(&"html_or_xml_entity_leak_in_utf8_text"));

        let bad_hdr = audit_output_against_tag(prose, "// FILE: foo.rs\nHello");
        assert!(!bad_hdr.passed);
        assert!(bad_hdr.failure_reasons.contains(&"corpus_file_header_leak"));

        let bad_markup = audit_output_against_tag(prose, "<div>oops</div>");
        assert!(!bad_markup.passed);
        assert!(bad_markup
            .failure_reasons
            .contains(&"markup_tag_bleed_in_prose"));

        let bad_code = audit_output_against_tag(prose, "pub fn jump() { let mut x = 1; }");
        assert!(!bad_code.passed);
        assert!(bad_code
            .failure_reasons
            .contains(&"code_syntax_bleed_in_prose"));

        let xhtml = SplatContentTag::new(
            SplatFileType::Xhtml,
            SplatLanguage::XhtmlMarkup,
            SplatEncoding::Utf8,
        );
        assert!(audit_output_against_tag(xhtml, "<html xmlns=\"http://www.w3.org/1999/xhtml\"><body/></html>").passed);
        assert!(!audit_output_against_tag(xhtml, "plain words without any markup tags").passed);
    }
}
