//! Zero-dependency pure-Rust ByteLevel BPE tokenizer (`GraceBpeTokenizer`).
//!
//! Loads HuggingFace `bpe_tokenizer.json` directly using `crate::mini_json`,
//! implements the exact GPT-2 `bytes_to_unicode()` bijection and ByteLevel
//! regex pre-tokenizer, and supports both array (`["Ġ", "t"]`) and string
//! (`"Ġ t"`) merge encodings.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use crate::mini_json::parse_json;

/// Pure-Rust ByteLevel BPE tokenizer matching `bpe_tokenizer.json` exactly.
#[derive(Clone, Debug)]
pub struct GraceBpeTokenizer {
    vocab: HashMap<String, u32>,
    id_to_token: Vec<String>,
    merges_rank: HashMap<(String, String), usize>,
    added_tokens: Vec<(String, u32, bool)>, // (content, id, special)
    special_ids: HashSet<u32>,
    byte_to_unicode: [char; 256],
    unicode_to_byte: HashMap<char, u8>,
    unk_id: u32,
}

fn build_byte_unicode_tables() -> ([char; 256], HashMap<char, u8>) {
    let mut b2u = ['\0'; 256];
    let mut u2b = HashMap::with_capacity(256);
    let mut is_direct = [false; 256];
    for b in 33u8..=126 {
        is_direct[b as usize] = true;
    }
    for b in 161u8..=172 {
        is_direct[b as usize] = true;
    }
    for b in 174u8..=255 {
        is_direct[b as usize] = true;
    }
    let mut n: u32 = 0;
    for b in 0u16..=255 {
        let ch = if is_direct[b as usize] {
            char::from_u32(b as u32).unwrap()
        } else {
            let c = char::from_u32(256 + n).unwrap();
            n += 1;
            c
        };
        b2u[b as usize] = ch;
        u2b.insert(ch, b as u8);
    }
    (b2u, u2b)
}

impl GraceBpeTokenizer {
    pub fn from_file(path: &Path) -> Result<Self, String> {
        let raw = fs::read_to_string(path)
            .map_err(|e| format!("Failed to read tokenizer {:?}: {e}", path))?;
        Self::from_json_str(&raw)
    }

    pub fn from_json_str(raw: &str) -> Result<Self, String> {
        let root = parse_json(raw)?;
        let model = root.get("model").ok_or("Missing 'model' in tokenizer JSON")?;
        let vocab_obj = model
            .get("vocab")
            .and_then(|v| v.as_object())
            .ok_or("Missing 'model.vocab' object")?;

        let mut vocab = HashMap::with_capacity(vocab_obj.len());
        let mut max_id = 0u32;
        for (tok, id_val) in vocab_obj {
            let id = id_val
                .as_u64()
                .ok_or_else(|| format!("Invalid vocab id for '{tok}'"))? as u32;
            vocab.insert(tok.clone(), id);
            if id > max_id {
                max_id = id;
            }
        }

        let mut id_to_token = vec![String::new(); (max_id as usize) + 1];
        for (tok, &id) in &vocab {
            id_to_token[id as usize] = tok.clone();
        }

        let merges_arr = model
            .get("merges")
            .and_then(|v| v.as_array())
            .ok_or("Missing 'model.merges' array")?;
        let mut merges_rank = HashMap::with_capacity(merges_arr.len());
        for (rank, entry) in merges_arr.iter().enumerate() {
            if let Some(pair) = entry.as_array() {
                if pair.len() == 2 {
                    if let (Some(a), Some(b)) = (pair[0].as_str(), pair[1].as_str()) {
                        merges_rank.insert((a.to_string(), b.to_string()), rank);
                    }
                }
            } else if let Some(s) = entry.as_str() {
                if let Some((a, b)) = s.split_once(' ') {
                    merges_rank.insert((a.to_string(), b.to_string()), rank);
                }
            }
        }

        let mut added_tokens = Vec::new();
        let mut special_ids = HashSet::new();
        if let Some(added) = root.get("added_tokens").and_then(|v| v.as_array()) {
            for item in added {
                if let (Some(content), Some(id)) = (
                    item.get("content").and_then(|v| v.as_str()),
                    item.get("id").and_then(|v| v.as_u64()),
                ) {
                    let id32 = id as u32;
                    let special = item.get("special").and_then(|v| v.as_bool()).unwrap_or(false);
                    added_tokens.push((content.to_string(), id32, special));
                    if special {
                        special_ids.insert(id32);
                    }
                    if (id32 as usize) >= id_to_token.len() {
                        id_to_token.resize((id32 as usize) + 1, String::new());
                    }
                    id_to_token[id32 as usize] = content.to_string();
                }
            }
        }
        // Match longest added token first.
        added_tokens.sort_by(|a, b| b.0.len().cmp(&a.0.len()));

        let unk_id = vocab
            .get("<unk>")
            .copied()
            .or_else(|| {
                added_tokens
                    .iter()
                    .find(|(c, _, _)| c == "<unk>")
                    .map(|(_, id, _)| *id)
            })
            .unwrap_or(1);

        let (byte_to_unicode, unicode_to_byte) = build_byte_unicode_tables();

        Ok(Self {
            vocab,
            id_to_token,
            merges_rank,
            added_tokens,
            special_ids,
            byte_to_unicode,
            unicode_to_byte,
            unk_id,
        })
    }

    pub fn vocab_size(&self) -> usize {
        self.id_to_token.len()
    }

    /// Returns the `<|endoftext|>` / `<eos>` token ID if present in the tokenizer.
    pub fn eos_id(&self) -> Option<u32> {
        for cand in ["<|endoftext|>", "<eos>", "</s>"] {
            if let Some(&id) = self.vocab.get(cand) {
                return Some(id);
            }
            if let Some((_, id, _)) = self.added_tokens.iter().find(|(c, _, _)| c == cand) {
                return Some(*id);
            }
        }
        None
    }

    /// Encodes a UTF-8 string into BPE token IDs.
    pub fn encode(&self, text: &str) -> Vec<u32> {
        let mut out = Vec::new();
        let mut rest = text;
        while !rest.is_empty() {
            // Find earliest added token match.
            let mut best_match: Option<(usize, usize, u32)> = None;
            for (content, id, _) in &self.added_tokens {
                if let Some(pos) = rest.find(content.as_str()) {
                    let cand = (pos, content.len(), *id);
                    if match best_match {
                        None => true,
                        Some((bp, bl, _)) => pos < bp || (pos == bp && content.len() > bl),
                    } {
                        best_match = Some(cand);
                    }
                }
            }
            if let Some((pos, len, id)) = best_match {
                if pos > 0 {
                    self.encode_segment(&rest[..pos], &mut out);
                }
                out.push(id);
                rest = &rest[pos + len..];
            } else {
                self.encode_segment(rest, &mut out);
                break;
            }
        }
        out
    }

    fn encode_segment(&self, segment: &str, out: &mut Vec<u32>) {
        for piece in gpt2_pretokenize(segment) {
            let mut encoded = String::with_capacity(piece.len());
            for &b in piece.as_bytes() {
                encoded.push(self.byte_to_unicode[b as usize]);
            }
            let merged = self.bpe(&encoded);
            for tok in merged {
                if let Some(&id) = self.vocab.get(&tok) {
                    out.push(id);
                } else {
                    out.push(self.unk_id);
                }
            }
        }
    }

    fn bpe(&self, token: &str) -> Vec<String> {
        let mut word: Vec<String> = token.chars().map(|c| c.to_string()).collect();
        if word.len() <= 1 {
            return word;
        }
        loop {
            let mut best_rank = usize::MAX;
            let mut best_idx = None;
            for i in 0..word.len() - 1 {
                if let Some(&rank) = self.merges_rank.get(&(word[i].clone(), word[i + 1].clone())) {
                    if rank < best_rank {
                        best_rank = rank;
                        best_idx = Some(i);
                    }
                }
            }
            let Some(_) = best_idx else { break };
            let target_first = word[best_idx.unwrap()].clone();
            let target_second = word[best_idx.unwrap() + 1].clone();
            let mut new_word = Vec::with_capacity(word.len());
            let mut i = 0;
            while i < word.len() {
                if i + 1 < word.len() && word[i] == target_first && word[i + 1] == target_second {
                    let mut combined = String::with_capacity(target_first.len() + target_second.len());
                    combined.push_str(&target_first);
                    combined.push_str(&target_second);
                    new_word.push(combined);
                    i += 2;
                } else {
                    new_word.push(word[i].clone());
                    i += 1;
                }
            }
            word = new_word;
            if word.len() <= 1 {
                break;
            }
        }
        word
    }

    /// Decodes BPE token IDs back into a UTF-8 string (skips special tokens).
    pub fn decode(&self, ids: &[u32]) -> String {
        let mut bytes = Vec::new();
        for &id in ids {
            if self.special_ids.contains(&id) {
                continue;
            }
            let Some(tok) = self.id_to_token.get(id as usize) else {
                continue;
            };
            for ch in tok.chars() {
                if let Some(&b) = self.unicode_to_byte.get(&ch) {
                    bytes.push(b);
                } else {
                    let mut tmp = [0u8; 4];
                    bytes.extend_from_slice(ch.encode_utf8(&mut tmp).as_bytes());
                }
            }
        }
        String::from_utf8_lossy(&bytes).into_owned()
    }
}

/// Pure-Rust implementation of the GPT-2 ByteLevel regex pre-tokenizer:
/// `'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+`
fn gpt2_pretokenize(text: &str) -> Vec<&str> {
    let mut pieces = Vec::new();
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let n = chars.len();
    let mut i = 0;

    while i < n {
        let (byte_start, ch) = chars[i];

        // 1. Contractions: 's|'t|'re|'ve|'m|'ll|'d
        if ch == '\'' && i + 1 < n {
            let next = chars[i + 1].1;
            if matches!(next, 's' | 't' | 'm' | 'd') {
                let end = if i + 2 < n { chars[i + 2].0 } else { text.len() };
                pieces.push(&text[byte_start..end]);
                i += 2;
                continue;
            }
            if i + 2 < n {
                let next2 = chars[i + 2].1;
                if matches!((next, next2), ('r', 'e') | ('v', 'e') | ('l', 'l')) {
                    let end = if i + 3 < n { chars[i + 3].0 } else { text.len() };
                    pieces.push(&text[byte_start..end]);
                    i += 3;
                    continue;
                }
            }
        }

        // 2. Optional single space followed by letters, numbers, or punctuation
        let has_leading_space = ch == ' ' && i + 1 < n;
        let first_idx = if has_leading_space { i + 1 } else { i };
        let first_ch = chars[first_idx].1;

        if first_ch.is_alphabetic() {
            let mut j = first_idx + 1;
            while j < n && chars[j].1.is_alphabetic() {
                j += 1;
            }
            let end = if j < n { chars[j].0 } else { text.len() };
            pieces.push(&text[byte_start..end]);
            i = j;
            continue;
        }
        if first_ch.is_numeric() {
            let mut j = first_idx + 1;
            while j < n && chars[j].1.is_numeric() {
                j += 1;
            }
            let end = if j < n { chars[j].0 } else { text.len() };
            pieces.push(&text[byte_start..end]);
            i = j;
            continue;
        }
        if !first_ch.is_whitespace() && !first_ch.is_alphabetic() && !first_ch.is_numeric() {
            let mut j = first_idx + 1;
            while j < n
                && !chars[j].1.is_whitespace()
                && !chars[j].1.is_alphabetic()
                && !chars[j].1.is_numeric()
            {
                j += 1;
            }
            let end = if j < n { chars[j].0 } else { text.len() };
            pieces.push(&text[byte_start..end]);
            i = j;
            continue;
        }

        // 3. Whitespace runs: \s+(?!\S)|\s+
        let mut j = i;
        while j < n && chars[j].1.is_whitespace() {
            j += 1;
        }
        if j < n && j - i > 1 {
            // Leave last whitespace char so next iteration can attach leading space.
            let split = j - 1;
            pieces.push(&text[byte_start..chars[split].0]);
            i = split;
        } else {
            let end = if j < n { chars[j].0 } else { text.len() };
            pieces.push(&text[byte_start..end]);
            i = j;
        }
    }

    pieces
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_real_grace_bpe_tokenizer_if_present() {
        let p = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../models/t13-grace-gemma4-all-stage6/bpe_tokenizer.json");
        if !p.exists() {
            return;
        }
        let tok = GraceBpeTokenizer::from_file(&p).unwrap();
        assert_eq!(tok.vocab_size(), 16384);
        let samples = [
            "In T13, a character draws a card.",
            "Don't panic — they're ready and I'll check.",
            "fn evaluate_action(state: &State) -> bool {\n    true\n}",
            "The detective examined the door.",
        ];
        for s in samples {
            let ids = tok.encode(s);
            assert!(!ids.is_empty());
            assert_eq!(tok.decode(&ids), s);
        }
    }
}
