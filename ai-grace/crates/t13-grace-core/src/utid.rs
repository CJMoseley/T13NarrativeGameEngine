//! Model-independent Universal Token ID (`UTID`) lexicon and per-model mapping
//! (salvaged from `PWCA v4` `Universal_Tokenizer_Specification.md`).

use std::collections::HashMap;

/// Model-independent Universal Token Identifier.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct Utid(pub u32);

/// Canonical lexicon storing unique token strings mapped to stable `UTID`s.
#[derive(Clone, Debug, Default)]
pub struct UniversalLexicon {
    tokens: Vec<String>,
    lookup: HashMap<String, Utid>,
}

impl UniversalLexicon {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn intern(&mut self, token: &str) -> Utid {
        if let Some(&id) = self.lookup.get(token) {
            return id;
        }
        let id = Utid(self.tokens.len() as u32);
        self.tokens.push(token.to_string());
        self.lookup.insert(token.to_string(), id);
        id
    }

    pub fn get_token(&self, id: Utid) -> Option<&str> {
        self.tokens.get(id.0 as usize).map(String::as_str)
    }

    pub fn get_id(&self, token: &str) -> Option<Utid> {
        self.lookup.get(token).copied()
    }

    pub fn len(&self) -> usize {
        self.tokens.len()
    }

    pub fn is_empty(&self) -> bool {
        self.tokens.is_empty()
    }
}

/// Bidirectional map between a specific model's native token IDs (e.g., Gemma 4)
/// and the stable `UniversalLexicon` `UTID` space.
#[derive(Clone, Debug, Default)]
pub struct ModelVocabMap {
    pub model_name: String,
    native_to_utid: Vec<Utid>,
    utid_to_native: HashMap<Utid, u32>,
}

impl ModelVocabMap {
    pub fn from_vocab(model_name: impl Into<String>, lexicon: &mut UniversalLexicon, vocab: &[String]) -> Self {
        let mut native_to_utid = Vec::with_capacity(vocab.len());
        let mut utid_to_native = HashMap::with_capacity(vocab.len());
        for (native_id, tok) in vocab.iter().enumerate() {
            let utid = lexicon.intern(tok);
            native_to_utid.push(utid);
            utid_to_native.entry(utid).or_insert(native_id as u32);
        }
        Self {
            model_name: model_name.into(),
            native_to_utid,
            utid_to_native,
        }
    }

    pub fn to_utid(&self, native_id: u32) -> Option<Utid> {
        self.native_to_utid.get(native_id as usize).copied()
    }

    pub fn to_native(&self, utid: Utid) -> Option<u32> {
        self.utid_to_native.get(&utid).copied()
    }

    pub fn vocab_size(&self) -> usize {
        self.native_to_utid.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utid_round_trip_across_two_models() {
        let mut lex = UniversalLexicon::new();
        let gemma_vocab = vec!["<bos>".into(), "the".into(), "T13".into(), "Yarn".into()];
        let map_a = ModelVocabMap::from_vocab("gemma4", &mut lex, &gemma_vocab);

        let other_vocab = vec!["Yarn".into(), "the".into(), "<unk>".into()];
        let map_b = ModelVocabMap::from_vocab("gemma4-next", &mut lex, &other_vocab);

        let utid_yarn = map_a.to_utid(3).unwrap();
        assert_eq!(lex.get_token(utid_yarn), Some("Yarn"));
        assert_eq!(map_b.to_native(utid_yarn), Some(0));
    }
}
