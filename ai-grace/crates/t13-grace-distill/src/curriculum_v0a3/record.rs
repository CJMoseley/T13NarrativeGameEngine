//! JSONL curriculum record schema for Grace `v0.a.3`.

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CurriculumRecord {
    pub id: String,
    pub tier: u8,
    pub domain: String,
    pub modality: String,
    pub group_id: Option<String>,
    pub text: String,
    pub asset: Option<String>,
    pub content_tag: String,
    pub source: String,
}

pub fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 4);
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out
}

impl CurriculumRecord {
    pub fn to_json_line(&self) -> String {
        let gid = match &self.group_id {
            Some(g) => format!("\"{}\"", json_escape(g)),
            None => "null".to_string(),
        };
        let asset = match &self.asset {
            Some(a) => format!("\"{}\"", json_escape(a)),
            None => "null".to_string(),
        };
        format!(
            "{{\"id\":\"{}\",\"tier\":{},\"domain\":\"{}\",\"modality\":\"{}\",\"group_id\":{},\"text\":\"{}\",\"asset\":{},\"content_tag\":\"{}\",\"source\":\"{}\"}}",
            json_escape(&self.id),
            self.tier,
            json_escape(&self.domain),
            json_escape(&self.modality),
            gid,
            json_escape(&self.text),
            asset,
            json_escape(&self.content_tag),
            json_escape(&self.source),
        )
    }
}
